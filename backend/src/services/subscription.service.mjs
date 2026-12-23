import { Stock } from "../models/stock.model.mjs";
import { instrumentMaster } from "./instrument-master.service.mjs";

// Keys learned from stocks in the database, for symbols the instrument list
// does not know.
const keyToSymbol = new Map();

const activeInstrumentKeys = new Set();
let onChangeCallback = null;

// A stored key goes stale when a split changes the ISIN, and Upstox then returns
// no price for it at all. Only the live list may overrule a stored key: the
// bundled fallback is older than most of them.
function resolveKey(symbol, storedKey, token, exchange) {
	if (!instrumentMaster.isLive()) return storedKey || instrumentMaster.keyForSymbol(symbol) || null;
	return instrumentMaster.locate({ token, exchange, key: storedKey, symbol })?.instrument_key ?? storedKey ?? null;
}

export const subscriptionService = {
	async syncFromDB() {
		const stocks = await Stock.find({ quantity: { $gt: 0 } })
			.select("stockName instrumentKey exchangeToken exchange")
			.lean();

		activeInstrumentKeys.clear();
		const seen = new Set();

		for (const stock of stocks) {
			if (seen.has(stock.stockName)) continue;
			seen.add(stock.stockName);

			const key = resolveKey(stock.stockName, stock.instrumentKey, stock.exchangeToken, stock.exchange);
			if (!key) continue;

			activeInstrumentKeys.add(key);
			if (!instrumentMaster.symbolForKey(key)) keyToSymbol.set(key, stock.stockName);
		}

		return [...activeInstrumentKeys];
	},

	// After stored keys change in bulk: subscribes whatever is new.
	async resync() {
		const before = new Set(activeInstrumentKeys);
		const keys = await this.syncFromDB();
		const added = keys.filter((k) => !before.has(k));
		if (added.length) onChangeCallback?.(added);
		return keys;
	},

	getActiveKeys() {
		return [...activeInstrumentKeys];
	},

	addSymbol(symbol, instrumentKey, token, exchange) {
		const key = resolveKey(symbol, instrumentKey, token, exchange);
		if (!key || activeInstrumentKeys.has(key)) return;
		activeInstrumentKeys.add(key);
		if (!instrumentMaster.symbolForKey(key)) keyToSymbol.set(key, symbol);
		onChangeCallback?.([key]);
	},

	symbolForKey(instrumentKey) {
		return keyToSymbol.get(instrumentKey) ?? instrumentMaster.symbolForKey(instrumentKey) ?? instrumentKey;
	},

	keyForSymbol(symbol) {
		return instrumentMaster.keyForSymbol(symbol);
	},

	resolveKey,

	onSubscriptionChange(callback) {
		onChangeCallback = callback;
	},
};
