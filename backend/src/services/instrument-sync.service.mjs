import { CorporateAction, History, Stock } from "../models/index.mjs";
import {
	companyCode,
	instrumentMaster,
	isinFromKey,
	isinSerial,
	partlyPaidCompanyCode,
} from "./instrument-master.service.mjs";
import { subscriptionService } from "./subscription.service.mjs";
import { portfolioEvents } from "./portfolio-events.mjs";
import { logError, logInfo } from "../utils/logger.mjs";

// A newer ISIN of the same issuer and share type means the face value changed,
// nearly always a split. Bonus issues keep the ISIN, so they are not seen here.
export function isSplitLikeChange(fromIsin, toIsin) {
	const from = companyCode(fromIsin);
	return Boolean(from && from === companyCode(toIsin) && isinSerial(toIsin) > isinSerial(fromIsin));
}

/**
 * What to change on one stock to match its current listing. Pure, so the
 * script's dry run and the server's daily run decide the same way.
 * `baselineIsin` is the ISIN the holding is known to be in (see `baselineIsin`).
 * `splitRecordedSinceFirstBuy` stops a flag for a split the user already entered.
 */
export function planStockSync(
	stock,
	listed,
	{ baselineIsin = null, splitRecordedSinceFirstBuy = false, now = new Date() } = {},
) {
	const set = {};
	if (listed.exchange_token && stock.exchangeToken !== listed.exchange_token) set.exchangeToken = listed.exchange_token;
	if (stock.instrumentKey !== listed.instrument_key) set.instrumentKey = listed.instrument_key;
	const onBse = listed.exchange === "BSE";
	if (onBse && stock.exchange !== "BSE") set.exchange = "BSE";

	if (!stock.isinChange) {
		const flag =
			stock.quantity > 0 && !splitRecordedSinceFirstBuy && isSplitLikeChange(baselineIsin, listed.isin);
		if (flag) set.isinChange = { fromIsin: baselineIsin, toIsin: listed.isin, detectedAt: now };
		else if (listed.isin && stock.isinConfirmed !== listed.isin) set.isinConfirmed = listed.isin;
	}

	const rename = listed.trading_symbol && listed.trading_symbol !== stock.stockName ? listed.trading_symbol : null;
	const unset = [];
	if (stock.unlisted) unset.push("unlisted");
	// A BSE-only share that NSE has since listed moves to NSE.
	if (!onBse && stock.exchange === "BSE") unset.push("exchange");
	return { set, rename, unset };
}

/** For a stock no list can find. Null when it is already marked the same way. */
export function planUnlisted(stock, knownIsin, { now = new Date() } = {}) {
	const convertedTo = instrumentMaster.soleShareOf(partlyPaidCompanyCode(knownIsin))?.trading_symbol;
	if (stock.unlisted && (stock.unlisted.convertedTo ?? null) === (convertedTo ?? null)) return null;
	return {
		set: { unlisted: { since: stock.unlisted?.since ?? now, ...(convertedTo && { convertedTo }) } },
		rename: null,
		unset: [],
	};
}

// What the holding was bought in, best evidence first: an answer the user already
// gave, the ISIN on its earliest imported buy (broker files carry it), its stored
// key, and for a stock saved without one, the September 2025 list.
async function baselineIsin(stock) {
	if (stock.isinConfirmed) return stock.isinConfirmed;
	const lot = await History.findOne({ stockId: stock._id, isin: { $type: "string" } })
		.sort({ date: 1, _id: 1 })
		.select("isin")
		.lean();
	return lot?.isin ?? isinFromKey(stock.instrumentKey) ?? instrumentMaster.snapshotIsin(stock.stockName);
}

async function splitRecordedSinceFirstBuy(stock) {
	const first = await History.findOne({ stockId: stock._id }).sort({ date: 1 }).select("date").lean();
	if (!first) return false;
	return Boolean(await CorporateAction.exists({ stockId: stock._id, exDate: { $gt: first.date } }));
}

// The rename is dropped, not the rest, when the user already has a stock under
// the new name: the two would collide on the unique {userId, stockName} index.
async function applyChange(stock, { set, rename, unset = [] }) {
	const update = { $set: { ...set } };
	if (unset.length) update.$unset = Object.fromEntries(unset.map((field) => [field, ""]));
	if (rename) {
		update.$set.stockName = rename;
		update.$addToSet = { aliases: stock.stockName };
	}
	try {
		await Stock.updateOne({ _id: stock._id, stockName: stock.stockName }, update);
		return { renamed: Boolean(rename) };
	} catch (err) {
		if (err?.code !== 11000 || !rename) throw err;
		logError("Instrument sync: rename skipped, the user already has a stock with that name", {
			stockId: String(stock._id),
			from: stock.stockName,
			to: rename,
		});
		const { $addToSet: _aliases, ...rest } = update;
		delete rest.$set.stockName;
		await Stock.updateOne({ _id: stock._id }, rest);
		return { renamed: false };
	}
}

/**
 * Brings every stock in line with Upstox's current list: fills in tokens,
 * replaces keys whose ISIN changed, follows renames, and flags likely splits.
 * Does nothing unless the live list is loaded, since the bundled one is stale.
 */
export async function syncStocks({ apply = true, now = new Date() } = {}) {
	if (!instrumentMaster.isLive()) return { skipped: true, changes: [], unmatched: [] };

	const stocks = await Stock.find({}).lean();
	const changes = [];
	const unmatched = [];
	for (const stock of stocks) {
		const listed = instrumentMaster.locate({
			token: stock.exchangeToken,
			exchange: stock.exchange,
			key: stock.instrumentKey,
			symbol: stock.stockName,
		});
		if (!listed) {
			unmatched.push(stock);
			const change = planUnlisted(stock, await baselineIsin(stock), { now });
			if (change) changes.push({ stock, listed: null, ...change });
			continue;
		}
		const fromIsin = stock.isinChange ? null : await baselineIsin(stock);
		const recorded =
			stock.quantity > 0 && isSplitLikeChange(fromIsin, listed.isin) ? await splitRecordedSinceFirstBuy(stock) : false;
		const change = planStockSync(stock, listed, { baselineIsin: fromIsin, splitRecordedSinceFirstBuy: recorded, now });
		if (Object.keys(change.set).length || change.rename || change.unset.length) changes.push({ stock, listed, ...change });
	}

	if (apply && changes.length) {
		const users = new Set();
		for (const c of changes) {
			const { renamed } = await applyChange(c.stock, c);
			c.renamed = renamed;
			users.add(String(c.stock.userId));
		}
		await subscriptionService.resync();
		for (const userId of users) portfolioEvents.holdingsChanged(userId);
		logInfo("Instrument sync applied", {
			stocks: changes.length,
			flagged: changes.filter((c) => c.set.isinChange).length,
			renamed: changes.filter((c) => c.renamed).length,
			unlisted: changes.filter((c) => c.set.unlisted).length,
		});
	}

	return { skipped: false, changes, unmatched };
}

/** Holdings with something saved that only their user can settle: a likely split, a price hint, or a stock no longer listed. */
export const listAwaitingAnswer = () =>
	Stock.find({
		quantity: { $gt: 0 },
		$or: [{ isinChange: { $exists: true } }, { priceHint: { $exists: true } }, { unlisted: { $exists: true } }],
	})
		.sort({ stockName: 1, userId: 1 })
		.lean();
