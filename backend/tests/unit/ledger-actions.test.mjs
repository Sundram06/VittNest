import { describe, expect, it } from "vitest";
import { replayLedger } from "../../src/utils/ledger.mjs";

const d = (s) => new Date(`${s}T00:00:00.000Z`);
const lot = (id, date, quantity, avgPrice) => ({ id, date: d(date), quantity, avgPrice });
const sell = (id, date, quantity, price) => ({ id, date: d(date), quantity, price });
const split = (exDate, ratioFrom, ratioTo) => ({ exDate: d(exDate), ratioFrom, ratioTo });
const byId = (result) => Object.fromEntries(result.lots.map((l) => [l.id, l]));

describe("replayLedger with splits and bonuses", () => {
	it("gives the same result with no actions", () => {
		const lots = [lot("a", "2025-01-01", 10, 100), lot("b", "2025-01-01", 5, 90), lot("c", "2025-02-01", 7, 110)];
		const sells = [sell("s1", "2025-03-01", 12, 120), sell("s2", "2025-04-01", 4, 95)];
		const plain = replayLedger({ lots, sells });
		expect(replayLedger({ lots, sells, actions: [] })).toEqual(plain);
		expect(plain.lots.every((l) => l.factor === 1)).toBe(true);
	});

	it("leaves a sale made before a split exactly as it was", () => {
		const lots = [lot("a", "2025-01-01", 10, 500)];
		const sells = [sell("s1", "2025-02-01", 4, 600)];
		const before = replayLedger({ lots, sells });
		const after = replayLedger({ lots, sells, actions: [split("2025-03-10", 1, 5)] });

		expect(after.sells).toEqual(before.sells);
		expect(after.sells[0].allocations).toEqual([{ lotId: "a", quantity: 4, buyPrice: 500, pnl: 400 }]);
		expect(after.remainingQuantity).toBe(30);
		expect(after.remainingCost).toBeCloseTo(3000);
		expect(byId(after).a).toMatchObject({ quantitySold: 20, sellingPrice: 120, pnl: 400, factor: 5 });
	});

	it("sells post-split shares at the adjusted cost", () => {
		const lots = [lot("a", "2025-01-01", 10, 500)];
		const sells = [sell("s1", "2025-04-01", 25, 110)];
		const result = replayLedger({ lots, sells, actions: [split("2025-03-10", 1, 5)] });

		expect(result.shortfall).toBeNull();
		expect(result.sells[0].allocations).toEqual([{ lotId: "a", quantity: 25, buyPrice: 100, pnl: 250 }]);
		expect(result.remainingQuantity).toBe(25);
		expect(result.remainingCost).toBeCloseTo(2500);
	});

	it("treats a trade on the ex-date as post-split", () => {
		const lots = [lot("a", "2025-01-01", 10, 500), lot("b", "2025-03-10", 10, 100)];
		const result = replayLedger({ lots, sells: [], actions: [split("2025-03-10", 1, 5)] });

		expect(byId(result).a.factor).toBe(5);
		expect(byId(result).b.factor).toBe(1);
		expect(result.remainingQuantity).toBe(60);
		expect(result.remainingCost).toBeCloseTo(6000);
	});

	it("applies a 1:1 bonus as one extra share per share held", () => {
		const lots = [lot("a", "2025-01-01", 8, 300)];
		const sells = [sell("s1", "2025-02-01", 2, 320), sell("s2", "2025-05-01", 6, 170)];
		const result = replayLedger({ lots, sells, actions: [split("2025-03-01", 1, 2)] });

		expect(result.sells.map((s) => s.allocations)).toEqual([
			[{ lotId: "a", quantity: 2, buyPrice: 300, pnl: 40 }],
			[{ lotId: "a", quantity: 6, buyPrice: 150, pnl: 120 }],
		]);
		expect(result.remainingQuantity).toBe(6);
		expect(result.remainingCost).toBeCloseTo(900);
	});

	it("compounds successive actions on older lots only", () => {
		const lots = [lot("a", "2024-01-01", 2, 1000), lot("b", "2024-06-01", 4, 300)];
		const actions = [split("2024-03-01", 1, 2), split("2024-09-01", 1, 5)];
		const result = replayLedger({ lots, sells: [], actions });

		expect(byId(result).a.factor).toBe(10);
		expect(byId(result).b.factor).toBe(5);
		expect(result.remainingQuantity).toBe(40);
		expect(result.remainingCost).toBeCloseTo(3200);
	});

	it("reports a shortfall in the sale's own units", () => {
		const lots = [lot("a", "2025-01-01", 10, 500)];
		const sells = [sell("s1", "2025-02-01", 12, 600)];
		const result = replayLedger({ lots, sells, actions: [split("2025-01-15", 1, 5)] });
		expect(result.shortfall).toBeNull();

		const late = replayLedger({ lots, sells, actions: [split("2025-02-15", 1, 5)] });
		expect(late.shortfall).toMatchObject({ requested: 12, filled: 10 });
	});
});
