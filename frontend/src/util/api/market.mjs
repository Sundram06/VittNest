import { apiJson } from "./request.mjs";

// `instrument` is an instrument key, or the bare symbol for a stock stored without one.
export const fetchPriceHistory = (instrument, range = "ALL") =>
	apiJson(`/api/market/history/${encodeURIComponent(instrument)}?range=${range}`, {
		fallback: "Unable to load price history",
	});

// The server rejects a `query` shorter than 2 characters.
export const searchInstruments = (query) =>
	apiJson(`/api/instruments/search?q=${encodeURIComponent(query)}`, { fallback: "Unable to search stocks" });
