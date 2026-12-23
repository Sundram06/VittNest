import { randomUUID } from "node:crypto";
import { Stock } from "../models/index.mjs";
import { toCsv } from "../utils/csv.mjs";
import { APP_ID, SCHEMA_VERSION } from "./transfer/parsers/vittnest.parser.mjs";
import { loadLedger, replayFor } from "./ledger.service.mjs";
import { marketCache } from "./market-cache.service.mjs";
import { subscriptionService } from "./subscription.service.mjs";

const round2 = (n) => Number(n.toFixed(2));

async function loadPortfolio(userId) {
	const stocks = await Stock.find({ userId }).sort({ stockName: 1 });
	const out = [];
	for (const stock of stocks) {
		const ledger = await loadLedger(stock._id);
		out.push({ stock, ...ledger, result: replayFor(ledger) });
	}
	return out;
}

const summarise = (result) => ({
	quantity: result.remainingQuantity,
	avgPrice: result.remainingQuantity > 0 ? round2(result.remainingCost / result.remainingQuantity) : 0,
	realisedPnl: round2(result.sells.reduce((sum, s) => sum + s.pnl, 0)),
});

// Full timestamps so a restore replays to the same numbers. Allocations and summaries are for
// people reading the file; import recomputes them. No user or database ids leave the server.
export async function buildBackup(userId) {
	const portfolio = await loadPortfolio(userId);

	return {
		app: APP_ID,
		schemaVersion: SCHEMA_VERSION,
		exportedAt: new Date().toISOString(),
		exportId: randomUUID(),
		stocks: portfolio.map(({ stock, lots, events, actions, result }, i) => {
			const lotRef = new Map(lots.map((lot, j) => [String(lot._id), `L${j + 1}`]));
			const sellState = new Map(result.sells.map((s) => [s.id, s]));
			return {
				ref: `S${i + 1}`,
				stockName: stock.stockName,
				instrumentKey: subscriptionService.resolveKey(stock.stockName, stock.instrumentKey, stock.exchangeToken, stock.exchange),
				lots: lots.map((lot) => ({
					ref: lotRef.get(String(lot._id)),
					date: new Date(lot.date).toISOString(),
					quantity: lot.quantity,
					price: lot.avgPrice,
				})),
				sells: events.map((e, j) => {
					const s = sellState.get(String(e._id));
					return {
						ref: `X${j + 1}`,
						date: new Date(e.date).toISOString(),
						quantity: e.quantity,
						price: e.price,
						pnl: s?.pnl ?? 0,
						allocations: (s?.allocations ?? []).map((a) => ({
							lot: lotRef.get(a.lotId),
							quantity: a.quantity,
							buyPrice: a.buyPrice,
							pnl: a.pnl,
						})),
					};
				}),
				actions: actions.map((a) => ({
					type: a.type,
					exDate: new Date(a.exDate).toISOString(),
					ratioFrom: a.ratioFrom,
					ratioTo: a.ratioTo,
				})),
				summary: summarise(result),
			};
		}),
	};
}

export async function buildHoldingsCsv(userId) {
	const portfolio = await loadPortfolio(userId);
	const header = [
		"Symbol",
		"Quantity",
		"Avg buy price",
		"Invested",
		"Last price",
		"Current value",
		"Unrealised P&L",
		"Realised P&L",
	];
	const rows = portfolio.map(({ stock, result }) => {
		const { quantity, avgPrice, realisedPnl } = summarise(result);
		const key = subscriptionService.resolveKey(stock.stockName, stock.instrumentKey, stock.exchangeToken, stock.exchange);
		const ltp = key ? marketCache.getLTP(key)?.ltp : null;
		const invested = round2(result.remainingCost);
		const value = ltp != null && quantity > 0 ? round2(ltp * quantity) : null;
		return [
			stock.stockName,
			quantity,
			avgPrice,
			invested,
			ltp ?? null,
			value,
			value != null ? round2(value - invested) : null,
			realisedPnl,
		];
	});
	return toCsv(header, rows);
}

export async function buildTransactionsCsv(userId) {
	const portfolio = await loadPortfolio(userId);
	const rows = [];
	for (const { stock, lots, events, result } of portfolio) {
		const pnlBySell = new Map(result.sells.map((s) => [s.id, s.pnl]));
		for (const lot of lots) {
			rows.push({
				date: new Date(lot.date),
				cells: ["BUY", lot.quantity, lot.avgPrice, round2(lot.quantity * lot.avgPrice), null],
				stockName: stock.stockName,
			});
		}
		for (const e of events) {
			rows.push({
				date: new Date(e.date),
				cells: ["SELL", e.quantity, e.price, round2(e.quantity * e.price), pnlBySell.get(String(e._id)) ?? 0],
				stockName: stock.stockName,
			});
		}
	}
	rows.sort((a, b) => a.date - b.date || a.stockName.localeCompare(b.stockName));
	return toCsv(
		["Date", "Symbol", "Type", "Quantity", "Price", "Amount", "Realised P&L"],
		rows.map((r) => [r.date, r.stockName, ...r.cells]),
	);
}
