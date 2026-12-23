import { History, Stock } from "../models/index.mjs";
import { findPriceHint, hintKey } from "../utils/price-check.mjs";
import { fetchPriceHistory } from "./market-history.service.mjs";
import { portfolioEvents } from "./portfolio-events.mjs";
import { subscriptionService } from "./subscription.service.mjs";
import { logError, logInfo } from "../utils/logger.mjs";

// Lots in today's units, as the ledger replays them: a recorded split already
// scaled them, so they fit the adjusted candles and raise no hint.
const adjusted = (row) => {
	const f = row.splitFactor || 1;
	return { ...row, quantity: row.quantity * f, avgPrice: row.avgPrice / f };
};

const sameHint = (a, b) => Boolean(a && b) && hintKey(a) === hintKey(b);

/**
 * Compares every held purchase with Upstox's split-adjusted prices and stores a
 * hint on stocks that look like they had a split or bonus nobody recorded. A hint
 * never blocks anything; the user records the action or dismisses the hint.
 */
export async function checkPrices({ apply = true, now = new Date(), candlesFor = (key) => fetchPriceHistory(key, "ALL") } = {}) {
	const stocks = await Stock.find({ quantity: { $gt: 0 }, unlisted: { $exists: false } }).lean();
	const changes = [];
	let failed = 0;

	for (const stock of stocks) {
		// The current key, not the stored one: a dry run sees stocks the sync has not updated yet.
		const key = subscriptionService.resolveKey(stock.stockName, stock.instrumentKey, stock.exchangeToken, stock.exchange);
		if (!key) continue;
		let candles;
		try {
			candles = await candlesFor(key);
		} catch (err) {
			failed += 1;
			logError("Price check skipped a stock", { stockId: String(stock._id), message: err.message });
			continue;
		}
		const lots = (await History.find({ stockId: stock._id }).sort({ date: 1, _id: 1 }).lean()).map(adjusted);
		const found = findPriceHint(lots, candles);
		const hint = found && stock.priceHintDismissed !== hintKey(found) ? found : null;

		if (hint && !sameHint(hint, stock.priceHint)) {
			changes.push({ stock, hint, update: { $set: { priceHint: { ...hint, checkedAt: now } } } });
		} else if (!hint && stock.priceHint) {
			changes.push({ stock, hint: null, update: { $unset: { priceHint: "" } } });
		}
	}

	if (apply && changes.length) {
		const users = new Set();
		for (const c of changes) {
			await Stock.updateOne({ _id: c.stock._id }, c.update);
			users.add(String(c.stock.userId));
		}
		for (const userId of users) portfolioEvents.holdingsChanged(userId);
	}
	logInfo("Price check done", { stocks: stocks.length, changed: changes.length, failed });
	return { changes, checked: stocks.length, failed };
}
