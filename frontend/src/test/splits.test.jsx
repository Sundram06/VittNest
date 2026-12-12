import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderWithProviders, screen, signedIn, waitForPortfolio, within } from "./render.jsx";
import { actionRatioLabel, adjustLotForSplits, describeAction, toStoredRatio } from "../util/splits.mjs";

const fetchStocks = vi.fn();
const fetchStockHistoryById = vi.fn();
const fetchCorporateActions = vi.fn();

vi.mock("../util/api/stocks.mjs", () => ({
	fetchStocks: (...a) => fetchStocks(...a),
	createStock: vi.fn(),
	deleteStock: vi.fn(),
	deleteAllStocks: vi.fn(),
}));

vi.mock("../util/api/history.mjs", () => ({
	fetchStockHistoryById: (...a) => fetchStockHistoryById(...a),
	handleAddStockRowInHistory: vi.fn(),
	handleSellStockRowInHistory: vi.fn(),
}));

vi.mock("../util/api/corporateActions.mjs", () => ({
	fetchCorporateActions: (...a) => fetchCorporateActions(...a),
	recordCorporateAction: vi.fn(),
	deleteCorporateAction: vi.fn(),
}));

vi.mock("../hooks/useMarketData", () => ({
	default: () => ({ ltpMap: {}, isConnected: true }),
}));

const DashboardPage = (await import("../pages/DashboardPage")).default;

const stock = { _id: "s1", stockName: "SAMPLESPLIT", quantity: 30, avgPrice: 100, totalCostOfStock: 3000 };
const lot = {
	_id: "h1",
	stockId: "s1",
	quantity: 10,
	avgPrice: 500,
	date: "2025-01-02T00:00:00.000Z",
	quantitySold: 20,
	sellingPrice: 120,
	dateSold: "2025-02-03T00:00:00.000Z",
	pnl: 400,
	splitFactor: 5,
};
const split = { _id: "a1", stockId: "s1", type: "SPLIT", exDate: "2025-03-10T00:00:00.000Z", ratioFrom: 1, ratioTo: 5 };

describe("split helpers", () => {
	it("adjusts a lot to today's share count and keeps what was entered", () => {
		expect(adjustLotForSplits(lot)).toMatchObject({
			quantity: 50,
			avgPrice: 100,
			quantitySold: 20,
			entered: { quantity: 10, avgPrice: 500 },
		});
		const plain = { ...lot, splitFactor: undefined };
		expect(adjustLotForSplits(plain)).toBe(plain);
	});

	it("labels splits and bonuses the way they are announced", () => {
		expect(actionRatioLabel(split)).toBe("1:5 split");
		expect(actionRatioLabel({ type: "BONUS", ratioFrom: 1, ratioTo: 2 })).toBe("1:1 bonus");
		expect(actionRatioLabel({ type: "BONUS", ratioFrom: 2, ratioTo: 3 })).toBe("1:2 bonus");
		expect(describeAction(split)).toBe("1:5 split on 10 Mar 2025");
	});

	it("turns an announced ratio into the stored one", () => {
		expect(toStoredRatio("SPLIT", 1, 5)).toEqual({ ratioFrom: 1, ratioTo: 5 });
		expect(toStoredRatio("BONUS", 1, 1)).toEqual({ ratioFrom: 1, ratioTo: 2 });
		expect(toStoredRatio("BONUS", 1, 2)).toEqual({ ratioFrom: 2, ratioTo: 3 });
	});
});

describe("a stock with a split", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		fetchStocks.mockResolvedValue([stock]);
		fetchStockHistoryById.mockResolvedValue([lot]);
		fetchCorporateActions.mockResolvedValue([split]);
	});

	it("shows the adjusted average price", async () => {
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		const row = within(screen.getByRole("table")).getByText("SAMPLESPLIT").closest("tr");
		expect(within(row).getByText("30")).toBeInTheDocument();
		expect(within(row).getByText("₹100")).toBeInTheDocument();
	});

	it("notes the split in the history and shows what was entered", async () => {
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		const row = within(screen.getByRole("table")).getByText("SAMPLESPLIT").closest("tr");
		within(row).getByRole("button", { name: "History" }).click();

		const dialog = await screen.findByRole("presentation");
		expect(await within(dialog).findByRole("note")).toHaveTextContent("Adjusted for 1:5 split on 10 Mar 2025");
		expect(within(dialog).getByText("Entered as 10 @ ₹500.00")).toBeInTheDocument();
		expect(within(dialog).getByText("20")).toBeInTheDocument();
		expect(within(dialog).getByText("/50")).toBeInTheDocument();
	});
});
