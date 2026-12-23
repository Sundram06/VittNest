import mongoose from "mongoose";
import { CorporateAction, Stock } from "../models/index.mjs";
import {
	FRACTIONAL_LOT_MESSAGE,
	INCONSISTENT_HISTORY_MESSAGE,
	fractionalLots,
	loadLedger,
	persistReplay,
	replayFor,
	withTransaction,
} from "./ledger.service.mjs";
import { portfolioEvents } from "./portfolio-events.mjs";

const startOfUtcDay = (date) => {
	const d = new Date(date);
	return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
};

const sameDay = (a, b) => startOfUtcDay(a).getTime() === startOfUtcDay(b).getTime();

class Rejected extends Error {
	constructor(error, statusCode) {
		super(error);
		this.result = { error, statusCode };
	}
}

// Replays the whole ledger with the change applied and writes only if every sale
// still has shares to draw on and no lot ends up holding a fraction of a share.
async function changeAndRebuild(userId, stockId, change) {
	try {
		return await withTransaction(async (session) => {
			const stock = await Stock.findOne({ _id: stockId, userId }).session(session);
			if (!stock) throw new Rejected("Stock not found", 404);

			const before = await loadLedger(stock._id, session);
			if (replayFor(before).shortfall) throw new Rejected(INCONSISTENT_HISTORY_MESSAGE, 409);

			const outcome = await change(stock, before.actions, session);
			const ledger = await loadLedger(stock._id, session);
			const result = replayFor(ledger);
			if (result.shortfall) {
				throw new Rejected(
					"With this change a sale would need more shares than were held. Check the date and ratio.",
					400,
				);
			}
			if (fractionalLots(ledger.lots, result).length) throw new Rejected(FRACTIONAL_LOT_MESSAGE, 400);

			await persistReplay({ stock, lots: ledger.lots, events: ledger.events, result, session });
			return { ...outcome, stock };
		});
	} catch (err) {
		if (err instanceof Rejected) return err.result;
		throw err;
	}
}

// ratioFrom shares held before exDate become ratioTo shares. A 1:5 split is 1 → 5;
// a 1:1 bonus (one free share per share held) is 1 → 2.
export async function recordCorporateAction(userId, { stockId, type, exDate, ratioFrom, ratioTo }) {
	if (!mongoose.isValidObjectId(stockId)) return { error: "Stock not found", statusCode: 404 };
	const outcome = await changeAndRebuild(userId, stockId, async (stock, existing, session) => {
		// Companies announce a split and a bonus with one ex-date (Bajaj Finance, June
		// 2025), so only the very same action twice is refused.
		const duplicate = existing.some(
			(a) => sameDay(a.exDate, exDate) && a.type === type && a.ratioFrom === ratioFrom && a.ratioTo === ratioTo,
		);
		if (duplicate) {
			throw new Rejected("This split or bonus is already recorded.", 409);
		}
		if (stock.isinChange?.toIsin) stock.isinConfirmed = stock.isinChange.toIsin;
		stock.isinChange = undefined;
		stock.priceHint = undefined;
		const [action] = await CorporateAction.create(
			[{ userId: stock.userId, stockId: stock._id, type, exDate: startOfUtcDay(exDate), ratioFrom, ratioTo }],
			{ session },
		);
		return { action };
	});
	if (!outcome.error) portfolioEvents.holdingsChanged(userId);
	return outcome;
}

export async function deleteCorporateAction(userId, actionId) {
	if (!mongoose.isValidObjectId(actionId)) return { error: "Split or bonus not found", statusCode: 404 };
	const action = await CorporateAction.findOne({ _id: actionId, userId });
	if (!action) return { error: "Split or bonus not found", statusCode: 404 };
	const outcome = await changeAndRebuild(userId, action.stockId, async (_stock, _existing, session) => {
		const deleted = await CorporateAction.deleteOne({ _id: action._id, userId }, { session });
		if (!deleted.deletedCount) throw new Rejected("Split or bonus not found", 404);
		return { action };
	});
	if (!outcome.error) portfolioEvents.holdingsChanged(userId);
	return outcome;
}

export const listCorporateActions = (userId) => CorporateAction.find({ userId }).sort({ exDate: 1, _id: 1 });
