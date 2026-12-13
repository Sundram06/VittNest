import mongoose from "mongoose";
import { AppError } from "../../errors/app-error.mjs";
import { ImportBatch, Stock } from "../../models/index.mjs";
import { FRACTIONAL_LOT_MESSAGE, fractionalLots, loadLedger, replayFor } from "../ledger.service.mjs";
import { subscriptionService } from "../subscription.service.mjs";
import { instrumentMaster } from "../instrument-master.service.mjs";
import { FileFormatError, hashContent, normalizeSymbol } from "./file-format.mjs";
import { parsePortfolioFile } from "./parsers/index.mjs";
import { dedupe, tradeKey } from "./matching.mjs";

const { ObjectId } = mongoose.Types;
const round2 = (n) => Number(n.toFixed(2));

const toLot = (t, importBatchId) => ({
	_id: new ObjectId(),
	date: t.date,
	quantity: t.quantity,
	avgPrice: t.price,
	source: t.source,
	...(t.externalTradeId && { externalTradeId: t.externalTradeId }),
	...(t.isin && { isin: t.isin }),
	...(importBatchId && { importBatchId }),
});

const toEvent = (t, importBatchId) => ({
	_id: new ObjectId(),
	date: t.date,
	quantity: t.quantity,
	price: t.price,
	source: t.source,
	pendingInsert: true,
	...(t.externalTradeId && { externalTradeId: t.externalTradeId }),
	...(importBatchId && { importBatchId }),
});

const toAction = (a) => ({
	_id: new ObjectId(),
	type: a.type,
	exDate: a.exDate,
	ratioFrom: a.ratioFrom,
	ratioTo: a.ratioTo,
	pendingInsert: true,
});

const dayOf = (date) => new Date(date).toISOString().slice(0, 10);

// Ledger order is date, then _id. New ObjectIds sort after stored ones, as they will once inserted.
const sortLots = (lots) =>
	[...lots].sort((a, b) => new Date(a.date) - new Date(b.date) || String(a._id).localeCompare(String(b._id)));

const summarise = (lots, events, result) => ({
	quantity: result.remainingQuantity,
	avgPrice: result.remainingQuantity > 0 ? round2(result.remainingCost / result.remainingQuantity) : 0,
	realisedPnl: round2(result.sells.reduce((sum, s) => sum + s.pnl, 0)),
	lots: lots.length,
	sells: events.length,
});

// Shares from an IPO allotment, bonus, split or transfer never appear in a tradebook,
// so a sale of them looks like selling shares that were never bought.
const shortfallReason = ({ date, requested, filled }) => {
	const day = new Date(date).toISOString().slice(0, 10);
	const lead =
		filled === 0
			? `There is no buy before the sale of ${requested} on ${day}.`
			: `The sale of ${requested} on ${day} needs ${requested - filled} more shares than were bought before it.`;
	return `${lead} Shares from an IPO allotment, bonus, split or transfer are not in a broker tradebook: add that report too, or add the buy by hand.`;
};

const simulate = (lots, events, actions = []) => {
	const result = replayFor({ lots, events, actions });
	if (!result.shortfall && fractionalLots(lots, result).length) {
		return { ok: false, reason: FRACTIONAL_LOT_MESSAGE, lots, events, actions };
	}
	if (!result.shortfall) return { ok: true, after: summarise(lots, events, result), lots, events, actions, result };
	const { date, requested, filled } = result.shortfall;
	return {
		ok: false,
		reason: shortfallReason(result.shortfall),
		missing: { before: new Date(date).toISOString().slice(0, 10), quantity: requested - filled },
		lots,
		events,
		actions,
	};
};

// The broker file is the source of truth: its price and fill time replace the hand-typed
// values, and its trade id is kept so a re-import matches the row exactly.
const applyMatch = ({ stored, fills, price }, priceField) => {
	const earliest = fills.reduce((a, b) => (a.date <= b.date ? a : b));
	return {
		...stored.toObject?.() ?? stored,
		_id: stored._id,
		date: earliest.date,
		[priceField]: price,
		externalTradeId: earliest.externalTradeId,
	};
};

