import mongoose from "mongoose";
import { CorporateAction, History, SellEvent, Stock } from "../models/index.mjs";
import { FRACTIONAL_LOT_MESSAGE, fractionalLots, loadLedger, persistReplay, replayFor, withTransaction } from "./ledger.service.mjs";
import { instrumentMaster } from "./instrument-master.service.mjs";
import { subscriptionService } from "./subscription.service.mjs";
import { portfolioEvents } from "./portfolio-events.mjs";

// Moves a holding into the stock it turned into: partly-paid shares that became
// fully paid (AIRTELPP into BHARTIARTL), or a merger where 10 old shares became
// 3 new ones. The buys keep their dates, so holding periods carry over; their
// quantity and price are restated in the new stock's shares, with any money paid
// after buying (call money) added to the cost. The old stock is then removed and
// its name kept as an alias of the new one.

class Refused extends Error {
	constructor(message, statusCode = 400) {
		super(message);
		this.statusCode = statusCode;
	}
}

const round2 = (n) => Math.round(n * 100) / 100;
const dayKey = (d) => new Date(d).toISOString().slice(0, 10);
const isWhole = (n) => Math.abs(n - Math.round(n)) < 1e-9;

// Product of the target's splits and bonuses whose ex-date falls after the buy
// and on or before the conversion. The replay applies every action dated after a
// buy, so a moved buy is stored in the target's units of its own date, divided
// by these, and the replay scales it back to today's units.
function factorBetween(actions, fromDay, toDay) {
	let f = 1;
	for (const a of actions) {
		const ex = dayKey(a.exDate);
		if (ex > fromDay && ex <= toDay) f *= a.ratioTo / a.ratioFrom;
	}
	return f;
}

async function planConversion(userId, stockId, { intoSymbol, ratioFrom, ratioTo, extraPerShare = 0, date }, session) {
	if (!mongoose.isValidObjectId(stockId)) throw new Refused("Stock not found", 404);
	const source = await Stock.findOne({ _id: stockId, userId }).session(session);
	if (!source) throw new Refused("Stock not found", 404);

	const symbol = intoSymbol.trim().toUpperCase();
	if (symbol === source.stockName) throw new Refused("Choose a different stock to move these shares into.");
	if (await SellEvent.exists({ stockId: source._id }).session(session)) {
		throw new Refused(
			`${source.stockName} has sales recorded. Moving only works for a holding without sales; move the remaining shares by hand.`,
		);
	}

	const listed = instrumentMaster.locate({ symbol });
	let target = await Stock.findOne({
		userId,
		$or: [{ stockName: { $in: [symbol, listed?.trading_symbol].filter(Boolean) } }, { aliases: symbol }],
	}).session(session);
	if (!target && !listed) throw new Refused(`${symbol} is not listed on NSE or BSE, so its price could never update.`);

	const convDay = dayKey(date);
	const lots = await History.find({ stockId: source._id }).sort({ date: 1, _id: 1 }).session(session);
	if (!lots.length) throw new Refused(`${source.stockName} has no buys to move.`);
	const lastBuy = dayKey(lots[lots.length - 1].date);
	if (convDay < lastBuy) throw new Refused(`The conversion date must be on or after the last buy (${lastBuy}).`);

	const targetLedger = target ? await loadLedger(target._id, session) : { lots: [], events: [], actions: [] };
	const moves = [];
	for (const lot of lots) {
		const f = lot.splitFactor || 1;
		const oldQty = lot.quantity * f;
		const oldPrice = lot.avgPrice / f;
		const newQty = (oldQty * ratioTo) / ratioFrom;
		if (!isWhole(newQty)) {
			throw new Refused(
				`${oldQty} shares at ${ratioFrom}:${ratioTo} make ${newQty.toFixed(2)} new shares. Companies pay cash for the fraction; record the whole shares by hand.`,
			);
		}
		const newPrice = ((oldPrice + extraPerShare) * ratioFrom) / ratioTo;
		const between = factorBetween(targetLedger.actions, dayKey(lot.date), convDay);
		const storedQty = Math.round(newQty) / between;
		if (!isWhole(storedQty)) throw new Refused(FRACTIONAL_LOT_MESSAGE);
		moves.push({
			lot,
			from: { quantity: oldQty, price: round2(oldPrice) },
			to: { quantity: Math.round(newQty), price: round2(newPrice) },
			stored: { quantity: Math.round(storedQty), avgPrice: newPrice * between },
		});
	}

	const simulatedLots = [
		...targetLedger.lots,
		...moves.map((m) => ({ _id: m.lot._id, date: m.lot.date, quantity: m.stored.quantity, avgPrice: m.stored.avgPrice })),
	].sort((a, b) => new Date(a.date) - new Date(b.date) || String(a._id).localeCompare(String(b._id)));
	const result = replayFor({ lots: simulatedLots, events: targetLedger.events, actions: targetLedger.actions });
	if (result.shortfall) throw new Refused(`${symbol}'s history does not add up after the move. Check its sales first.`, 409);
	if (fractionalLots(simulatedLots, result).length) throw new Refused(FRACTIONAL_LOT_MESSAGE);

	const summarise = (qty, cost) => ({ quantity: qty, avgPrice: qty > 0 ? round2(cost / qty) : 0 });
	return {
		source,
		target,
		listed,
		moves,
		targetLedger,
		preview: {
			from: { stockName: source.stockName, quantity: moves.reduce((n, m) => n + m.from.quantity, 0) },
			into: {
				stockName: target?.stockName ?? listed.trading_symbol,
				exists: Boolean(target),
				exchange: target?.exchange ?? (listed?.exchange === "BSE" ? "BSE" : "NSE"),
				before: target ? summarise(target.quantity ?? 0, (target.quantity ?? 0) * (target.avgPrice ?? 0)) : null,
				after: summarise(result.remainingQuantity, result.remainingCost),
			},
			moves: moves.map((m) => ({ date: dayKey(m.lot.date), from: m.from, to: m.to })),
			cost: round2(moves.reduce((n, m) => n + m.to.quantity * m.to.price, 0)),
		},
	};
}

