import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";

vi.mock("../../src/services/market-calendar.service.mjs", () => ({
	checkTradingDate: async () => ({ allowed: true }),
}));

const { CorporateAction, History, SellEvent, Stock } = await import("../../src/models/index.mjs");
const { instrumentMaster } = await import("../../src/services/instrument-master.service.mjs");
const { createStockForUser } = await import("../../src/services/stock.service.mjs");
const { sellHistory } = await import("../../src/services/history.service.mjs");
const { recordCorporateAction } = await import("../../src/services/corporate-action.service.mjs");
const { convertStock, previewConversion } = await import("../../src/services/conversion.service.mjs");

const d = (s) => new Date(`${s}T00:00:00.000Z`);
const userId = new mongoose.Types.ObjectId();
let replset;

const listing = (symbol, isin, token) => ({ trading_symbol: symbol, instrument_key: `NSE_EQ|${isin}`, isin, exchange_token: token, exchange: "NSE" });
const today = [listing("FULLPAID", "INE111A01011", "2001"), listing("MERGEDINTO", "INE222B01011", "2002")];

beforeAll(async () => {
	replset = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
	await mongoose.connect(replset.getUri());
	await Promise.all([History, SellEvent, Stock, CorporateAction].map((m) => m.init()));
}, 120_000);

afterAll(async () => {
	await mongoose.disconnect();
	await replset?.stop();
});

beforeEach(async () => {
	await Promise.all([History, SellEvent, Stock, CorporateAction].map((m) => m.deleteMany({})));
	instrumentMaster.use(today, "upstox");
});

async function holding(stockName, quantity, avgPrice, date) {
	await createStockForUser(userId, { stockName, quantity, avgPrice, date: d(date) });
	return Stock.findOne({ userId, stockName });
}

describe("moving a holding into the stock it became", () => {
	it("moves partly-paid shares into the fully paid stock, adding the call money to the cost", async () => {
		const pp = await holding("PARTLYPAID", 5, 140, "2021-10-05");
		await History.updateOne({ stockId: pp._id }, { $set: { externalTradeId: "T-PP-1", isin: "IN9111A01019" } });
		const input = { intoSymbol: "FULLPAID", ratioFrom: 1, ratioTo: 1, extraPerShare: 400, date: d("2024-03-01") };

		const { preview } = await previewConversion(userId, String(pp._id), input);
		expect(preview).toMatchObject({
			from: { stockName: "PARTLYPAID", quantity: 5 },
			into: { stockName: "FULLPAID", exists: false, after: { quantity: 5, avgPrice: 540 } },
			cost: 2700,
		});
		expect(await Stock.countDocuments({ userId })).toBe(1);

		const { stock } = await convertStock(userId, String(pp._id), input);
		expect(stock).toMatchObject({ stockName: "FULLPAID", quantity: 5, avgPrice: 540, aliases: ["PARTLYPAID"], exchangeToken: "2001" });
		expect(await Stock.exists({ _id: pp._id })).toBeNull();
		const moved = await History.findOne({ stockId: stock._id }).lean();
		expect(moved).toMatchObject({
			quantity: 5,
			avgPrice: 540,
			externalTradeId: "T-PP-1",
			date: d("2021-10-05"),
			convertedFrom: { stockName: "PARTLYPAID", quantity: 5, avgPrice: 140, extraPerShare: 400 },
		});
		expect(moved.isin).toBeUndefined();
	});

	it("adds into a stock the user already holds, keeping FIFO by original dates", async () => {
		const target = await holding("MERGEDINTO", 3, 1000, "2023-01-02");
		const old = await holding("MERGEDOLD", 10, 300, "2020-06-01");

		const { stock } = await convertStock(userId, String(old._id), {
			intoSymbol: "MERGEDINTO",
			ratioFrom: 10,
			ratioTo: 3,
			extraPerShare: 0,
			date: d("2024-01-15"),
		});
		expect(String(stock._id)).toBe(String(target._id));
		expect(stock.quantity).toBe(6);
		const lots = await History.find({ stockId: target._id }).sort({ date: 1 }).lean();
		expect(lots.map((l) => [l.quantity, l.avgPrice])).toEqual([
			[3, 1000],
			[3, 1000],
		]);
		await sellHistory(userId, { stockId: target._id, quantity: 3, avgPrice: 1100, date: d("2024-06-03") });
		const sale = await SellEvent.findOne({ stockId: target._id }).lean();
		expect(String(sale.allocations[0].historyId)).toBe(String(lots[0]._id));
	});

	it("keeps the moved quantity right when the target split between the buy and the move", async () => {
		const target = await holding("MERGEDINTO", 2, 1000, "2019-01-02");
		await recordCorporateAction(userId, { stockId: String(target._id), type: "SPLIT", exDate: d("2022-01-10"), ratioFrom: 1, ratioTo: 2 });
		const old = await holding("MERGEDOLD", 4, 100, "2020-06-01");

		const { stock } = await convertStock(userId, String(old._id), {
			intoSymbol: "MERGEDINTO",
			ratioFrom: 1,
			ratioTo: 1,
			extraPerShare: 0,
			date: d("2023-01-02"),
		});
		expect(stock.quantity).toBe(4 + 4);
	});

	it("refuses a fraction of a share, sales, an unlisted target and a date before the last buy", async () => {
		const old = await holding("MERGEDOLD", 7, 300, "2020-06-01");
		const base = { intoSymbol: "MERGEDINTO", ratioFrom: 10, ratioTo: 3, extraPerShare: 0, date: d("2024-01-15") };
		expect(await previewConversion(userId, String(old._id), base)).toMatchObject({ statusCode: 400, error: expect.stringMatching(/cash for the fraction/) });
		expect(await previewConversion(userId, String(old._id), { ...base, intoSymbol: "NOWHERE", ratioTo: 10 })).toMatchObject({
			error: expect.stringMatching(/not listed/),
		});
		expect(await previewConversion(userId, String(old._id), { ...base, ratioTo: 10, date: d("2019-01-01") })).toMatchObject({
			error: expect.stringMatching(/on or after the last buy/),
		});

		await sellHistory(userId, { stockId: old._id, quantity: 1, avgPrice: 320, date: d("2021-01-04") });
		expect(await convertStock(userId, String(old._id), { ...base, ratioTo: 10 })).toMatchObject({ error: expect.stringMatching(/has sales/) });
		expect(await Stock.countDocuments({ userId })).toBe(1);
	});

	it("only moves the user's own stock", async () => {
		const old = await holding("MERGEDOLD", 10, 300, "2020-06-01");
		const other = new mongoose.Types.ObjectId();
		expect(
			await convertStock(other, String(old._id), { intoSymbol: "MERGEDINTO", ratioFrom: 1, ratioTo: 1, extraPerShare: 0, date: d("2024-01-15") }),
		).toMatchObject({ statusCode: 404 });
	});
});
