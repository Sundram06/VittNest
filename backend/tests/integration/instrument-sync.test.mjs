import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";

vi.mock("../../src/services/market-calendar.service.mjs", () => ({
	checkTradingDate: async () => ({ allowed: true }),
}));

const { CorporateAction, History, SellEvent, Stock } = await import("../../src/models/index.mjs");
const { instrumentMaster } = await import("../../src/services/instrument-master.service.mjs");
const { syncStocks } = await import("../../src/services/instrument-sync.service.mjs");
const { createStockForUser } = await import("../../src/services/stock.service.mjs");
const { recordCorporateAction } = await import("../../src/services/corporate-action.service.mjs");

const d = (s) => new Date(`${s}T00:00:00.000Z`);
const userId = new mongoose.Types.ObjectId();
let replset;

// Made-up listings shaped like Upstox's NSE file.
const listing = (symbol, isin, token) => ({
	trading_symbol: symbol,
	instrument_key: `NSE_EQ|${isin}`,
	isin,
	exchange_token: token,
	exchange: "NSE",
});
const today = [
	listing("SAMPLESPLIT", "INE111A01029", "1001"),
	listing("NEWNAME", "INE222B01011", "1002"),
	listing("STEADY", "INE333C01011", "1003"),
];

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

async function holding(stockName, instrumentKey, quantity = 10) {
	instrumentMaster.use([], "bundled");
	await createStockForUser(userId, { stockName, instrumentKey, quantity, avgPrice: 500, date: d("2025-01-02") });
	instrumentMaster.use(today, "upstox");
	return Stock.findOne({ userId, stockName });
}

describe("daily instrument sync", () => {
	it("moves a split stock to its new key, stores its token and asks about the split", async () => {
		await holding("SAMPLESPLIT", "NSE_EQ|INE111A01011");
		const now = new Date("2026-12-12T00:00:00.000Z");

		const { changes } = await syncStocks({ now });
		expect(changes).toHaveLength(1);

		const stock = await Stock.findOne({ userId, stockName: "SAMPLESPLIT" }).lean();
		expect(stock).toMatchObject({
			instrumentKey: "NSE_EQ|INE111A01029",
			exchangeToken: "1001",
			isinChange: { fromIsin: "INE111A01011", toIsin: "INE111A01029", detectedAt: now },
		});
	});

	it("follows a rename by token and keeps the old name as an alias", async () => {
		const stock = await holding("OLDNAME", "NSE_EQ|INE222B01011");
		await Stock.updateOne({ _id: stock._id }, { $set: { exchangeToken: "1002" } });

		await syncStocks();
		const renamed = await Stock.findById(stock._id).lean();
		expect(renamed).toMatchObject({ stockName: "NEWNAME", aliases: ["OLDNAME"] });
		expect(renamed.isinChange).toBeUndefined();
	});

	it("keeps the name when the user already has a stock with the new one", async () => {
		const old = await holding("OLDNAME", "NSE_EQ|INE222B01011");
		await Stock.updateOne({ _id: old._id }, { $set: { exchangeToken: "1002" } });
		await holding("NEWNAME", "NSE_EQ|INE999Z01011");

		await syncStocks();
		expect((await Stock.findById(old._id).lean()).stockName).toBe("OLDNAME");
	});

	it("does not ask about a split the user already recorded", async () => {
		const stock = await holding("SAMPLESPLIT", "NSE_EQ|INE111A01011");
		await recordCorporateAction(userId, {
			stockId: String(stock._id),
			type: "SPLIT",
			exDate: d("2025-06-02"),
			ratioFrom: 1,
			ratioTo: 2,
		});

		await syncStocks();
		const synced = await Stock.findById(stock._id).lean();
		expect(synced.instrumentKey).toBe("NSE_EQ|INE111A01029");
		expect(synced.isinChange).toBeUndefined();
	});

	it("does not ask about a stock with nothing held", async () => {
		const stock = await holding("SAMPLESPLIT", "NSE_EQ|INE111A01011");
		await Stock.updateOne({ _id: stock._id }, { $set: { quantity: 0 } });
		await syncStocks();
		expect((await Stock.findById(stock._id).lean()).isinChange).toBeUndefined();
	});

	it("changes nothing on a second run, a dry run, or with only the bundled list", async () => {
		await holding("STEADY", "NSE_EQ|INE333C01011");
		await holding("SAMPLESPLIT", "NSE_EQ|INE111A01011");

		const dry = await syncStocks({ apply: false });
		expect(dry.changes).toHaveLength(2);
		expect((await Stock.findOne({ stockName: "STEADY" }).lean()).exchangeToken).toBeUndefined();

		instrumentMaster.use(today, "bundled");
		expect(await syncStocks()).toMatchObject({ skipped: true });

		instrumentMaster.use(today, "upstox");
		await syncStocks();
		expect((await syncStocks()).changes).toHaveLength(0);
	});

	it("leaves a stock Upstox no longer lists", async () => {
		await holding("DELISTED", "NSE_EQ|INE444D01011");
		const { unmatched, changes } = await syncStocks();
		expect(unmatched.map((s) => s.stockName)).toEqual(["DELISTED"]);
		expect(changes).toHaveLength(0);
	});

	it("stores the current key and token on a stock added while the live list is loaded", async () => {
		await createStockForUser(userId, {
			stockName: "SAMPLESPLIT",
			instrumentKey: "NSE_EQ|INE111A01011",
			quantity: 5,
			avgPrice: 100,
			date: d("2026-01-05"),
		});
		expect(await Stock.findOne({ stockName: "SAMPLESPLIT" }).lean()).toMatchObject({
			instrumentKey: "NSE_EQ|INE111A01029",
			exchangeToken: "1001",
		});
	});
});
