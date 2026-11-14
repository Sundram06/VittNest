import { describe, expect, it } from "vitest";
import { replayLedger } from "../../src/utils/ledger.mjs";

const d = (s) => new Date(`${s}T00:00:00.000Z`);
const lot = (id, date, quantity, avgPrice) => ({ id, date: d(date), quantity, avgPrice });
const sell = (id, date, quantity, price) => ({ id, date: d(date), quantity, price });
const split = (id, date, from, to) => ({ id, type: "SPLIT", date: d(date), from, to });
const byId = (result) => Object.fromEntries(result.lots.map((l) => [l.id, l]));
const flat = ({ id, quantitySold, sellingPrice, dateSold, pnl }) => ({ id, quantitySold, sellingPrice, dateSold, pnl });

describe("splits", () => {
	it("gives the same results as before when there are no actions", () => {
		const input = {
			lots: [lot("a", "2024-01-10", 7, 101.5), lot("b", "2024-01-10", 4, 99.25), lot("c", "2024-02-01", 9, 120)],
			sells: [sell("x", "2024-03-01", 5, 130), sell("y", "2024-04-01", 8, 90)],
		};
		const before = replayLedger(input);
		const after = replayLedger({ ...input, actions: [] });

		expect(after.lots.map(flat)).toEqual(before.lots.map(flat));
		expect(after.sells).toEqual(before.sells);
		expect([after.remainingQuantity, after.remainingCost]).toEqual([before.remainingQuantity, before.remainingCost]);
		expect(after.lots.every((l) => l.splitFactor === 1 && l.segments.length === 1)).toBe(true);
	});

	it("converts a fully held lot and keeps its cost", () => {
		const r = replayLedger({ lots: [lot("a", "2024-01-10", 10, 500)], sells: [], actions: [split("s", "2025-01-01", 1, 5)] });

		expect(r.remainingQuantity).toBe(50);
		expect(r.remainingCost).toBeCloseTo(5000, 9);
		expect(byId(r).a).toMatchObject({ splitFactor: 5, quantitySold: 0 });
		expect(r.actions).toEqual([{ id: "s", heldBefore: 10, heldAfter: 50, bonusQuantity: 0 }]);
	});

	it("leaves shares sold before the split exactly as sold", () => {
		const r = replayLedger({
			lots: [lot("a", "2024-01-10", 10, 500)],
			sells: [sell("x", "2024-03-05", 4, 600)],
			actions: [split("s", "2025-01-01", 1, 5)],
		});

		expect(r.sells[0]).toEqual({ id: "x", pnl: 400, allocations: [{ lotId: "a", quantity: 4, buyPrice: 500, pnl: 400 }] });
		expect(byId(r).a.segments).toEqual([
			{ quantity: 4, buyPrice: 500, quantitySold: 4, sellingPrice: 600, dateSold: d("2024-03-05"), pnl: 400 },
			{ quantity: 30, buyPrice: 100, quantitySold: 0, sellingPrice: 0, dateSold: null, pnl: 0 },
		]);
		expect(byId(r).a).toMatchObject({ quantitySold: 20, sellingPrice: 120, pnl: 400, dateSold: d("2024-03-05") });
		expect(r.remainingQuantity).toBe(30);
	});

	it("sells on the split day in the new units", () => {
		const r = replayLedger({
			lots: [lot("a", "2024-01-10", 10, 500)],
			sells: [sell("x", "2025-01-01", 30, 120)],
			actions: [split("s", "2025-01-01", 1, 5)],
		});

		expect(r.shortfall).toBeNull();
		expect(r.sells[0]).toEqual({ id: "x", pnl: 600, allocations: [{ lotId: "a", quantity: 30, buyPrice: 100, pnl: 600 }] });
		expect(r.remainingQuantity).toBe(20);
	});

	it("does not multiply a buy dated on the split day", () => {
		const r = replayLedger({
			lots: [lot("a", "2024-01-10", 10, 500), lot("b", "2025-01-01", 5, 110)],
			sells: [],
			actions: [split("s", "2025-01-01", 1, 5)],
		});

		expect(r.remainingQuantity).toBe(55);
		expect(byId(r).b.splitFactor).toBe(1);
		expect(r.actions[0]).toMatchObject({ heldBefore: 10, heldAfter: 50 });
	});

	it("multiplies factors across two splits", () => {
		const r = replayLedger({
			lots: [lot("a", "2020-01-10", 10, 1000)],
			sells: [sell("x", "2021-01-01", 2, 1100), sell("y", "2023-01-01", 4, 600)],
			actions: [split("s1", "2022-01-01", 1, 2), split("s2", "2024-01-01", 1, 5)],
		});

		expect(byId(r).a.splitFactor).toBe(10);
		expect(byId(r).a.segments.map((s) => [s.quantity, s.buyPrice, s.quantitySold])).toEqual([
			[2, 1000, 2],
			[4, 500, 4],
			[60, 100, 0],
		]);
		expect(r.remainingQuantity).toBe(60);
		expect(r.remainingCost).toBeCloseTo(6000, 9);
	});

	it("floors a consolidation and keeps the average cost per share", () => {
		const r = replayLedger({
			lots: [lot("a", "2024-01-10", 7, 10), lot("b", "2024-02-10", 6, 20)],
			sells: [],
			actions: [split("s", "2025-01-01", 10, 1)],
		});

		// 13 shares costing 190 become 1.3; the dropped 0.3 leaves at the average.
		expect(r.remainingQuantity).toBe(1);
		expect(r.remainingCost).toBeCloseTo(190 / 1.3, 9);
		expect(r.actions[0]).toMatchObject({ heldBefore: 13, heldAfter: 1 });
	});

	it("floors a 2:5 split on an odd holding", () => {
		const r = replayLedger({ lots: [lot("a", "2024-01-10", 3, 100)], sells: [], actions: [split("s", "2025-01-01", 2, 5)] });

		expect(r.remainingQuantity).toBe(7);
		expect(r.remainingCost).toBeCloseTo(280, 9);
	});

	it("does nothing when no shares are held on the split day", () => {
		const r = replayLedger({
			lots: [lot("a", "2024-01-10", 10, 500)],
			sells: [sell("x", "2024-06-01", 10, 600)],
			actions: [split("s", "2025-01-01", 1, 5)],
		});

		expect(r.actions[0]).toMatchObject({ heldBefore: 0, heldAfter: 0 });
		expect(byId(r).a).toMatchObject({ splitFactor: 1, quantitySold: 10, pnl: 1000 });
		expect(r.remainingQuantity).toBe(0);
	});

	it("replays sales that only fit after the split", () => {
		const input = { lots: [lot("a", "2024-01-10", 10, 500)], sells: [sell("x", "2025-06-01", 50, 120)] };

		expect(replayLedger(input).shortfall).not.toBeNull();
		const r = replayLedger({ ...input, actions: [split("s", "2025-01-01", 1, 5)] });
		expect(r.shortfall).toBeNull();
		expect(r.sells[0].pnl).toBe(1000);
	});

	it("reports a shortfall when a consolidation leaves too few shares for a later sale", () => {
		const r = replayLedger({
			lots: [lot("a", "2024-01-10", 10, 50)],
			sells: [sell("x", "2025-06-01", 5, 600)],
			actions: [split("s", "2025-01-01", 10, 1)],
		});

		expect(r.shortfall).toEqual({ sellId: "x", date: d("2025-06-01"), requested: 5, filled: 1 });
	});

	it("still pools same-day lots pro-rata after a split", () => {
		const r = replayLedger({
			lots: [lot("x", "2024-01-10", 30, 100), lot("y", "2024-01-10", 10, 200)],
			sells: [sell("s1", "2025-02-01", 40, 50)],
			actions: [split("s", "2025-01-01", 1, 2)],
		});

		expect(r.sells[0].allocations.map((a) => [a.lotId, a.quantity, a.buyPrice])).toEqual([
			["x", 30, 50],
			["y", 10, 100],
		]);
	});

	it("keeps full precision until the stored average is rounded", () => {
		const lots = [lot("a", "2024-01-10", 2, 412.37), lot("b", "2024-02-10", 7, 518.91), lot("c", "2024-03-10", 3, 533.03)];
		const totalCost = 2 * 412.37 + 7 * 518.91 + 3 * 533.03;
		const r = replayLedger({ lots, sells: [], actions: [split("s", "2025-01-01", 1, 5)] });

		expect(r.remainingQuantity).toBe(60);
		expect((r.remainingCost / r.remainingQuantity).toFixed(2)).toBe((totalCost / 60).toFixed(2));
	});
});
