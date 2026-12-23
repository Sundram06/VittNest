import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";

vi.mock("../../src/services/market-calendar.service.mjs", () => ({
	checkTradingDate: async () => ({ allowed: true }),
}));

const { CorporateAction, History, SellEvent, Stock, User } = await import("../../src/models/index.mjs");
const { createStockForUser, deleteStockById, deleteAllStocks, listStocksForUser } = await import(
	"../../src/services/stock.service.mjs"
);
const { createHistory, sellHistory } = await import("../../src/services/history.service.mjs");
const { recordCorporateAction, deleteCorporateAction } = await import(
	"../../src/services/corporate-action.service.mjs"
);
const { deleteUserAccount } = await import("../../src/services/account.service.mjs");

const d = (s) => new Date(`${s}T00:00:00.000Z`);
let userId;
let replset;

beforeAll(async () => {
	replset = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
	await mongoose.connect(replset.getUri());
	await Promise.all([History.init(), SellEvent.init(), Stock.init(), CorporateAction.init(), User.init()]);
}, 120_000);

afterAll(async () => {
	await mongoose.disconnect();
	await replset?.stop();
});

beforeEach(async () => {
	await Promise.all(
		[History, SellEvent, Stock, CorporateAction, User].map((model) => model.deleteMany({})),
	);
	const user = await User.create({ name: "Sample", email: "sample@example.com", provider: "local", password: "x" });
	userId = user._id;
});

async function newStock(name, date, quantity, avgPrice) {
	await createStockForUser(userId, { stockName: name, quantity, avgPrice, date: d(date) });
	return Stock.findOne({ userId, stockName: name });
}

const split = (stock, exDate, ratioFrom, ratioTo, type = "SPLIT") =>
	recordCorporateAction(userId, { stockId: String(stock._id), type, exDate: d(exDate), ratioFrom, ratioTo });

