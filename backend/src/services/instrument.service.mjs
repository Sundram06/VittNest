import fetch from "node-fetch";
import { instrumentMaster } from "./instrument-master.service.mjs";
import { getAnalyticsToken } from "../providers/analytics-token.provider.mjs";
import { logError, logInfo } from "../utils/logger.mjs";
import { TtlCache } from "../utils/ttl-cache.mjs";

const SEARCH_URL = "https://api.upstox.com/v2/instruments/search";
const CACHE_TTL_MS = 60 * 60 * 1000;

// Capped so distinct queries cannot grow memory without bound.
const searchCache = new TtlCache({ maxEntries: 500, ttlMs: CACHE_TTL_MS });

export const searchInstruments = async (query) => {
	const key = query.toLowerCase().trim();

	const cached = searchCache.get(key);
	if (cached) return cached;

	try {
		const token = getAnalyticsToken();
		const url = `${SEARCH_URL}?query=${encodeURIComponent(key)}&exchanges=NSE,BSE&segments=EQ`;

		const res = await fetch(url, {
			headers: {
				Authorization: `Bearer ${token}`,
				Accept: "application/json",
			},
		});

		if (!res.ok) {
			logError("Instrument search API failed, falling back to local", { status: res.status, query: key });
			return localSearch(key);
		}

		const json = await res.json();
		if (json.status !== "success" || !Array.isArray(json.data)) {
			logError("Instrument search unexpected response, falling back to local", { body: JSON.stringify(json).slice(0, 200) });
			return localSearch(key);
		}

		// BSE results only for shares NSE does not list; a dual-listed share is offered once, on NSE.
		const onNse = new Set(json.data.filter((i) => i.segment === "NSE_EQ").map((i) => i.isin));
		const data = json.data
			.filter((i) => i.segment !== "BSE_EQ" || (!onNse.has(i.isin) && !instrumentMaster.byKey(`NSE_EQ|${i.isin}`)))
			.map((i) => ({
				name: i.name,
				trading_symbol: i.trading_symbol,
				instrument_key: i.instrument_key,
				exchange: i.exchange,
			}));

		logInfo("Instrument search API success", { query: key, count: data.length });
		searchCache.set(key, data);
		return data;
	} catch (err) {
		logError("Instrument search error, falling back to local", { message: err.message, query: key });
		return localSearch(key);
	}
};

const localSearch = (q) => {
	const results = [];
	for (const i of instrumentMaster.all()) {
		if (results.length >= 25) break;
		const nameMatch = i.name && i.name.toLowerCase().includes(q);
		const symbolMatch = i.trading_symbol && i.trading_symbol.toLowerCase().includes(q);
		if (nameMatch || symbolMatch) results.push(i);
	}
	return results;
};
