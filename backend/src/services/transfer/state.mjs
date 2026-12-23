import { createHash } from "node:crypto";
import { CorporateAction, History, SellEvent, Stock } from "../../models/index.mjs";

// What an import records about a stock, so undo can restore it and tell whether that is still safe.
export async function snapshot(stockId, session) {
	return {
		stock: await Stock.findById(stockId).session(session).lean(),
		lots: await History.find({ stockId }).session(session).lean(),
		events: await SellEvent.find({ stockId }).session(session).lean(),
		actions: await CorporateAction.find({ stockId }).session(session).lean(),
	};
}

// Taken right after an import. Any later buy, sale or delete changes it, so undo refuses.
export async function fingerprint(userId, entry, session) {
	if (entry.action === "deleted") {
		return (await Stock.exists({ userId, stockName: entry.stockName }).session(session)) ? "present" : "absent";
	}
	const stock = await Stock.findById(entry.stockId).session(session).lean();
	if (!stock) return "absent";

	const lots = await History.find({ stockId: entry.stockId }).sort({ _id: 1 }).session(session).lean();
	const events = await SellEvent.find({ stockId: entry.stockId }).sort({ _id: 1 }).session(session).lean();
	const actions = await CorporateAction.find({ stockId: entry.stockId }).sort({ _id: 1 }).session(session).lean();
	const parts = [
		stock.quantity,
		stock.avgPrice,
		...lots.map((l) => [l._id, new Date(l.date).getTime(), l.quantity, l.avgPrice].join(":")),
		"|",
		...events.map((e) => [e._id, new Date(e.date).getTime(), e.quantity, e.price].join(":")),
	];
	// Appended only when present, so imports made before splits existed still undo.
	if (actions.length) {
		parts.push("|", ...actions.map((a) => [a._id, new Date(a.exDate).getTime(), a.ratioFrom, a.ratioTo].join(":")));
	}
	return createHash("sha1").update(parts.join(",")).digest("hex");
}