export async function previewConversion(userId, stockId, input) {
	try {
		const { preview } = await planConversion(userId, stockId, input, null);
		return { preview };
	} catch (err) {
		if (err instanceof Refused) return { error: err.message, statusCode: err.statusCode };
		throw err;
	}
}

export async function convertStock(userId, stockId, input) {
	try {
		const done = await withTransaction(async (session) => {
			const plan = await planConversion(userId, stockId, input, session);
			const { source, moves } = plan;
			let target = plan.target;
			if (!target) {
				const listedSymbol = plan.listed.trading_symbol;
				target = new Stock({
					userId,
					stockName: listedSymbol,
					...instrumentMaster.identityFor({ key: plan.listed.instrument_key, symbol: listedSymbol }),
					quantity: 0,
					avgPrice: 0,
				});
				await target.save({ session });
			}

			for (const m of moves) {
				await History.updateOne(
					{ _id: m.lot._id },
					{
						$set: {
							stockId: target._id,
							quantity: m.stored.quantity,
							avgPrice: m.stored.avgPrice,
							convertedFrom: {
								stockName: source.stockName,
								quantity: m.from.quantity,
								avgPrice: m.from.price,
								extraPerShare: input.extraPerShare || 0,
								date: new Date(`${dayKey(input.date)}T00:00:00.000Z`),
							},
						},
						$unset: { splitFactor: "", isin: "" },
					},
					{ session },
				);
			}

			await CorporateAction.deleteMany({ stockId: source._id }, { session });
			await Stock.deleteOne({ _id: source._id }, { session });
			const aliases = [source.stockName, ...(source.aliases ?? [])].filter((n) => n !== target.stockName);
			if (aliases.length) target.aliases = [...new Set([...(target.aliases ?? []), ...aliases])];

			const ledger = await loadLedger(target._id, session);
			await persistReplay({ stock: target, userId, lots: ledger.lots, events: ledger.events, result: replayFor(ledger), session });
			return { target, preview: plan.preview };
		});
		subscriptionService.addSymbol(done.target.stockName, done.target.instrumentKey, done.target.exchangeToken, done.target.exchange);
		portfolioEvents.holdingsChanged(userId);
		return { stock: done.target, preview: done.preview };
	} catch (err) {
		if (err instanceof Refused) return { error: err.message, statusCode: err.statusCode };
		throw err;
	}
}
