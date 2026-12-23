// Upstox's daily candles are adjusted for splits and bonuses: Adani Power shows
// about ₹130 on days it traded near ₹650 before its 1:5 split. A purchase far
// above the adjusted range of its day was therefore made before a split or bonus
// that the ledger does not know about. Bonuses keep the ISIN, so this is the only
// signal for them, and for splits older than any instrument list we hold.

// Total share multipliers that Indian splits, bonuses and their combinations
// produce, as [old shares, new shares]. 6/5 is a 1:5 bonus, 2/1 a 1:2 split or
// a 1:1 bonus, 10/1 a 1:2 split with a 4:1 bonus.
const KNOWN_RATIOS = [
	[5, 6],
	[4, 5],
	[3, 4],
	[2, 3],
	[1, 2],
	[2, 5],
	[1, 3],
	[1, 4],
	[1, 5],
	[1, 6],
	[1, 8],
	[1, 10],
	[1, 15],
	[1, 20],
	[1, 25],
	[1, 50],
	[1, 100],
];
const TOLERANCE = 0.06;
// Prices typed by hand include brokerage and rounding; well beyond that is needed.
const ABOVE_DAY_HIGH = 1.15;
// A purchase may fall on a holiday or a date with no candle; the last trading day
// before it within a week stands in.
const MAX_GAP_DAYS = 7;

const dayKey = (d) => new Date(d).toISOString().slice(0, 10);

export function snapRatio(factor) {
	for (const [ratioFrom, ratioTo] of KNOWN_RATIOS) {
		if (Math.abs(factor / (ratioTo / ratioFrom) - 1) <= TOLERANCE) return { ratioFrom, ratioTo };
	}
	return null;
}

function candleOnOrBefore(byDay, sortedDays, day) {
	if (byDay.has(day)) return byDay.get(day);
	const limit = new Date(new Date(`${day}T00:00:00Z`).getTime() - MAX_GAP_DAYS * 86400000).toISOString().slice(0, 10);
	for (let i = sortedDays.length - 1; i >= 0; i--) {
		const d = sortedDays[i];
		if (d > day) continue;
		return d >= limit ? byDay.get(d) : null;
	}
	return null;
}

/**
 * The most recent held purchase that does not fit its day's adjusted prices,
 * with the ratio that would explain it. Lots are History rows already adjusted
 * for recorded splits (quantity, avgPrice, quantitySold in today's units).
 * Candles are { date, high, low, price } in ascending date order.
 */
export function findPriceHint(lots, candles) {
	if (!lots.length || !candles.length) return null;
	const byDay = new Map(candles.map((c) => [c.date, c]));
	const sortedDays = candles.map((c) => c.date);
	const firstDay = sortedDays[0];

	const checked = [];
	for (const lot of lots) {
		const day = dayKey(lot.date);
		if (day < firstDay) continue;
		const candle = candleOnOrBefore(byDay, sortedDays, day);
		if (!candle) continue;
		const paid = Number(lot.avgPrice);
		const mismatch = paid > candle.high * ABOVE_DAY_HIGH ? snapRatio(paid / candle.price) : null;
		checked.push({ lot, day, paid, adjusted: candle.price, mismatch });
	}

	const held = checked.filter((c) => c.mismatch && c.lot.quantity - (c.lot.quantitySold || 0) > 0);
	if (!held.length) return null;
	const latest = held[held.length - 1];
	const nextFitting = checked.find((c) => c.day > latest.day && !c.mismatch);

	return {
		...latest.mismatch,
		lotDate: latest.day,
		paid: latest.paid,
		adjusted: latest.adjusted,
		fitsFrom: nextFitting?.day ?? null,
	};
}

export const hintKey = (hint) => `${hint.lotDate}|${hint.ratioFrom}:${hint.ratioTo}`;
