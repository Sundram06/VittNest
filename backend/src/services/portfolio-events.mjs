import { EventEmitter } from "node:events";

const HOLDINGS_CHANGED = "holdings-changed";
const emitter = new EventEmitter();

// The live-price socket listens so it sends prices for a stock as soon as it is added, imported or restored.
export const portfolioEvents = {
	holdingsChanged(userId) {
		emitter.emit(HOLDINGS_CHANGED, String(userId));
	},

	onHoldingsChanged(listener) {
		emitter.on(HOLDINGS_CHANGED, listener);
		return () => emitter.off(HOLDINGS_CHANGED, listener);
	},
};
