import { describe, expect, it } from "vitest";
import { findPriceHint, snapRatio } from "../../src/utils/price-check.mjs";

const candle = (date, price, spread = 0.02) => ({ date, price, high: price * (1 + spread), low: price * (1 - spread) });
const lot = (date, quantity, avgPrice, quantitySold = 0) => ({ date: new Date(`${date}T00:00:00Z`), quantity, avgPrice, quantitySold });

// Adjusted prices around 100 throughout: a 1:5 split happened in March 2025.
const candles = [
	candle("2025-01-02", 100),
	candle("2025-01-03", 101),
	candle("2025-03-10", 98),
	candle("2025-06-02", 104),
];

describe("price check", () => {
	it("knows the ratios Indian splits and bonuses produce", () => {
		expect(snapRatio(5.1)).toEqual({ ratioFrom: 1, ratioTo: 5 });
		expect(snapRatio(1.98)).toEqual({ ratioFrom: 1, ratioTo: 2 });
		expect(snapRatio(1.21)).toEqual({ ratioFrom: 5, ratioTo: 6 });
		expect(snapRatio(3.6)).toBeNull();
	});

	it("points at the latest held purchase that sits far above its day's adjusted price", () => {
		const hint = findPriceHint([lot("2025-01-02", 10, 500), lot("2025-06-02", 5, 104)], candles);
		expect(hint).toEqual({ ratioFrom: 1, ratioTo: 5, lotDate: "2025-01-02", paid: 500, adjusted: 100, fitsFrom: "2025-06-02" });
	});

	it("says nothing when purchases fit, including brokerage and a weekend date", () => {
		expect(findPriceHint([lot("2025-01-02", 10, 101.5), lot("2025-01-05", 3, 102)], candles)).toBeNull();
	});

	it("ignores a purchase that is already fully sold, since a split after it changes nothing", () => {
		expect(findPriceHint([lot("2025-01-02", 10, 500, 10)], candles)).toBeNull();
	});

	it("ignores a price that matches no split or bonus ratio, which is more likely a typo", () => {
		expect(findPriceHint([lot("2025-01-02", 10, 360)], candles)).toBeNull();
	});

	it("ignores purchases older than the price history", () => {
		expect(findPriceHint([lot("2019-01-02", 10, 500)], candles)).toBeNull();
	});
});
