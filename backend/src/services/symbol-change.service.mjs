import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fetch from "node-fetch";
import { parseCsv } from "../utils/csv.mjs";
import { logError, logInfo } from "../utils/logger.mjs";

// NSE's own record of symbol changes (ZOMATO became ETERNAL, TATAMOTORS became
// TMPV). A stock saved without a key or token can only be found by symbol, and
// after a rename that symbol is no longer listed. NSE refuses requests that do
// not look like a browser, and may refuse cloud servers outright, so a copy is
// bundled and the download only ever replaces it with something newer.

const URL = "https://nsearchives.nseindia.com/content/equities/symbolchange.csv";
const BUNDLED_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../assets/symbolchange.csv");
const TIMEOUT_MS = 20_000;
const MAX_HOPS = 10;

let renamedTo = new Map();
let source = "none";

const toDate = (text) => {
	const d = new Date(`${text} UTC`);
	return Number.isNaN(d.getTime()) ? null : d;
};

export function parseSymbolChanges(text) {
	const { headers, rows } = parseCsv(text);
	if (!headers.includes("old_symbol") || !headers.includes("new_symbol")) {
		throw new Error("symbol change file has no OLD SYMBOL / NEW SYMBOL columns");
	}

	const map = new Map();
	for (const row of rows) {
		const from = row.old_symbol.toUpperCase();
		const to = row.new_symbol.toUpperCase();
		if (!from || !to || from === to) continue;
		const date = toDate(row.effective_date ?? "");
		// A symbol can be reused after it is renamed away; the latest change wins.
		const existing = map.get(from);
		if (!existing || (date && (!existing.date || date > existing.date))) map.set(from, { to, date });
	}
	return map;
}

export function useSymbolChanges(map, from) {
	renamedTo = map;
	source = from;
}

export function loadBundledSymbolChanges() {
	try {
		useSymbolChanges(parseSymbolChanges(fs.readFileSync(BUNDLED_PATH, "utf8")), "bundled");
	} catch (err) {
		logError("Bundled symbol change list could not be read", { error: err.message });
	}
}

export async function refreshSymbolChanges() {
	try {
		const res = await fetch(URL, {
			headers: { "User-Agent": "Mozilla/5.0", Accept: "text/csv,*/*" },
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const map = parseSymbolChanges(await res.text());
		if (map.size < renamedTo.size) throw new Error(`only ${map.size} changes, fewer than the ${renamedTo.size} held`);
		useSymbolChanges(map, "nse");
		logInfo("Symbol change list refreshed from NSE", { changes: map.size });
		return true;
	} catch (err) {
		logError("Symbol change list refresh failed; using the current list", { error: err.message, source });
		return false;
	}
}

/**
 * Follows renames from `symbol` until `isListed` accepts one, so ICI finds
 * AKZOINDIA and then JSWDULUX. Null when the chain ends unlisted or loops.
 */
export function currentSymbol(symbol, isListed) {
	let at = symbol?.trim().toUpperCase();
	for (let hop = 0; at && hop < MAX_HOPS; hop++) {
		const next = renamedTo.get(at)?.to;
		if (!next) return null;
		if (isListed(next)) return next;
		at = next;
	}
	return null;
}

loadBundledSymbolChanges();
