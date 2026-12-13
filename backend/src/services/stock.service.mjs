import mongoose from "mongoose";
import { CorporateAction, History, SellEvent, Stock } from "../models/index.mjs";
import { subscriptionService } from "./subscription.service.mjs";
import { instrumentMaster } from "./instrument-master.service.mjs";
import { portfolioEvents } from "./portfolio-events.mjs";
import { addLotAndRebuild, withTransaction } from "./ledger.service.mjs";
import { checkTradingDate } from "./market-calendar.service.mjs";
import { hintKey } from "../utils/price-check.mjs";

// Adding or selling at pre-split quantities would put the ledger out of step
// with the demat account, so both wait until the user answers.
export const splitCheckError = (stock) =>
	stock?.isinChange
		? {
				error: `${stock.stockName} has a new ISIN, which usually means a split. Record the split, or confirm there was none, before adding or selling.`,
				statusCode: 409,
				code: "SPLIT_CHECK_NEEDED",
			}
		: null;

export async function dismissIsinChange(userId, stockId) {
	if (!mongoose.isValidObjectId(stockId)) return { error: "Stock not found", statusCode: 404 };
	const flagged = await Stock.findOne({ _id: stockId, userId });
	if (!flagged) return { error: "Stock not found", statusCode: 404 };
	const stock = await Stock.findOneAndUpdate(
		{ _id: flagged._id },
		{
			$unset: { isinChange: "" },
			...(flagged.isinChange?.toIsin && { $set: { isinConfirmed: flagged.isinChange.toIsin } }),
		},
		{ new: true },
	);
	return { stock };
}

export async function dismissPriceHint(userId, stockId) {
	if (!mongoose.isValidObjectId(stockId)) return { error: "Stock not found", statusCode: 404 };
	const stock = await Stock.findOne({ _id: stockId, userId });
	if (!stock) return { error: "Stock not found", statusCode: 404 };
	if (stock.priceHint) {
		stock.priceHintDismissed = hintKey(stock.priceHint);
		stock.priceHint = undefined;
		await stock.save();
	}
	return { stock };
}

export const createStockForUser = async (userId, stockInput) => {
	const tradingCheck = await checkTradingDate(stockInput.date || new Date());
	if (!tradingCheck.allowed) {
		return { error: tradingCheck.reason, statusCode: 400 };
	}

	// Typing a stock's old symbol (ZOMATO after it became ETERNAL) must find the
	// renamed stock, not start a second one that never gets a price.
	const listedName = instrumentMaster.currentSymbolFor({ key: stockInput.instrumentKey, symbol: stockInput.stockName });
	const names = [...new Set([stockInput.stockName, listedName].filter(Boolean))];
	const existingStock = await Stock.findOne({
		userId,
		$or: [{ stockName: { $in: names } }, { aliases: { $in: names } }],
	});

	if (existingStock) {
		const blocked = splitCheckError(existingStock);
		if (blocked) return blocked;
		const history = new History({
			stockId: existingStock._id,
			userId,
			stockName: stockInput.stockName,
			quantity: stockInput.quantity,
			avgPrice: stockInput.avgPrice,
			date: stockInput.date,
			...(stockInput.instrumentKey && { instrumentKey: stockInput.instrumentKey }),
		});

		// A backdated lot moves the FIFO allocations of existing sells, so the whole ledger is replayed.
		const saved = await addLotAndRebuild(existingStock, history);
		if (saved.error) return saved;

		if (stockInput.instrumentKey) {
			subscriptionService.addSymbol(
				existingStock.stockName,
				stockInput.instrumentKey,
				existingStock.exchangeToken,
				existingStock.exchange,
			);
		}
		portfolioEvents.holdingsChanged(userId);
		return { history: history.toObject(), stock: existingStock.toObject() };
	}

	const stockName = listedName ?? stockInput.stockName;
	const newStock = {
		...stockInput,
		stockName,
		...(stockName !== stockInput.stockName && { aliases: [stockInput.stockName] }),
		...instrumentMaster.identityFor({ key: stockInput.instrumentKey, symbol: stockInput.stockName }),
		userId,
	};
	const stock = new Stock(newStock);
	const historyPayload = {
		...newStock,
		stockId: stock._id,
		userId,
	};

	const history = new History(historyPayload);
	await withTransaction(async (session) => {
		await stock.save({ session });
		await history.save({ session });
	});
	subscriptionService.addSymbol(stock.stockName, stock.instrumentKey, stock.exchangeToken, stock.exchange);
	portfolioEvents.holdingsChanged(userId);
	return historyPayload;
};

export const listHeldSymbols = async (userId) =>
	Stock.distinct("stockName", { userId: new mongoose.Types.ObjectId(userId), quantity: { $gt: 0 } });

const summariseOpenLots = (lots) => {
	let remainingQty = 0;
	let remainingCost = 0;
	for (const lot of lots) {
		const factor = lot.splitFactor || 1;
		const unsold = lot.quantity * factor - (lot.quantitySold || 0);
		if (unsold > 0) {
			remainingQty += unsold;
			remainingCost += unsold * (lot.avgPrice / factor);
		}
	}
	if (remainingQty === 0) return { quantity: 0, avgPrice: 0, totalCostOfStock: 0 };

	const avgPrice = Number((remainingCost / remainingQty).toFixed(2));
	return { quantity: remainingQty, avgPrice, totalCostOfStock: parseFloat((remainingQty * avgPrice).toFixed(2)) };
};

export const listStocksForUser = async (userId) => {
	const stocks = await Stock.find({ userId: new mongoose.Types.ObjectId(userId) });
	if (stocks.length === 0) return [];

	const lots = await History.find({ stockId: { $in: stocks.map((stock) => stock._id) } })
		.select("stockId quantity quantitySold avgPrice splitFactor")
		// A fixed order keeps the floating-point sums reproducible.
		.sort({ stockId: 1, date: 1, _id: 1 })
		.lean();
	const lotsByStock = new Map();
	for (const lot of lots) {
		const key = String(lot.stockId);
		if (!lotsByStock.has(key)) lotsByStock.set(key, []);
		lotsByStock.get(key).push(lot);
	}

	return stocks.map((stock) => ({
		...stock.toObject(),
		...summariseOpenLots(lotsByStock.get(String(stock._id)) ?? []),
	}));
};

export const deleteAllStocks = async (userId) => {
	const stocks = await Stock.find({ userId }).select("_id");
	const stockIds = stocks.map((stock) => stock._id);

	await withTransaction(async (session) => {
		await Stock.deleteMany({ userId }, { session });
		await History.deleteMany({ stockId: { $in: stockIds } }, { session });
		await SellEvent.deleteMany({ stockId: { $in: stockIds } }, { session });
		await CorporateAction.deleteMany({ stockId: { $in: stockIds } }, { session });
	});
};

export const deleteStockById = async (userId, stockId) => {
	await withTransaction(async (session) => {
		const deleted = await Stock.findOneAndDelete({ _id: stockId, userId }, { session });
		// Deleting History by stockId alone would let a user wipe another user's lots.
		if (!deleted) return;
		await History.deleteMany({ stockId: deleted._id }, { session });
		await SellEvent.deleteMany({ stockId: deleted._id }, { session });
		await CorporateAction.deleteMany({ stockId: deleted._id }, { session });
	});
};
