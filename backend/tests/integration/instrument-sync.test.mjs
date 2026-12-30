import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";

vi.mock("../../src/services/market-calendar.service.mjs", () => ({
	checkTradingDate: async () => ({ allowed: true }),
}));

const { CorporateAction, History, SellEvent, Stock } = await import("../../src/models/index.mjs");
const { instrumentMaster } = await import("../../src/services/instrument-master.service.mjs");
const { listAwaitingAnswer, syncStocks } = await import("../../src/services/instrument-sync.service.mjs");
const { loadBundledSymbolChanges, useSymbolChanges } = await import("../../src/services/symbol-change.service.mjs");
const { createStockForUser, dismissIsinChange, dismissPriceHint } = await import("../../src/services/stock.service.mjs");
const { checkPrices } = await import("../../src/services/price-check.service.mjs");
const { createHistory, sellHistory } = await import("../../src/services/history.service.mjs");
const { commitImport } = await import("../../src/services/transfer/commit.service.mjs");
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
	instrumentMaster.useSnapshot([]);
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

	it("marks a stock Upstox no longer lists, once, and clears the mark if it returns", async () => {
		const now = new Date("2026-12-12T00:00:00.000Z");
		const stock = await holding("DELISTED", "NSE_EQ|INE444D01011");

		const { unmatched } = await syncStocks({ now });
		expect(unmatched.map((s) => s.stockName)).toEqual(["DELISTED"]);
		expect((await Stock.findById(stock._id).lean()).unlisted).toEqual({ since: now });
		expect((await syncStocks()).changes).toHaveLength(0);

		instrumentMaster.use([...today, listing("DELISTED", "INE444D01011", "1004")], "upstox");
		await syncStocks();
		expect((await Stock.findById(stock._id).lean()).unlisted).toBeUndefined();
	});

	it("points partly-paid shares at the fully paid share they convert into", async () => {
		const stock = await holding("STEADYPP", "NSE_EQ|IN9333C01019");
		await syncStocks();
		expect((await Stock.findById(stock._id).lean()).unlisted).toMatchObject({ convertedTo: "STEADY" });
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

describe("a stock flagged as a likely split", () => {
	async function flagged() {
		const stock = await holding("SAMPLESPLIT", "NSE_EQ|INE111A01011");
		await syncStocks();
		return Stock.findById(stock._id);
	}

	it("refuses adds and sales until the user answers", async () => {
		const stock = await flagged();
		const blocked = { statusCode: 409, code: "SPLIT_CHECK_NEEDED" };
		expect(await sellHistory(userId, { stockId: stock._id, quantity: 1, avgPrice: 90, date: d("2026-12-01") })).toMatchObject(blocked);
		expect(
			await createHistory(userId, { stockId: String(stock._id), quantity: 1, avgPrice: 90, date: d("2026-12-01") }),
		).toMatchObject(blocked);
		expect(
			await createStockForUser(userId, { stockName: "SAMPLESPLIT", quantity: 1, avgPrice: 90, date: d("2026-12-01") }),
		).toMatchObject(blocked);
		expect(await History.countDocuments({ stockId: stock._id })).toBe(1);
	});

	it("is cleared by recording the split", async () => {
		const stock = await flagged();
		await recordCorporateAction(userId, {
			stockId: String(stock._id),
			type: "SPLIT",
			exDate: d("2025-09-22"),
			ratioFrom: 1,
			ratioTo: 5,
		});
		const after = await Stock.findById(stock._id).lean();
		expect(after.isinChange).toBeUndefined();
		expect(after.quantity).toBe(50);
		const sold = await sellHistory(userId, { stockId: stock._id, quantity: 5, avgPrice: 120, date: d("2026-12-01") });
		expect(sold.error).toBeUndefined();
	});

	it("is cleared when the user says there was no split, and only for their own stock", async () => {
		const stock = await flagged();
		expect(await dismissIsinChange(new mongoose.Types.ObjectId(), String(stock._id))).toMatchObject({ statusCode: 404 });
		await dismissIsinChange(userId, String(stock._id));
		expect((await Stock.findById(stock._id).lean()).isinChange).toBeUndefined();
		expect((await syncStocks()).changes).toHaveLength(0);
	});
});

describe("importing a renamed stock", () => {
	it("puts trades under the old and the new symbol into the one stock", async () => {
		const stock = await holding("OLDNAME", "NSE_EQ|INE222B01011");
		await Stock.updateOne({ _id: stock._id }, { $set: { exchangeToken: "1002" } });
		await syncStocks();

		const csv = [
			"symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time",
			"OLDNAME,INE222B01011,2025-03-03,NSE,EQ,EQ,buy,false,4,510,T1,O1,2025-03-03T10:00:00",
			"NEWNAME,INE222B01011,2026-02-02,NSE,EQ,EQ,sell,false,6,530,T2,O2,2026-02-02T10:00:00",
		].join("\n");
		const { batch } = await commitImport(userId, { files: [{ content: csv }] });

		expect(batch.stocks).toMatchObject({ created: 0, merged: 1 });
		expect(await Stock.countDocuments({ userId })).toBe(1);
		expect((await Stock.findById(stock._id).lean()).quantity).toBe(8);
	});
});

describe("a stock saved without an instrument key", () => {
	it("is flagged when the September 2025 list had an older ISIN for its symbol", async () => {
		instrumentMaster.useSnapshot([{ trading_symbol: "SAMPLESPLIT", instrument_key: "NSE_EQ|INE111A01011" }]);
		const stock = await holding("SAMPLESPLIT", undefined);

		await syncStocks();
		expect(await Stock.findById(stock._id).lean()).toMatchObject({
			instrumentKey: "NSE_EQ|INE111A01029",
			isinChange: { fromIsin: "INE111A01011", toIsin: "INE111A01029" },
		});
	});

	it("is left alone when the old list has the same ISIN as today", async () => {
		instrumentMaster.useSnapshot([{ trading_symbol: "STEADY", instrument_key: "NSE_EQ|INE333C01011" }]);
		const stock = await holding("STEADY", undefined);
		await syncStocks();
		const synced = await Stock.findById(stock._id).lean();
		expect(synced.isinChange).toBeUndefined();
		expect(synced.isinConfirmed).toBe("INE333C01011");
	});
});

describe("the ISIN on imported buys", () => {
	it("flags a holding bought under an older ISIN even when its stored key is current", async () => {
		const stock = await holding("SAMPLESPLIT", "NSE_EQ|INE111A01029");
		await History.updateMany({ stockId: stock._id }, { $set: { isin: "INE111A01011" } });

		await syncStocks();
		expect((await Stock.findById(stock._id).lean()).isinChange).toMatchObject({ fromIsin: "INE111A01011" });
	});

	it("does not ask again after the user said there was no split", async () => {
		const stock = await holding("SAMPLESPLIT", "NSE_EQ|INE111A01029");
		await History.updateMany({ stockId: stock._id }, { $set: { isin: "INE111A01011" } });
		await syncStocks();
		await dismissIsinChange(userId, String(stock._id));

		await syncStocks();
		const after = await Stock.findById(stock._id).lean();
		expect(after.isinChange).toBeUndefined();
		expect(after.isinConfirmed).toBe("INE111A01029");
	});
});

describe("a renamed stock saved without a key", () => {
	it("follows NSE's symbol change to the listed name", async () => {
		useSymbolChanges(new Map([["OLDNAME", { to: "NEWNAME", date: new Date("2025-04-09") }]]), "test");
		const stock = await holding("OLDNAME", undefined);

		const { unmatched } = await syncStocks();
		loadBundledSymbolChanges();
		expect(unmatched).toHaveLength(0);
		expect(await Stock.findById(stock._id).lean()).toMatchObject({
			stockName: "NEWNAME",
			aliases: ["OLDNAME"],
			instrumentKey: "NSE_EQ|INE222B01011",
			exchangeToken: "1002",
		});
	});
});

describe("daily price check", () => {
	const adjustedAround100 = async () => [
		{ date: "2025-01-02", price: 100, high: 102, low: 98 },
		{ date: "2026-01-05", price: 101, high: 103, low: 99 },
	];

	it("hints at a split for a holding bought far above the adjusted price, without blocking it", async () => {
		const stock = await holding("STEADY", "NSE_EQ|INE333C01011");
		const now = new Date("2026-12-12T00:00:00.000Z");

		await checkPrices({ candlesFor: adjustedAround100, now });
		const hinted = await Stock.findById(stock._id).lean();
		expect(hinted.priceHint).toMatchObject({ ratioFrom: 1, ratioTo: 5, lotDate: "2025-01-02", paid: 500, adjusted: 100 });
		expect(hinted.isinChange).toBeUndefined();

		const sold = await sellHistory(userId, { stockId: stock._id, quantity: 1, avgPrice: 600, date: d("2026-12-01") });
		expect(sold.error).toBeUndefined();
	});

	it("does not bring back a hint the user dismissed", async () => {
		const stock = await holding("STEADY", "NSE_EQ|INE333C01011");
		await checkPrices({ candlesFor: adjustedAround100 });
		await dismissPriceHint(userId, String(stock._id));

		const { changes } = await checkPrices({ candlesFor: adjustedAround100 });
		expect(changes).toHaveLength(0);
		expect((await Stock.findById(stock._id).lean()).priceHint).toBeUndefined();
	});

	it("is satisfied once the split is recorded", async () => {
		const stock = await holding("STEADY", "NSE_EQ|INE333C01011");
		await checkPrices({ candlesFor: adjustedAround100 });
		await recordCorporateAction(userId, {
			stockId: String(stock._id),
			type: "SPLIT",
			exDate: d("2025-06-02"),
			ratioFrom: 1,
			ratioTo: 5,
		});
		expect((await Stock.findById(stock._id).lean()).priceHint).toBeUndefined();
		expect((await checkPrices({ candlesFor: adjustedAround100 })).changes).toHaveLength(0);
	});

	it("keeps an existing hint when prices cannot be fetched", async () => {
		const stock = await holding("STEADY", "NSE_EQ|INE333C01011");
		await checkPrices({ candlesFor: adjustedAround100 });
		const result = await checkPrices({
			candlesFor: async () => {
				throw new Error("Upstox down");
			},
		});
		expect(result.failed).toBe(1);
		expect((await Stock.findById(stock._id).lean()).priceHint).toBeDefined();
	});
});

describe("using a stock's old symbol after a rename", () => {
	const renamed = () => useSymbolChanges(new Map([["OLDNAME", { to: "NEWNAME", date: new Date("2025-04-09") }]]), "test");
	const csv = (...rows) =>
		[
			"symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time",
			...rows,
		].join("\n");

	it("adds to the renamed stock instead of starting a second one", async () => {
		const stock = await holding("NEWNAME", "NSE_EQ|INE222B01011");
		await Stock.updateOne({ _id: stock._id }, { $set: { aliases: ["OLDNAME"] } });
		await createStockForUser(userId, { stockName: "OLDNAME", quantity: 2, avgPrice: 510, date: d("2025-02-03") });

		expect(await Stock.countDocuments({ userId })).toBe(1);
		expect((await Stock.findById(stock._id).lean()).quantity).toBe(12);
	});

	it("creates a stock typed under its old symbol under the current one", async () => {
		renamed();
		await createStockForUser(userId, { stockName: "OLDNAME", quantity: 2, avgPrice: 510, date: d("2025-02-03") });
		loadBundledSymbolChanges();
		expect(await Stock.findOne({ userId }).lean()).toMatchObject({
			stockName: "NEWNAME",
			aliases: ["OLDNAME"],
			instrumentKey: "NSE_EQ|INE222B01011",
		});
	});

	it("imports a tradebook that uses both names as one new stock", async () => {
		const { batch } = await commitImport(userId, {
			files: [
				{
					content: csv(
						"OLDNAME,INE222B01011,2025-03-03,NSE,EQ,EQ,buy,false,4,510,T1,O1,2025-03-03T10:00:00",
						"NEWNAME,INE222B01011,2026-02-02,NSE,EQ,EQ,sell,false,3,530,T2,O2,2026-02-02T10:00:00",
					),
				},
			],
		});
		expect(batch.stocks.created).toBe(1);
		expect(await Stock.find({ userId }).lean()).toEqual([
			expect.objectContaining({ stockName: "NEWNAME", aliases: ["OLDNAME"], quantity: 1 }),
		]);
	});

	it("keeps a symbol that is listed today, whatever ISIN the file gives", async () => {
		await commitImport(userId, {
			files: [{ content: csv("STEADY,INE222B01011,2025-03-03,NSE,EQ,EQ,buy,false,4,510,T1,O1,2025-03-03T10:00:00") }],
		});
		expect((await Stock.findOne({ userId }).lean()).stockName).toBe("STEADY");
	});
});

describe("a share listed only on BSE", () => {
	const bseOnly = { trading_symbol: "BSEONLY", instrument_key: "BSE_EQ|INE447A01015", isin: "INE447A01015", exchange_token: "500028", exchange: "BSE" };

	it("is found and priced on BSE instead of being marked unlisted", async () => {
		instrumentMaster.use([...today, bseOnly], "upstox");
		const stock = await holding("BSEONLY", undefined);
		instrumentMaster.use([...today, bseOnly], "upstox");

		const { unmatched } = await syncStocks();
		expect(unmatched).toHaveLength(0);
		const synced = await Stock.findById(stock._id).lean();
		expect(synced).toMatchObject({ exchange: "BSE", exchangeToken: "500028", instrumentKey: "BSE_EQ|INE447A01015" });
		expect(synced.unlisted).toBeUndefined();
	});

	it("moves to NSE when NSE lists it", async () => {
		instrumentMaster.use([...today, bseOnly], "upstox");
		const stock = await holding("BSEONLY", undefined);
		instrumentMaster.use([...today, bseOnly], "upstox");
		await syncStocks();

		instrumentMaster.use([...today, { ...bseOnly, instrument_key: "NSE_EQ|INE447A01015", exchange_token: "1005", exchange: "NSE" }], "upstox");
		await syncStocks();
		const moved = await Stock.findById(stock._id).lean();
		expect(moved.exchange).toBeUndefined();
		expect(moved).toMatchObject({ instrumentKey: "NSE_EQ|INE447A01015", exchangeToken: "1005" });
	});
});

describe("holdings waiting for an answer", () => {
	const names = async () => (await listAwaitingAnswer()).map((s) => s.stockName);

	it("still lists a saved flag when a later sync has nothing to change, until it is answered", async () => {
		const stock = await holding("SAMPLESPLIT", "NSE_EQ|INE111A01011");
		await holding("STEADY", "NSE_EQ|INE333C01011");
		await syncStocks();
		expect((await syncStocks({ apply: false })).changes).toHaveLength(0);
		expect(await names()).toEqual(["SAMPLESPLIT"]);

		await dismissIsinChange(userId, String(stock._id));
		expect(await names()).toEqual([]);
	});

	it("lists price hints and unlisted holdings, but not a stock with nothing held", async () => {
		await holding("DELISTED", "NSE_EQ|INE444D01011");
		await holding("STEADY", "NSE_EQ|INE333C01011");
		const sold = await holding("GONE", "NSE_EQ|INE555E01011");
		await Stock.updateOne({ _id: sold._id }, { $set: { quantity: 0 } });
		await syncStocks();
		await checkPrices({ candlesFor: async () => [{ date: "2025-01-02", price: 100, high: 102, low: 98 }] });
		expect(await names()).toEqual(["DELISTED", "STEADY"]);
	});
});
