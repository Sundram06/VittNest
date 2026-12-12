// Excel and Sheets run a cell starting with = + - @ (or tab, CR) as a formula,
// so those get a ' prefix. Numbers bypass it, so negative P&L stays numeric.
export function csvCell(value) {
	if (value === null || value === undefined) return "";
	if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
	let s = value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
	if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
	return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const toCsv = (header, rows) =>
	[header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";

// Header names are normalised, so "Trade Date" and "trade_date" both arrive as trade_date.
export function parseCsv(text) {
	const rows = [];
	let row = [];
	let field = "";
	let quoted = false;

	const input = text.replace(/^\uFEFF/, "");
	const endField = () => {
		row.push(field);
		field = "";
	};
	const endRow = () => {
		endField();
		if (row.some((cell) => cell.trim() !== "")) rows.push(row);
		row = [];
	};

	for (let i = 0; i < input.length; i++) {
		const char = input[i];

		if (quoted) {
			if (char !== '"') field += char;
			else if (input[i + 1] === '"') {
				field += '"';
				i++;
			} else quoted = false;
			continue;
		}

		if (char === '"') quoted = true;
		else if (char === ",") endField();
		else if (char === "\n") endRow();
		else if (char !== "\r") field += char;
	}
	if (field !== "" || row.length) endRow();

	if (!rows.length) return { headers: [], rows: [] };

	const headers = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
	return {
		headers,
		rows: rows.slice(1).map((cells) => {
			const record = {};
			headers.forEach((name, i) => {
				record[name] = (cells[i] ?? "").trim();
			});
			return record;
		}),
	};
}
