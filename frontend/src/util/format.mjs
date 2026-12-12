const EMPTY = "–";

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);

// `absolute` drops the minus sign, for places that show direction separately.
export function rupee(value, { decimals = 2, absolute = false } = {}) {
	if (!isNumber(value)) return EMPTY;
	const n = absolute ? Math.abs(value) : value;
	return `₹${n.toLocaleString("en-IN", { maximumFractionDigits: decimals })}`;
}

// Uses a real minus sign (U+2212), not a hyphen.
export function signedRupee(value, { decimals = 2 } = {}) {
	if (!isNumber(value)) return EMPTY;
	const sign = value > 0 ? "+" : value < 0 ? "−" : "";
	return `${sign}${rupee(value, { decimals, absolute: true })}`;
}

export function percent(value, { decimals = 2 } = {}) {
	if (!isNumber(value)) return null;
	return `${value >= 0 ? "+" : ""}${value.toFixed(decimals)}%`;
}

export function toneColor(value, theme) {
	if (!isNumber(value) || value === 0) return theme.palette.text.secondary;
	return value > 0 ? theme.palette.success.main : theme.palette.error.main;
}
