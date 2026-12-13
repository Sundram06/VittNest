import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import fetch from "node-fetch";
import { logError, logInfo } from "../utils/logger.mjs";
import { currentSymbol } from "./symbol-change.service.mjs";

// The list that turns a stock into the instrument key Upstox prices.
//
// Keys are built from the ISIN, and the ISIN changes when a company splits its
// shares or changes its face value, so the old key stops returning prices. The
// symbol changes on renames and demergers. The NSE exchange token survives
// both, so it is the identity a stock is matched by. The bundled
// instruments.json is a stale snapshot without tokens; the live list is fetched
// from Upstox at startup and once a day, and the bundled file is only the
// fallback for when that download fails.
//
// NSE is the default exchange. BSE's list is added only for shares NSE does not
// list at all (about 2,400, such as ATVPR); their token is the BSE scrip code, so
// tokens are always looked up together with their exchange.

const MASTER_URL = "https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz";
const BSE_URL = "https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz";
const REFRESH_MS = 24 * 60 * 60 * 1000;
const DOWNLOAD_TIMEOUT_MS = 20_000;

const BUNDLED_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../assets/instruments.json");

let instruments = [];
let bySymbol = new Map();
let byKey = new Map();
let byToken = new Map();
let byCompany = new Map();
let source = "none";
// The bundled list is a September 2025 snapshot. Once the live list replaces it,
// it still tells which ISIN a symbol had then: the "before" for stocks saved
// without a key.
let snapshotBySymbol = new Map();
let loadedAt = null;

const tokenKey = (exchange, token) => `${exchange ?? "NSE"}|${token}`;

function use(list, from) {
	instruments = list;
	bySymbol = new Map();
	for (const i of list) {
		const taken = bySymbol.get(i.trading_symbol);
		if (!taken || (taken.exchange !== "NSE" && i.exchange === "NSE")) bySymbol.set(i.trading_symbol, i);
	}
	byKey = new Map(list.map((i) => [i.instrument_key, i]));
	byToken = new Map(
		list.filter((i) => i.exchange_token).map((i) => [tokenKey(i.exchange ?? "NSE", i.exchange_token), i]),
	);
	byCompany = new Map();
	for (const i of list) {
		const code = companyCode(i.isin);
		if (!code) continue;
		if (!byCompany.has(code)) byCompany.set(code, []);
		byCompany.get(code).push(i);
	}
	source = from;
	loadedAt = new Date();
}

// An Indian ISIN is INE + 4-character issuer + 2-digit security type + 2-digit
// serial + check digit. A split or face-value change issues a new ISIN with the
// same issuer and type and a higher serial, so issuer + type names the share.
export function companyCode(isin) {
	return typeof isin === "string" && /^INE[0-9A-Z]{9}$/.test(isin) ? isin.slice(3, 9) : null;
}

export const isinSerial = (isin) => isin.slice(9, 11);

// Partly-paid shares carry an IN9 ISIN with the issuer and type of the fully
// paid share they convert into once the last call is paid.
export const partlyPaidCompanyCode = (isin) =>
	typeof isin === "string" && /^IN9[0-9A-Z]{9}$/.test(isin) ? isin.slice(3, 9) : null;

export const isinFromKey = (key) =>
	typeof key === "string" && /^(NSE|BSE)_EQ\|/.test(key) ? key.slice(7) : null;

const EQUITY_SHARE = /^IN[E9][0-9A-Z]{4}01[0-9A-Z]{2}[0-9]$/;

/** Company shares from Upstox's BSE file that NSE does not list. */
export function toBseOnlyList(rows, nseIsins) {
	return rows
		.filter((r) => r.segment === "BSE_EQ" && r.trading_symbol && r.instrument_key && EQUITY_SHARE.test(r.isin ?? ""))
		.filter((r) => !nseIsins.has(r.isin))
		.map((r) => ({
			trading_symbol: r.trading_symbol,
			instrument_key: r.instrument_key,
			isin: r.isin,
			exchange_token: r.exchange_token == null ? undefined : String(r.exchange_token),
			name: r.name,
			exchange: "BSE",
		}));
}

async function download(url) {
	const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return JSON.parse(zlib.gunzipSync(Buffer.from(await res.arrayBuffer())).toString("utf8"));
}