const describeMatch = ({ stored, fills, price }, priceField) => ({
	stockName: fills[0].stockName,
	side: fills[0].side,
	quantity: fills.reduce((sum, f) => sum + f.quantity, 0),
	fills: fills.length,
	from: { date: stored.date, price: stored[priceField] },
	to: { date: fills.reduce((a, b) => (a.date <= b.date ? a : b)).date, price },
});

export function planStock({
	stockName,
	trades,
	stored,
	importBatchId,
	matching = "exact",
	fileActions = [],
	carriesActions = false,
}) {
	const fileBuys = trades.filter((t) => t.side === "BUY");
	const fileSells = trades.filter((t) => t.side === "SELL");
	const withKey = trades.find((t) => t.instrumentKey);
	const instrumentKey =
		subscriptionService.resolveKey(
			stockName,
			stored?.stock.instrumentKey || withKey?.instrumentKey,
			stored?.stock.exchangeToken,
			stored?.stock.exchange,
		) || undefined;

	const replace = simulate(
		sortLots(fileBuys.map((t) => toLot(t, importBatchId))),
		fileSells.map((t) => toEvent(t, importBatchId)),
		carriesActions ? fileActions.map(toAction) : stored?.actions,
	);

	if (!stored) {
		return {
			stockName,
			instrumentKey,
			exists: false,
			status: replace.ok ? "new" : "invalid",
			file: { lots: fileBuys.length, sells: fileSells.length },
			duplicates: { lots: 0, sells: 0 },
			adds: { lots: fileBuys.length, sells: fileSells.length, ...(carriesActions && { actions: fileActions.length }) },
			before: null,
			options: { keep: { ok: true, after: null }, merge: replace, replace },
			defaultChoice: replace.ok ? "merge" : "keep",
		};
	}

	const beforeResult = replayFor(stored);
	const before = beforeResult.shortfall ? null : summarise(stored.lots, stored.events, beforeResult);

	const buys = dedupe(fileBuys, stored.lots, (row) => tradeKey(row.date, row.quantity, row.avgPrice), {
		matching,
		storedPrice: (row) => row.avgPrice,
	});
	const sells = dedupe(fileSells, stored.events, (e) => tradeKey(e.date, e.quantity, e.price), {
		matching,
		storedPrice: (e) => e.price,
	});

	const corrections = [
		...buys.matched.map((m) => describeMatch(m, "avgPrice")),
		...sells.matched.map((m) => describeMatch(m, "price")),
	];
	// A split and a bonus can share an ex-date, so actions are told apart by day and type.
	const slot = (a) => `${dayOf(a.exDate)}|${a.type}`;
	const storedBySlot = new Map(stored.actions.map((a) => [slot(a), a]));
	const freshActions = fileActions.filter((a) => !storedBySlot.has(slot(a)));
	const clashingAction = fileActions.find((a) => {
		const same = storedBySlot.get(slot(a));
		return same && (same.ratioFrom !== a.ratioFrom || same.ratioTo !== a.ratioTo);
	});

	const nothingNew =
		buys.fresh.length === 0 && sells.fresh.length === 0 && corrections.length === 0 && freshActions.length === 0;

	const correctedLots = new Map(buys.matched.map((m) => [String(m.stored._id), applyMatch(m, "avgPrice")]));
	const correctedSells = new Map(sells.matched.map((m) => [String(m.stored._id), applyMatch(m, "price")]));
	const mergedLots = stored.lots.map((row) => correctedLots.get(String(row._id)) ?? row);
	const mergedSells = stored.events.map((e) => correctedSells.get(String(e._id)) ?? e);

	const merge = simulate(
		sortLots([...mergedLots, ...buys.fresh.map((t) => toLot(t, importBatchId))]),
		[...mergedSells, ...sells.fresh.map((t) => toEvent(t, importBatchId))],
		[...stored.actions, ...freshActions.map(toAction)],
	);
	if (!before) {
		merge.ok = false;
		merge.reason = "Your saved history for this stock has a sale dated before the shares were bought.";
	} else if (clashingAction) {
		merge.ok = false;
		merge.reason = `The file has a different split or bonus on ${dayOf(clashingAction.exDate)} than the one you saved.`;
	}

	let status = "merge";
	if (nothingNew) status = "unchanged";
	else if (!merge.ok) status = "conflict";

	return {
		stockName,
		instrumentKey,
		exists: true,
		stock: stored.stock,
		status,
		file: { lots: fileBuys.length, sells: fileSells.length },
		duplicates: { lots: buys.duplicates, sells: sells.duplicates },
		adds: { lots: buys.fresh.length, sells: sells.fresh.length, ...(carriesActions && { actions: freshActions.length }) },
		corrections,
		updates: [...correctedLots.values()].map((l) => ({ kind: "lot", doc: l })).concat(
			[...correctedSells.values()].map((e) => ({ kind: "sell", doc: e })),
		),
		before,
		options: { keep: { ok: true, after: before }, merge, replace },
		defaultChoice: nothingNew ? "keep" : merge.ok ? "merge" : null,
	};
}

