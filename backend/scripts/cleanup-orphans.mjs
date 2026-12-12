// Removes stocks of deleted users (with their history, sell events and splits) and any of
// those whose stock is gone. Dry run by default; --apply deletes after a JSON backup.
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { CorporateAction, History, SellEvent, Stock, User } from "../src/models/index.mjs";
import { withTransaction } from "../src/services/ledger.service.mjs";

const APPLY = process.argv.includes("--apply");

async function main() {
	await mongoose.connect(process.env.DB_URI);
	console.log(`Mode: ${APPLY ? "APPLY (deletes)" : "dry run (read only)"}\n`);

	const userIds = new Set((await User.find({}, { _id: 1 }).lean()).map((u) => String(u._id)));
	const stocks = await Stock.find({}).lean();
	const stockIds = new Set(stocks.map((s) => String(s._id)));

	const deadStocks = stocks.filter((s) => !userIds.has(String(s.userId)));
	const deadStockIds = deadStocks.map((s) => s._id);
	const deadStockIdSet = new Set(deadStockIds.map(String));

	const histories = await History.find({}).lean();
	const sellEvents = await SellEvent.find({}).lean();
	const isDead = (row) => !stockIds.has(String(row.stockId)) || deadStockIdSet.has(String(row.stockId));
	const deadHistories = histories.filter(isDead);
	const deadSellEvents = sellEvents.filter(isDead);
	const deadActions = (await CorporateAction.find({}).lean()).filter(isDead);

	console.log(`Stocks owned by a deleted user: ${deadStocks.length}`);
	for (const s of deadStocks) console.log(`    ${s.stockName} (${s._id}), user ${s.userId}`);
	console.log(`History rows to remove:         ${deadHistories.length}`);
	console.log(`    of which stock is missing:  ${histories.filter((r) => !stockIds.has(String(r.stockId))).length}`);
	console.log(`Sell events to remove:          ${deadSellEvents.length}`);
	console.log(`Splits and bonuses to remove:   ${deadActions.length}`);

	const nothing = !deadStocks.length && !deadHistories.length && !deadSellEvents.length && !deadActions.length;
	if (nothing) console.log("\nNothing to clean.");

	if (APPLY && !nothing) {
		const dir = path.resolve("backups");
		fs.mkdirSync(dir, { recursive: true });
		const file = path.join(dir, `orphans-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
		fs.writeFileSync(
			file,
			JSON.stringify({ exportedAt: new Date().toISOString(), stocks: deadStocks, histories: deadHistories, sellEvents: deadSellEvents, corporateActions: deadActions }, null, 2),
		);
		console.log(`\nBackup written: ${file}`);

		await withTransaction(async (session) => {
			await Stock.deleteMany({ _id: { $in: deadStockIds } }, { session });
			await History.deleteMany({ _id: { $in: deadHistories.map((r) => r._id) } }, { session });
			await SellEvent.deleteMany({ _id: { $in: deadSellEvents.map((r) => r._id) } }, { session });
			await CorporateAction.deleteMany({ _id: { $in: deadActions.map((r) => r._id) } }, { session });
		});
		console.log("Deleted.");
	}

	await mongoose.disconnect();
}

main().catch(async (err) => {
	console.error(err);
	await mongoose.disconnect();
	process.exit(1);
});