describe("corporate actions", () => {
	it("keeps an earlier sale's allocations and P&L when a split is recorded after it", async () => {
		const stock = await newStock("SAMPLESPLIT", "2025-01-01", 10, 500);
		await sellHistory(userId, { stockId: stock._id, quantity: 4, avgPrice: 600, date: d("2025-02-01") });
		const before = await SellEvent.findOne({ stockId: stock._id }).lean();

		const res = await split(stock, "2025-03-10", 1, 5);
		expect(res.error).toBeUndefined();

		const after = await SellEvent.findOne({ stockId: stock._id }).lean();
		expect(after.pnl).toBe(before.pnl);
		expect(after.allocations).toEqual(before.allocations);

		const lot = await History.findOne({ stockId: stock._id });
		expect(lot).toMatchObject({ quantity: 10, avgPrice: 500, quantitySold: 20, splitFactor: 5, pnl: 400 });

		const updated = await Stock.findById(stock._id);
		expect(updated.quantity).toBe(30);
		expect(updated.avgPrice).toBe(100);

		const [listed] = await listStocksForUser(userId);
		expect(listed).toMatchObject({ quantity: 30, avgPrice: 100, totalCostOfStock: 3000 });
	});

	it("lets post-split shares be sold and adds bought later in current units", async () => {
		const stock = await newStock("SAMPLESPLIT", "2025-01-01", 10, 500);
		await split(stock, "2025-03-10", 1, 5);
		await createHistory(userId, { stockId: String(stock._id), quantity: 10, avgPrice: 120, date: d("2025-04-01") });

		const res = await sellHistory(userId, { stockId: stock._id, quantity: 55, avgPrice: 130, date: d("2025-05-01") });
		expect(res.error).toBeUndefined();
		expect(res.totalPnl).toBe(50 * 30 + 5 * 10);
		expect((await Stock.findById(stock._id)).quantity).toBe(5);
	});

	it("rejects an action dated so a later sale loses shares, and writes nothing", async () => {
		const stock = await newStock("SAMPLESPLIT", "2025-01-01", 10, 500);
		await split(stock, "2025-02-01", 1, 2);
		await sellHistory(userId, { stockId: stock._id, quantity: 15, avgPrice: 300, date: d("2025-03-01") });

		const del = await deleteCorporateAction(userId, (await CorporateAction.findOne())._id);
		expect(del).toMatchObject({ statusCode: 400 });
		expect(await CorporateAction.countDocuments()).toBe(1);
		expect((await Stock.findById(stock._id)).quantity).toBe(5);
	});

	it("rejects a ratio that leaves a fraction of a share", async () => {
		const stock = await newStock("SAMPLESPLIT", "2025-01-01", 3, 500);
		const res = await split(stock, "2025-03-10", 2, 3);
		expect(res).toMatchObject({ statusCode: 400 });
		expect(await CorporateAction.countDocuments()).toBe(0);
		expect(await History.findOne({ stockId: stock._id })).toMatchObject({ splitFactor: undefined });
	});

	it("rejects a backdated purchase the existing split would make fractional", async () => {
		const stock = await newStock("SAMPLESPLIT", "2025-01-01", 4, 500);
		await split(stock, "2025-03-10", 2, 3);
		const res = await createHistory(userId, {
			stockId: String(stock._id),
			quantity: 3,
			avgPrice: 480,
			date: d("2025-02-01"),
		});
		expect(res).toMatchObject({ statusCode: 400 });
		expect(await History.countDocuments({ stockId: stock._id })).toBe(1);
	});

	it("takes a split and a bonus on one ex-date, but not the same action twice", async () => {
		const stock = await newStock("SAMPLESPLIT", "2025-01-01", 2, 9000);
		expect((await split(stock, "2025-06-16", 1, 2)).error).toBeUndefined();
		expect((await split(stock, "2025-06-16", 1, 5, "BONUS")).error).toBeUndefined();
		expect(await Stock.findById(stock._id)).toMatchObject({ quantity: 20, avgPrice: 900 });
		expect(await split(stock, "2025-06-16", 1, 2)).toMatchObject({ statusCode: 409 });
	});

	it("rejects another user's stock", async () => {
		const stock = await newStock("SAMPLESPLIT", "2025-01-01", 10, 500);
		await split(stock, "2025-03-10", 1, 5);

		const other = new mongoose.Types.ObjectId();
		const res = await recordCorporateAction(other, {
			stockId: String(stock._id),
			type: "BONUS",
			exDate: d("2025-04-01"),
			ratioFrom: 1,
			ratioTo: 2,
		});
		expect(res).toMatchObject({ statusCode: 404 });
		expect(await deleteCorporateAction(other, (await CorporateAction.findOne())._id)).toMatchObject({
			statusCode: 404,
		});
	});

	it("restores the original numbers when the action is removed", async () => {
		const stock = await newStock("SAMPLESPLIT", "2025-01-01", 10, 500);
		await split(stock, "2025-03-10", 1, 2, "BONUS");
		expect((await Stock.findById(stock._id)).quantity).toBe(20);

		await deleteCorporateAction(userId, (await CorporateAction.findOne())._id);
		const lot = await History.findOne({ stockId: stock._id }).lean();
		expect(lot.splitFactor).toBeUndefined();
		expect(await Stock.findById(stock._id)).toMatchObject({ quantity: 10, avgPrice: 500 });
	});

	it("is removed with its stock, with all stocks, and with the user", async () => {
		const a = await newStock("SAMPLEA", "2025-01-01", 10, 500);
		const b = await newStock("SAMPLEB", "2025-01-01", 10, 500);
		const c = await newStock("SAMPLEC", "2025-01-01", 10, 500);
		for (const s of [a, b, c]) await split(s, "2025-03-10", 1, 5);

		await deleteStockById(userId, a._id);
		expect(await CorporateAction.countDocuments({ stockId: a._id })).toBe(0);
		expect(await CorporateAction.countDocuments()).toBe(2);

		await deleteAllStocks(userId);
		expect(await CorporateAction.countDocuments()).toBe(0);

		const d2 = await newStock("SAMPLED", "2025-01-01", 10, 500);
		await split(d2, "2025-03-10", 1, 5);
		await deleteUserAccount(userId);
		expect(await CorporateAction.countDocuments()).toBe(0);
	});
});