function parseOrThrow({ fileName, content }, labelled) {
	try {
		return parsePortfolioFile(content);
	} catch (err) {
		if (err instanceof FileFormatError) {
			throw new AppError(labelled ? `${fileName || "One of the files"}: ${err.message}` : err.message, 400);
		}
		throw err;
	}
}

const addSkipped = (total, skipped) => {
	if (!skipped) return total;
	const sum = { ...(total ?? {}) };
	for (const [reason, count] of Object.entries(skipped)) sum[reason] = (sum[reason] ?? 0) + count;
	return sum;
};

/**
 * Parses every file and returns one combined trade list, so reports that
 * belong together (an equity tradebook and an IPO allotment report) can be
 * imported at once, in any order. The same file added twice is read once,
 * and a broker trade in two overlapping reports is kept once.
 */
export function parseFiles(files) {
	const seenFiles = new Set();
	const parsed = [];
	for (const file of files) {
		const hash = hashContent(file.content);
		if (seenFiles.has(hash)) continue;
		seenFiles.add(hash);
		parsed.push({ hash, ...parseOrThrow(file, files.length > 1) });
	}

	if (new Set(parsed.map((p) => p.source)).size > 1) {
		throw new AppError("Import broker tradebooks and VittNest backups separately.", 400);
	}
	if (parsed.length > 1 && parsed[0].source === "VITTNEST") {
		throw new AppError("Import one VittNest backup at a time.", 400);
	}

	const seenTrades = new Set();
	const trades = [];
	let skipped = null;
	for (const p of parsed) {
		skipped = addSkipped(skipped, p.skipped);
		for (const t of p.trades) {
			if (t.externalTradeId) {
				const key = `${t.stockName}|${t.side}|${t.externalTradeId}`;
				if (seenTrades.has(key)) continue;
				seenTrades.add(key);
			}
			trades.push(t);
		}
	}

	return {
		source: parsed[0].source,
		exportedAt: parsed[0].exportedAt,
		matching: parsed[0].matching,
		skipped,
		trades,
		actions: parsed.flatMap((p) => p.actions ?? []),
		carriesActions: parsed[0].carriesActions ?? false,
		// One file keeps its own hash, so a re-import of it is still recognised.
		fileHash: parsed.length === 1 ? parsed[0].hash : hashContent(parsed.map((p) => p.hash).sort().join("|")),
	};
}

export const describeFiles = (files) => files.map((f) => f.fileName).filter(Boolean).join(", ");

