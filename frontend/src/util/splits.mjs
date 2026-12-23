// The server keeps each buy as it was entered. A lot that a split or bonus applies to
// carries splitFactor, and its sold-quantity caches are already in post-split units,
// so every screen works on the adjusted lot and only shows `entered` as a reference.
export function adjustLotForSplits(row) {
	const factor = row?.splitFactor;
	if (!factor || factor === 1) return row;
	return {
		...row,
		quantity: row.quantity * factor,
		avgPrice: row.avgPrice / factor,
		entered: { quantity: row.quantity, avgPrice: row.avgPrice },
	};
}

const shortDate = (d) =>
	new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// A 1:5 split is stored as 1 → 5; a 1:1 bonus (one free share per share) as 1 → 2.
export function actionRatioLabel({ type, ratioFrom, ratioTo }) {
	return type === "BONUS" ? `${ratioTo - ratioFrom}:${ratioFrom} bonus` : `${ratioFrom}:${ratioTo} split`;
}

export const describeAction = (action) => `${actionRatioLabel(action)} on ${shortDate(action.exDate)}`;

export function toStoredRatio(type, first, second) {
	return type === "BONUS" ? { ratioFrom: second, ratioTo: first + second } : { ratioFrom: first, ratioTo: second };
}

// Set by the server when the stock's ISIN moved to a newer one of the same issuer.
export const needsSplitCheck = (stock) => Boolean(stock?.isinChange);

// Set by the daily price check: a purchase sits far above the split-adjusted price of its day.
export const hasPriceHint = (stock) => Boolean(stock?.priceHint);

export function describeHint({ ratioFrom, ratioTo }) {
	const bonus = `${ratioTo - ratioFrom}:${ratioFrom} bonus`;
	return `a ${ratioFrom}:${ratioTo} split, a ${bonus}, or a mix of both`;
}

export const hintFactor = ({ ratioFrom, ratioTo }) => {
	const f = ratioTo / ratioFrom;
	return Number.isInteger(f) ? String(f) : f.toFixed(2).replace(/0$/, "");
};

export const fmtShortDate = (day) => shortDate(`${String(day).slice(0, 10)}T00:00:00.000Z`);
