import instruments from "../../assets/instruments.json" with { type: "json" };
import { Stock } from "../models/stock.model.mjs";

// Fallback for stocks saved without an instrumentKey.
const symbolToKeyFallback = new Map(instruments.map((i) => [i.trading_symbol, i.instrument_key]));
const keyToSymbol = new Map(instruments.map((i) => [i.instrument_key, i.trading_symbol]));

const activeInstrumentKeys = new Set();
let onChangeCallback = null;

export const subscriptionService = {
	async syncFromDB() {
		const stocks = await Stock.find({ quantity: { $gt: 0 } })
			.select("stockName instrumentKey")
			.lean();

		activeInstrumentKeys.clear();
		const seen = new Set();

		for (const stock of stocks) {
			if (seen.has(stock.stockName)) continue;
			seen.add(stock.stockName);

			const key = stock.instrumentKey || symbolToKeyFallback.get(stock.stockName);
			if (!key) continue;

			activeInstrumentKeys.add(key);
			if (!keyToSymbol.has(key)) {
				keyToSymbol.set(key, stock.stockName);
			}
		}

		return [...activeInstrumentKeys];
	},

	getActiveKeys() {
		return [...activeInstrumentKeys];
	},

	addSymbol(symbol, instrumentKey) {
		const key = instrumentKey || symbolToKeyFallback.get(symbol);
		if (!key || activeInstrumentKeys.has(key)) return;
		activeInstrumentKeys.add(key);
		if (!keyToSymbol.has(key)) {
			keyToSymbol.set(key, symbol);
		}
		onChangeCallback?.([key]);
	},

	symbolForKey(instrumentKey) {
		return keyToSymbol.get(instrumentKey) ?? instrumentKey;
	},

	keyForSymbol(symbol) {
		return symbolToKeyFallback.get(symbol) ?? null;
	},

	onSubscriptionChange(callback) {
		onChangeCallback = callback;
	},
};
