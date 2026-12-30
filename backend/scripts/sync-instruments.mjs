// Matches every stock to Upstox's current NSE list: fills in NSE tokens,
// replaces instrument keys whose ISIN changed, follows renames, and flags
// likely splits. The server does the same at startup and daily; this shows
// what it would change, then which holdings still wait for their user's answer.
//
//   npm run sync:instruments              dry run
//   npm run sync:instruments -- --apply   writes, after a JSON backup
import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { Stock } from "../src/models/index.mjs";
import { refreshFromUpstox } from "../src/services/instrument-master.service.mjs";
import { listAwaitingAnswer, syncStocks } from "../src/services/instrument-sync.service.mjs";
import { refreshSymbolChanges } from "../src/services/symbol-change.service.mjs";
import { checkPrices } from "../src/services/price-check.service.mjs";

const APPLY = process.argv.includes("--apply");

const describeHint = (hint) => {
	const factor = (hint.ratioTo / hint.ratioFrom).toFixed(2).replace(/\.?0+$/, "");
	return `bought ${hint.lotDate} at ${hint.paid}, adjusted price ${hint.adjusted}: about ${factor}x, a ${hint.ratioFrom}:${hint.ratioTo} split, a ${hint.ratioTo - hint.ratioFrom}:${hint.ratioFrom} bonus, or both?`;
};

async function printAwaitingAnswer() {
	const stocks = await listAwaitingAnswer();
	console.log(`\nWaiting for an answer in the app: ${stocks.length}`);
	for (const { stockName, userId, isinChange, priceHint, unlisted } of stocks) {
		const parts = [];
		if (isinChange) parts.push(`likely split, adds and sales paused (ISIN ${isinChange.fromIsin} -> ${isinChange.toIsin})`);
		if (priceHint) parts.push(describeHint(priceHint));
		if (unlisted) parts.push(`no longer listed, move into ${unlisted.convertedTo ?? "the stock it became, if any"}`);
		// The id's end tells apart two accounts holding one stock without printing an email.
		console.log(`  ${stockName.padEnd(14)} account ..${String(userId).slice(-4)}  ${parts.join("; ")}`);
	}
}

async function main() {
	console.log(`Mode: ${APPLY ? "APPLY (writes)" : "dry run (read only)"}\n`);
	if (!(await refreshFromUpstox())) {
		console.log("Could not download Upstox's instrument list, so nothing was checked.");
		return;
	}
	if (!(await refreshSymbolChanges())) console.log("NSE's symbol change list could not be downloaded; using the bundled copy.");
	await mongoose.connect(process.env.DB_URI);

	const preview = await syncStocks({ apply: false });
	for (const { stock, set, rename } of preview.changes) {
		const parts = [];
		if (set.instrumentKey) parts.push(`key ${stock.instrumentKey ?? "none"} -> ${set.instrumentKey}`);
		if (set.exchangeToken) parts.push(`token ${stock.exchangeToken ?? "none"} -> ${set.exchangeToken}`);
		if (rename) parts.push(`renamed ${stock.stockName} -> ${rename}`);
		if (set.exchange === "BSE") parts.push("listed only on BSE");
		if (set.isinChange) parts.push("flagged: likely split, user asked to confirm");
		if (set.unlisted) {
			parts.push(`no longer listed${set.unlisted.convertedTo ? `, likely converted into ${set.unlisted.convertedTo}` : ""}`);
		}
		console.log(`  ${stock.stockName.padEnd(14)} ${parts.join("; ")}`);
	}
	console.log(`\n${preview.changes.length} to change, ${preview.unmatched.length} not found.`);

	// Against the keys as they are now; after --apply the next server run uses the updated ones.
	const prices = await checkPrices({ apply: false });
	console.log(`\nPrice check: ${prices.checked} held stocks, ${prices.failed} could not be fetched.`);
	for (const { stock, hint } of prices.changes) {
		if (!hint) {
			console.log(`  ${stock.stockName.padEnd(14)} earlier hint no longer applies`);
			continue;
		}
		console.log(`  ${stock.stockName.padEnd(14)} ${describeHint(hint)}`);
	}

	if (APPLY && (preview.changes.length || prices.changes.length)) {
		const dir = path.resolve("backups");
		fs.mkdirSync(dir, { recursive: true });
		const file = path.join(dir, `instrument-sync-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
		const ids = [...preview.changes, ...prices.changes].map((c) => c.stock._id);
		fs.writeFileSync(file, JSON.stringify(await Stock.find({ _id: { $in: ids } }).lean(), null, 2));
		console.log(`Backup written: ${file}`);
		const { changes } = await syncStocks({ apply: true });
		const priced = await checkPrices({ apply: true });
		console.log(`Updated ${changes.length} stock(s); ${priced.changes.length} price hint(s) changed.`);
	}
	await printAwaitingAnswer();
	await mongoose.disconnect();
}

main().catch(async (err) => {
	console.error(err);
	await mongoose.disconnect();
	process.exit(1);
});