export async function planImport(userId, files, { session = null, importBatchId } = {}) {
	const parsed = parseFiles(files);

	const userStocks = await Stock.find({ userId }).session(session);
	const storedByName = new Map();
	for (const s of userStocks) {
		for (const name of [...(s.aliases ?? []), s.stockName]) storedByName.set(normalizeSymbol(name), s);
	}

	// A file can name a renamed stock by its old and new symbol (ZOMATO and ETERNAL);
	// both are one stock. Known names come first, then the symbol the instrument
	// list has today for the trade's name or ISIN.
	const groups = new Map();
	const groupOf = ({ stockName, isin }) => {
		const memo = `${stockName}|${isin ?? ""}`;
		if (groups.has(memo)) return groups.get(memo);
		let group = stockName;
		const stored = storedByName.get(stockName);
		if (stored) group = normalizeSymbol(stored.stockName);
		else {
			// A symbol listed today is taken as written; the ISIN only resolves one that is not.
			const listed = instrumentMaster.keyForSymbol(stockName)
				? stockName
				: instrumentMaster.currentSymbolFor({ key: isin ? `NSE_EQ|${isin}` : undefined, symbol: stockName });
			const canonical = listed ? normalizeSymbol(listed) : stockName;
			const storedCanonical = storedByName.get(canonical);
			group = storedCanonical ? normalizeSymbol(storedCanonical.stockName) : canonical;
		}
		groups.set(memo, group);
		return group;
	};
	const byName = new Map();
	for (const t of parsed.trades) {
		const group = groupOf(t);
		if (!byName.has(group)) byName.set(group, []);
		byName.get(group).push(t);
	}

	const stocks = [];
	for (const [stockName, trades] of byName) {
		const stock = storedByName.get(stockName);
		const stored = stock ? { stock, ...(await loadLedger(stock._id, session)) } : null;
		const otherNames = [...new Set(trades.map((t) => t.stockName))].filter((n) => n !== stockName);
		stocks.push({
			...(!stock && otherNames.length && { aliases: otherNames }),
			...planStock({
				stockName: stock?.stockName ?? stockName,
				trades,
				stored,
				importBatchId,
				matching: parsed.matching,
				fileActions: parsed.actions.filter((a) => groupOf(a) === stockName),
				carriesActions: parsed.carriesActions,
			}),
		});
	}

	const untouched = userStocks
		.filter((s) => !byName.has(normalizeSymbol(s.stockName)))
		.map((s) => ({ stockName: s.stockName, quantity: s.quantity ?? 0, stock: s }));

	return {
		source: parsed.source,
		exportedAt: parsed.exportedAt,
		matching: parsed.matching,
		skipped: parsed.skipped,
		fileHash: parsed.fileHash,
		carriesActions: parsed.carriesActions,
		stocks,
		untouched,
	};
}

// The plan holds Mongoose documents the commit needs; they must not reach the client.
const publicOption = (opt) =>
	opt.ok ? { ok: true, after: opt.after } : { ok: false, reason: opt.reason, missing: opt.missing ?? null };

export async function previewImport(userId, { files }) {
	const plan = await planImport(userId, files);
	const previous = await ImportBatch.findOne({ userId, fileHash: plan.fileHash, status: "COMMITTED" })
		.select("createdAt fileName")
		.lean();

	return {
		fileName: describeFiles(files),
		source: plan.source,
		exportedAt: plan.exportedAt,
		alreadyImported: previous ? { batchId: previous._id, createdAt: previous.createdAt } : null,
		stocks: plan.stocks.map((s) => ({
			stockName: s.stockName,
			exists: s.exists,
			status: s.status,
			file: s.file,
			duplicates: s.duplicates,
			adds: s.adds,
			corrections: s.corrections ?? [],
			before: s.before,
			options: {
				keep: publicOption(s.options.keep),
				merge: publicOption(s.options.merge),
				replace: publicOption(s.options.replace),
			},
			defaultChoice: s.defaultChoice,
		})),
		skipped: plan.skipped,
		untouched: plan.untouched.map(({ stockName, quantity }) => ({ stockName, quantity })),
	};
}