/** Upstox's full NSE file holds every segment; only cash equity is wanted. */
export function toEquityList(rows) {
	return rows
		.filter((r) => r.segment === "NSE_EQ" && r.trading_symbol && r.instrument_key)
		.map((r) => ({
			trading_symbol: r.trading_symbol,
			instrument_key: r.instrument_key,
			isin: r.isin,
			exchange_token: r.exchange_token == null ? undefined : String(r.exchange_token),
			name: r.name,
			exchange: "NSE",
		}));
}

export function loadBundled() {
	try {
		const list = JSON.parse(fs.readFileSync(BUNDLED_PATH, "utf8"));
		snapshotBySymbol = new Map(list.map((i) => [i.trading_symbol, i.instrument_key]));
		use(list, "bundled");
	} catch (err) {
		logError("Bundled instrument list could not be read", { error: err.message });
	}
}

/** Replaces the list with Upstox's current one. Keeps the old list on any failure. */
export async function refreshFromUpstox() {
	try {
		const list = toEquityList(await download(MASTER_URL));
		if (list.length < 1000) throw new Error(`only ${list.length} equity instruments in the download`);
		// BSE only adds; without it NSE stocks are still current.
		let bseOnly = [];
		try {
			bseOnly = toBseOnlyList(await download(BSE_URL), new Set(list.map((i) => i.isin)));
		} catch (err) {
			logError("BSE instrument list could not be downloaded; BSE-only stocks keep their stored keys", {
				error: err.message,
			});
			bseOnly = instruments.filter((i) => i.exchange === "BSE");
		}
		use([...list, ...bseOnly], "upstox");
		logInfo("Instrument list refreshed from Upstox", { instruments: list.length, bseOnly: bseOnly.length });
		return true;
	} catch (err) {
		logError("Instrument list refresh failed; using the current list", { error: err.message, source });
		return false;
	}
}

export function startDailyRefresh(onRefreshed) {
	setInterval(async () => {
		if ((await refreshFromUpstox()) && onRefreshed) await onRefreshed();
	}, REFRESH_MS).unref();
}

// The current listing for a stock, by the most durable identity it has: its
// exchange token, then its stored key, then the one live share of the same issuer, then
// its symbol, then the symbol NSE renamed it to. Null when none is listed.
function locate({ token, exchange, key, symbol } = {}) {
	if (token && byToken.has(tokenKey(exchange, token))) return byToken.get(tokenKey(exchange, token));
	if (key && byKey.has(key)) return byKey.get(key);
	const code = companyCode(isinFromKey(key));
	const sameIssuer = code ? byCompany.get(code) ?? [] : [];
	if (sameIssuer.length === 1) return sameIssuer[0];
	if (symbol && bySymbol.has(symbol)) return bySymbol.get(symbol);
	const renamed = symbol ? currentSymbol(symbol, (s) => bySymbol.has(s)) : null;
	return renamed ? bySymbol.get(renamed) : null;
}

// The key and token to store on a new stock. Only the live list has tokens; with
// the bundled one the key given is kept and the daily sync fills the token in.
function identityFor({ key, symbol }) {
	if (source !== "upstox") return { instrumentKey: key || undefined };
	const listed = locate({ key, symbol });
	if (!listed) return { instrumentKey: key || undefined };
	return {
		instrumentKey: listed.instrument_key,
		exchangeToken: listed.exchange_token,
		...(listed.exchange === "BSE" && { exchange: "BSE" }),
	};
}

export const instrumentMaster = {
	identityFor,
	// The symbol a stock trades under now, following an ISIN or a rename. Works on
	// the bundled list too, so imports group old and new names even offline.
	currentSymbolFor: ({ key, symbol }) => locate({ key, symbol })?.trading_symbol ?? null,
	soleShareOf: (code) => {
		const shares = code ? byCompany.get(code) ?? [] : [];
		return shares.length === 1 ? shares[0] : null;
	},
	snapshotIsin: (symbol) => isinFromKey(snapshotBySymbol.get(symbol)),
	useSnapshot: (list) => {
		snapshotBySymbol = new Map(list.map((i) => [i.trading_symbol, i.instrument_key]));
	},
	keyForSymbol: (symbol) => bySymbol.get(symbol)?.instrument_key ?? null,
	byKey: (key) => byKey.get(key) ?? null,
	locate,
	isLive: () => source === "upstox",
	symbolForKey: (key) => byKey.get(key)?.trading_symbol ?? null,
	hasKey: (key) => byKey.has(key),
	all: () => instruments,
	status: () => ({ source, loadedAt, instruments: instruments.length }),
	// Lets tests install a known list without touching the network.
	use,
};

loadBundled();
