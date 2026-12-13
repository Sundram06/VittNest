import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";

vi.mock("../../src/services/market-calendar.service.mjs", () => ({
	checkTradingDate: async () => ({ allowed: true }),
}));

const { CorporateAction, History, ImportBatch, SellEvent, Stock } = await import("../../src/models/index.mjs");
const { createStockForUser } = await import("../../src/services/stock.service.mjs");
const { sellHistory } = await import("../../src/services/history.service.mjs");
const { recordCorporateAction } = await import("../../src/services/corporate-action.service.mjs");
const { buildBackup } = await import("../../src/services/export.service.mjs");
const { previewImport } = await import("../../src/services/transfer/plan.service.mjs");
const { commitImport } = await import("../../src/services/transfer/commit.service.mjs");
const { undoImport } = await import("../../src/services/transfer/batches.service.mjs");

const d = (s) => new Date(`${s}T00:00:00.000Z`);
const alice = new mongoose.Types.ObjectId();
const bob = new mongoose.Types.ObjectId();
let replset;

beforeAll(async () => {
	replset = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
	await mongoose.connect(replset.getUri());
	await Promise.all([History, SellEvent, Stock, ImportBatch, CorporateAction].map((m) => m.init()));
}, 120_000);

afterAll(async () => {
	await mongoose.disconnect();
	await replset?.stop();
});

beforeEach(async () => {
	await Promise.all([History, SellEvent, Stock, ImportBatch, CorporateAction].map((m) => m.deleteMany({})));
});

async function stockWithSplit(userId) {
	await createStockForUser(userId, { stockName: "SAMPLESPLIT", quantity: 10, avgPrice: 500, date: d("2025-01-02") });
	const stock = await Stock.findOne({ userId, stockName: "SAMPLESPLIT" });
	await sellHistory(userId, { stockId: stock._id, quantity: 4, avgPrice: 600, date: d("2025-02-03") });
	await recordCorporateAction(userId, {
		stockId: String(stock._id),
		type: "SPLIT",
		exDate: d("2025-03-10"),
		ratioFrom: 1,
		ratioTo: 5,
	});
	await sellHistory(userId, { stockId: stock._id, quantity: 10, avgPrice: 130, date: d("2025-04-01") });
	return stock;
}

async function viewOf(userId) {
	const stock = await Stock.findOne({ userId, stockName: "SAMPLESPLIT" }).lean();
	const events = await SellEvent.find({ stockId: stock._id }).sort({ date: 1 }).lean();
	const actions = await CorporateAction.find({ stockId: stock._id }).lean();
	return {
		quantity: stock.quantity,
		avgPrice: stock.avgPrice,
		sells: events.map((e) => [e.quantity, e.price, e.pnl]),
		actions: actions.map((a) => [a.type, a.exDate.toISOString(), a.ratioFrom, a.ratioTo]),
	};
}

const fileOf = async (userId) => JSON.stringify(await buildBackup(userId));

describe("splits in the backup", () => {
	it("exports the split and restores identical numbers", async () => {
		await stockWithSplit(alice);
		const content = await fileOf(alice);
		expect(JSON.parse(content).stocks[0].actions).toEqual([
			{ type: "SPLIT", exDate: "2025-03-10T00:00:00.000Z", ratioFrom: 1, ratioTo: 5 },
		]);

		const preview = await previewImport(bob, { files: [{ content }] });
		expect(preview.stocks[0]).toMatchObject({ status: "new", adds: { actions: 1 } });

		await commitImport(bob, { files: [{ content }] });
		const restored = await viewOf(bob);
		expect(restored).toEqual(await viewOf(alice));
		expect(restored.quantity).toBe(20);
	});

	it("sees nothing new when the same backup is imported again", async () => {
		await stockWithSplit(alice);
		const content = await fileOf(alice);
		const preview = await previewImport(alice, { files: [{ content }] });
		expect(preview.stocks[0].status).toBe("unchanged");
	});

	it("adds a split from the backup to a stock that lacks it", async () => {
		await stockWithSplit(alice);
		const content = await fileOf(alice);
		await createStockForUser(bob, { stockName: "SAMPLESPLIT", quantity: 10, avgPrice: 500, date: d("2025-01-02") });

		const { batch } = await commitImport(bob, { files: [{ content }] });
		expect(batch.stocks.merged).toBe(1);
		expect((await viewOf(bob)).actions).toHaveLength(1);
	});

	it("refuses a merge when the backup's split on that day has another ratio", async () => {
		await stockWithSplit(alice);
		const file = JSON.parse(await fileOf(alice));
		file.stocks[0].actions[0].ratioTo = 2;
		file.stocks[0].sells = file.stocks[0].sells.slice(0, 1);
		await stockWithSplit(bob);

		const preview = await previewImport(bob, { files: [{ content: JSON.stringify(file) }] });
		expect(preview.stocks[0].options.merge).toMatchObject({ ok: false, reason: expect.stringMatching(/different split/) });
	});

	it("replace takes the backup's splits; undo brings the old ones back", async () => {
		await stockWithSplit(bob);
		const before = await viewOf(bob);
		await createStockForUser(alice, { stockName: "SAMPLESPLIT", quantity: 7, avgPrice: 90, date: d("2025-05-02") });
		const content = await fileOf(alice);

		const { batch } = await commitImport(bob, { files: [{ content }], choices: { SAMPLESPLIT: "replace" } });
		expect(await viewOf(bob)).toMatchObject({ quantity: 7, actions: [] });

		await undoImport(bob, batch.id);
		expect(await viewOf(bob)).toEqual(before);
	});

	it("keeps a stored split when a broker tradebook replaces the stock", async () => {
		await stockWithSplit(bob);
		const csv = [
			"symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time",
			"SAMPLESPLIT,INE000S00001,2025-01-02,NSE,EQ,EQ,buy,false,10,500,T1,O1,2025-01-02T10:00:00",
			"SAMPLESPLIT,INE000S00001,2025-04-01,NSE,EQ,EQ,sell,false,30,130,T2,O2,2025-04-01T10:00:00",
		].join("\n");
		const { batch } = await commitImport(bob, { files: [{ content: csv }], choices: { SAMPLESPLIT: "replace" } });
		expect(batch.stocks.replaced).toBe(1);
		expect(await viewOf(bob)).toMatchObject({ quantity: 20, actions: [["SPLIT", "2025-03-10T00:00:00.000Z", 1, 5]] });
	});

	it("restores a split and a bonus that share an ex-date, and sees nothing new on re-import", async () => {
		await createStockForUser(alice, { stockName: "SAMPLEBOTH", quantity: 2, avgPrice: 9000, date: d("2025-01-02") });
		const stock = await Stock.findOne({ userId: alice, stockName: "SAMPLEBOTH" });
		const base = { stockId: String(stock._id), exDate: d("2025-06-16") };
		await recordCorporateAction(alice, { ...base, type: "SPLIT", ratioFrom: 1, ratioTo: 2 });
		await recordCorporateAction(alice, { ...base, type: "BONUS", ratioFrom: 1, ratioTo: 5 });
		const content = await fileOf(alice);

		await commitImport(bob, { files: [{ content }] });
		expect(await Stock.findOne({ userId: bob, stockName: "SAMPLEBOTH" }).lean()).toMatchObject({ quantity: 20 });
		const again = await previewImport(bob, { files: [{ content }] });
		expect(again.stocks.find((s) => s.stockName === "SAMPLEBOTH").status).toBe("unchanged");
	});
});
