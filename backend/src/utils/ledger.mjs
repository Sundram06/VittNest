// Preview, commit and recalculation all go through replayLedger, so what a user
// is shown is exactly what gets written.
//
// Allocation must match tests/fixtures/legacy-fifo-sell.mjs: oldest trading day
// first; same-day lots pooled pro-rata, the last one absorbing rounding; a sell
// draws only on lots dated on or before it. Changing this changes users'
// realised P&L, so it is a product decision, not a refactor.

const dayKey = (date) => {
	const d = date instanceof Date ? date : new Date(date);
	return Number.isNaN(d.getTime()) ? "__no_date__" : d.toISOString().split("T")[0];
};

const toTime = (date) => {
	const t = (date instanceof Date ? date : new Date(date)).getTime();
	return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
};

const round2 = (n) => parseFloat(n.toFixed(2));

// `lots` must already be in ledger order (date, then insertion): it decides
// same-day allocation. `sells` may come in any order; same-date ties keep it.
//
// `actions` are splits and bonuses ({ exDate, ratioFrom, ratioTo }). Each is
// applied at its ex-date, between the sells before it and the sells on or
// after it: lots bought before that day are scaled to post-action units. So a
// sale made before a split replays exactly as if the split did not exist, and
// later sales draw on post-split lots. Results come back in current units, and
// each lot reports the factor applied to it.
export function replayLedger({ lots, sells, actions = [] }) {
	const state = lots.map((lot) => ({
		id: String(lot.id),
		date: lot.date,
		day: dayKey(lot.date),
		time: toTime(lot.date),
		quantity: Number(lot.quantity),
		avgPrice: Number(lot.avgPrice),
		quantitySold: 0,
		sellingPrice: 0,
		dateSold: null,
		pnl: 0,
		factor: 1,
	}));

	const pendingActions = actions
		.map((a) => ({ day: dayKey(a.exDate), ratio: Number(a.ratioTo) / Number(a.ratioFrom) }))
		.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
	let nextAction = 0;
	const applyActionsThrough = (day) => {
		while (nextAction < pendingActions.length && pendingActions[nextAction].day <= day) {
			const { day: exDay, ratio } = pendingActions[nextAction];
			for (const lot of state) {
				if (lot.day >= exDay) continue;
				lot.quantity *= ratio;
				lot.quantitySold *= ratio;
				lot.avgPrice /= ratio;
				lot.sellingPrice /= ratio;
				lot.factor *= ratio;
			}
			nextAction += 1;
		}
	};

	const orderedSells = sells
		.map((sell, seq) => ({ ...sell, seq, time: toTime(sell.date) }))
		.sort((a, b) => a.time - b.time || a.seq - b.seq);

	const sellResults = [];
	let shortfall = null;

	for (const sell of orderedSells) {
		applyActionsThrough(dayKey(sell.date));
		const quantityToSell = Number(sell.quantity);
		const sellingPrice = Number(sell.price);
		let remainingToSell = quantityToSell;
		const allocations = [];

		const eligible = state.filter(
			(lot) => lot.time <= sell.time && lot.quantity - lot.quantitySold > 0,
		);
		const groups = [];
		for (const lot of eligible) {
			const last = groups[groups.length - 1];
			if (last && last[0].day === lot.day) last.push(lot);
			else groups.push([lot]);
		}

		for (const group of groups) {
			if (remainingToSell <= 0) break;

			const totalGroupAvailable = group.reduce(
				(sum, lot) => sum + lot.quantity - lot.quantitySold,
				0,
			);
			const toSellFromGroup = Math.min(remainingToSell, totalGroupAvailable);
			let allocated = 0;

			for (let i = 0; i < group.length; i++) {
				const lot = group[i];
				const available = lot.quantity - lot.quantitySold;

				const sellQty =
					i === group.length - 1
						? toSellFromGroup - allocated
						: Math.round(toSellFromGroup * (available / totalGroupAvailable));

				if (sellQty <= 0) continue;

				const pnl = round2(sellQty * (sellingPrice - lot.avgPrice));
				const newQtySold = lot.quantitySold + sellQty;
				lot.sellingPrice =
					(lot.sellingPrice * lot.quantitySold + sellingPrice * sellQty) / newQtySold;
				lot.quantitySold = newQtySold;
				lot.dateSold = sell.date;
				lot.pnl = round2(lot.pnl + pnl);

				allocations.push({ lotId: lot.id, quantity: sellQty, buyPrice: lot.avgPrice, pnl });
				allocated += sellQty;
			}

			remainingToSell -= toSellFromGroup;
		}

		sellResults.push({
			id: sell.id == null ? null : String(sell.id),
			allocations,
			pnl: round2(allocations.reduce((sum, a) => sum + a.pnl, 0)),
		});

		if (remainingToSell > 0) {
			shortfall = {
				sellId: sell.id == null ? null : String(sell.id),
				date: sell.date,
				requested: quantityToSell,
				filled: quantityToSell - remainingToSell,
			};
			break;
		}
	}

	applyActionsThrough("\uffff");

	let remainingQuantity = 0;
	let remainingCost = 0;
	for (const lot of state) {
		const unsold = lot.quantity - lot.quantitySold;
		if (unsold > 0) {
			remainingQuantity += unsold;
			remainingCost += unsold * lot.avgPrice;
		}
	}

	return {
		lots: state.map(({ id, quantitySold, sellingPrice, dateSold, pnl, factor }) => ({
			id,
			quantitySold,
			sellingPrice,
			dateSold,
			pnl,
			factor,
		})),
		sells: sellResults,
		remainingQuantity,
		remainingCost,
		shortfall,
	};
}

// Groups History sell caches by {dateSold, sellingPrice}. Lossy: a lot hit by
// several sells keeps only the last date and a blended price.
export function deriveLegacySellEvents(rows) {
	const byKey = new Map();
	for (const row of rows) {
		if (!(row.quantitySold > 0) || !row.dateSold) continue;
		const dateSold = row.dateSold instanceof Date ? row.dateSold : new Date(row.dateSold);
		const key = `${dateSold.toISOString()}_${row.sellingPrice}`;
		const existing = byKey.get(key);
		if (existing) existing.quantity += row.quantitySold;
		else byKey.set(key, { date: dateSold, price: row.sellingPrice, quantity: row.quantitySold });
	}
	return Array.from(byKey.values()).sort((a, b) => a.date - b.date);
}
