import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, renderWithProviders, screen, signedIn, waitFor, waitForPortfolio, within } from "./render.jsx";
import { actionRatioLabel, adjustLotForSplits, describeAction, toStoredRatio } from "../util/splits.mjs";

const fetchStocks = vi.fn();
const fetchStockHistoryById = vi.fn();
const fetchCorporateActions = vi.fn();
const confirmNoSplit = vi.fn();
const dismissPriceHint = vi.fn();
const previewMove = vi.fn();
const moveStock = vi.fn();
const recordCorporateAction = vi.fn();
const deleteCorporateAction = vi.fn();

vi.mock("../util/api/stocks.mjs", () => ({
	fetchStocks: (...a) => fetchStocks(...a),
	createStock: vi.fn(),
	deleteStock: vi.fn(),
	deleteAllStocks: vi.fn(),
	confirmNoSplit: (...a) => confirmNoSplit(...a),
	dismissPriceHint: (...a) => dismissPriceHint(...a),
	previewMove: (...a) => previewMove(...a),
	moveStock: (...a) => moveStock(...a),
}));

vi.mock("../util/api/history.mjs", () => ({
	fetchStockHistoryById: (...a) => fetchStockHistoryById(...a),
	handleAddStockRowInHistory: vi.fn(),
	handleSellStockRowInHistory: vi.fn(),
}));

vi.mock("../util/api/corporateActions.mjs", () => ({
	fetchCorporateActions: (...a) => fetchCorporateActions(...a),
	recordCorporateAction: (...a) => recordCorporateAction(...a),
	deleteCorporateAction: (...a) => deleteCorporateAction(...a),
}));

vi.mock("../hooks/useMarketData", () => ({
	default: () => ({ ltpMap: { SAMPLESPLIT: { ltp: 120, cp: 118 } }, isConnected: true }),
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

	it("offers to record a split only when none is recorded", async () => {
		fetchCorporateActions.mockResolvedValue([]);
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		const row = within(screen.getByRole("table")).getByText("SAMPLESPLIT").closest("tr");
		within(row).getByRole("button", { name: "History" }).click();
		expect(await screen.findByRole("button", { name: "Record a split or bonus" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Manage splits and bonuses" })).not.toBeInTheDocument();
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
		expect(within(dialog).getByRole("button", { name: "Manage splits and bonuses" })).toBeInTheDocument();
		expect(within(dialog).queryByRole("button", { name: "Record a split or bonus" })).not.toBeInTheDocument();
	});
});

describe("recording a split", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		fetchStocks.mockResolvedValue([{ ...stock, quantity: 10, avgPrice: 500 }]);
		fetchStockHistoryById.mockResolvedValue([{ ...lot, quantitySold: 0, splitFactor: undefined }]);
		fetchCorporateActions.mockResolvedValue([]);
		recordCorporateAction.mockResolvedValue({});
		deleteCorporateAction.mockResolvedValue({});
	});

	async function openSplits() {
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		const row = within(screen.getByRole("table")).getByText("SAMPLESPLIT").closest("tr");
		within(row).getByRole("button", { name: "History" }).click();
		const opener = await screen.findByRole("button", { name: /^(Record a split or bonus|Manage splits and bonuses)$/ });
		opener.click();
		return screen.findByRole("dialog", { name: /Splits and bonuses/ });
	}

	const type = (dialog, label, value) =>
		fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });

	it("saves a split with its ratio and ex-date", async () => {
		const dialog = await openSplits();
		const save = within(dialog).getByRole("button", { name: "Save split" });
		expect(save).toBeDisabled();

		type(dialog, "New shares", "5");
		type(dialog, "Ex-date", "2025-03-10");
		expect(within(dialog).getByText("1 share → 5 shares")).toBeInTheDocument();
		expect(within(dialog).getByText(/For shares held before 10 Mar 2025/)).toBeInTheDocument();
		save.click();

		await waitFor(() =>
			expect(recordCorporateAction).toHaveBeenCalledWith({
				stockId: "s1",
				type: "SPLIT",
				exDate: "2025-03-10",
				ratioFrom: 1,
				ratioTo: 5,
			}),
		);
	});

	it("stores a 1:1 bonus as one share becoming two", async () => {
		const dialog = await openSplits();
		fireEvent.click(within(dialog).getByRole("button", { name: "Bonus" }));
		await within(dialog).findByLabelText("For every");
		type(dialog, "For every", "1");
		type(dialog, "Ex-date", "2025-03-10");
		expect(within(dialog).getByText("1 share → 2 shares")).toBeInTheDocument();
		within(dialog).getByRole("button", { name: "Save bonus" }).click();

		await waitFor(() =>
			expect(recordCorporateAction).toHaveBeenCalledWith(expect.objectContaining({ type: "BONUS", ratioFrom: 1, ratioTo: 2 })),
		);
	});

	it("will not save a ratio that reduces shares", async () => {
		const dialog = await openSplits();
		type(dialog, "Old shares", "5");
		type(dialog, "New shares", "1");
		type(dialog, "Ex-date", "2025-03-10");
		expect(within(dialog).getByText(/Consolidations are not supported/)).toBeInTheDocument();
		expect(within(dialog).getByRole("button", { name: "Save split" })).toBeDisabled();
	});

	it("shows the server's reason when a split is refused", async () => {
		recordCorporateAction.mockRejectedValueOnce(new Error("A split or bonus on this stock would turn this purchase into a fraction of a share."));
		const dialog = await openSplits();
		type(dialog, "New shares", "5");
		type(dialog, "Ex-date", "2025-03-10");
		within(dialog).getByRole("button", { name: "Save split" }).click();
		expect(await within(dialog).findByText(/fraction of a share/)).toBeInTheDocument();
	});

	it("removes a recorded split", async () => {
		fetchCorporateActions.mockResolvedValue([split]);
		const dialog = await openSplits();
		within(dialog).getByRole("button", { name: "Remove 1:5 split on 10 Mar 2025" }).click();
		await waitFor(() => expect(deleteCorporateAction).toHaveBeenCalledWith("a1"));
	});
});

describe("a holding the server flagged as a likely split", () => {
	const flagged = {
		...stock,
		quantity: 10,
		avgPrice: 500,
		isinChange: { fromIsin: "INE111A01011", toIsin: "INE111A01029", detectedAt: "2026-12-12T00:00:00.000Z" },
	};

	beforeEach(() => {
		vi.clearAllMocks();
		fetchStocks.mockResolvedValue([flagged]);
		fetchStockHistoryById.mockResolvedValue([{ ...lot, quantitySold: 0, splitFactor: undefined }]);
		fetchCorporateActions.mockResolvedValue([]);
		confirmNoSplit.mockResolvedValue({});
	});

	it("is called out above the holdings, marked in its row, and cannot be added to or sold", async () => {
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();

		const summary = screen.getByRole("region", { name: "Stocks that may have split" });
		expect(summary).toHaveTextContent("1 holding may need a split or bonus recorded");
		expect(summary).toHaveTextContent("paused");

		const row = within(screen.getByRole("table")).getByText("SAMPLESPLIT").closest("tr");
		expect(within(row).getByText("SPLIT?")).toBeInTheDocument();
		expect(within(row).getByRole("button", { name: "Add lot" })).toBeDisabled();
		expect(within(row).getByRole("button", { name: "Sell" })).toBeDisabled();
		expect(within(row).queryByText(/%/)).not.toBeInTheDocument();
	});

	it("opens its history from the summary, where the user can record the split", async () => {
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		fireEvent.click(screen.getByRole("button", { name: "Review SAMPLESPLIT" }));

		const notice = await screen.findByRole("alert");
		expect(notice).toHaveTextContent("Looks like SAMPLESPLIT had a split");
		expect(notice).toHaveTextContent("INE111A01011 to INE111A01029");
		expect(screen.queryByRole("button", { name: "Record a split or bonus" })).not.toBeInTheDocument();

		fireEvent.click(within(notice).getByRole("button", { name: "Record split" }));
		const dialog = await screen.findByRole("dialog", { name: /Splits and bonuses/ });
		expect(within(dialog).getByText(/NSE lists them under corporate actions/)).toBeInTheDocument();
	});

	it("clears the flag when the user says there was no split", async () => {
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		fireEvent.click(screen.getByRole("button", { name: "Review SAMPLESPLIT" }));
		const notice = await screen.findByRole("alert");

		fetchStocks.mockResolvedValue([{ ...flagged, isinChange: undefined }]);
		fireEvent.click(within(notice).getByRole("button", { name: "No split" }));

		await waitFor(() => expect(confirmNoSplit).toHaveBeenCalledWith("s1"));
		await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
		expect(screen.queryByRole("region", { name: "Stocks that may have split" })).not.toBeInTheDocument();
	});
});

describe("a holding no longer listed on NSE", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		fetchStocks.mockResolvedValue([
			{ ...stock, stockName: "SAMPLEPP", quantity: 10, avgPrice: 500, unlisted: { since: "2026-12-12", convertedTo: "SAMPLEFP" } },
		]);
		fetchStockHistoryById.mockResolvedValue([{ ...lot, quantitySold: 0, splitFactor: undefined }]);
		fetchCorporateActions.mockResolvedValue([]);
	});

	it("is marked in its row and explained in its history", async () => {
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		const row = within(screen.getByRole("table")).getByText("SAMPLEPP").closest("tr");
		expect(within(row).getByText("NOT LISTED")).toBeInTheDocument();

		fireEvent.click(within(row).getByRole("button", { name: "History" }));
		const note = await screen.findByRole("note", { name: "Listing status" });
		expect(note).toHaveTextContent("SAMPLEPP is no longer listed on NSE");
		expect(note).toHaveTextContent("converted into fully paid SAMPLEFP shares");
		expect(within(note).getByRole("button", { name: "Move into SAMPLEFP" })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Record a split or bonus" })).not.toBeInTheDocument();
	});
});

describe("a holding whose buy price suggests a split or bonus", () => {
	const hinted = {
		...stock,
		quantity: 10,
		avgPrice: 500,
		priceHint: { ratioFrom: 1, ratioTo: 5, lotDate: "2025-01-02", paid: 500, adjusted: 100, fitsFrom: "2025-06-02" },
	};

	beforeEach(() => {
		vi.clearAllMocks();
		fetchStocks.mockResolvedValue([hinted]);
		fetchStockHistoryById.mockResolvedValue([{ ...lot, quantitySold: 0, splitFactor: undefined }]);
		fetchCorporateActions.mockResolvedValue([]);
		dismissPriceHint.mockResolvedValue({});
	});

	it("is listed and marked, but can still be added to and sold", async () => {
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		const summary = screen.getByRole("region", { name: "Stocks that may have split" });
		expect(summary).not.toHaveTextContent("paused");
		const row = within(screen.getByRole("table")).getByText("SAMPLESPLIT").closest("tr");
		expect(within(row).getByText("SPLIT?")).toBeInTheDocument();
		expect(within(row).getByRole("button", { name: "Sell" })).toBeEnabled();
		expect(within(row).queryByText(/%/)).not.toBeInTheDocument();
	});

	it("explains the evidence and opens the dialog at the suggested ratio", async () => {
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		fireEvent.click(screen.getByRole("button", { name: "Review SAMPLESPLIT" }));

		const note = await screen.findByRole("note", { name: "Possible split or bonus" });
		expect(note).toHaveTextContent("Possibly a 1:5 split, a 4:1 bonus, or a mix of both");
		expect(note).toHaveTextContent("Your buy on 2 Jan 2025 at ₹500 is about 5×");
		expect(note).toHaveTextContent("between those dates");

		fireEvent.click(within(note).getByRole("button", { name: "Record it" }));
		const dialog = await screen.findByRole("dialog", { name: /Splits and bonuses/ });
		expect(within(dialog).getByLabelText("Old shares")).toHaveValue("1");
		expect(within(dialog).getByLabelText("New shares")).toHaveValue("5");
		expect(within(dialog).getByText(/after 2 Jan 2025 and before 2 Jun 2025/)).toBeInTheDocument();
	});

	it("can be dismissed", async () => {
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		fireEvent.click(screen.getByRole("button", { name: "Review SAMPLESPLIT" }));
		const note = await screen.findByRole("note", { name: "Possible split or bonus" });
		fetchStocks.mockResolvedValue([{ ...hinted, priceHint: undefined }]);
		fireEvent.click(within(note).getByRole("button", { name: "Dismiss" }));
		await waitFor(() => expect(dismissPriceHint).toHaveBeenCalledWith("s1"));
		await waitFor(() => expect(screen.queryByRole("note", { name: "Possible split or bonus" })).not.toBeInTheDocument());
	});
});

describe("a renamed stock", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		fetchStocks.mockResolvedValue([{ ...stock, stockName: "NEWNAME", quantity: 10, avgPrice: 500, aliases: ["OLDNAME"] }]);
		fetchStockHistoryById.mockResolvedValue([{ ...lot, quantitySold: 0, splitFactor: undefined }]);
		fetchCorporateActions.mockResolvedValue([]);
	});

	it("says what it used to be called, in its row and its history", async () => {
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		const row = within(screen.getByRole("table")).getByText("NEWNAME").closest("tr");
		expect(within(row).getByText("NSE · formerly OLDNAME")).toBeInTheDocument();
		fireEvent.click(within(row).getByRole("button", { name: "History" }));
		expect(await screen.findByText("NSE · NEWNAME · formerly OLDNAME · Transaction History")).toBeInTheDocument();
	});
});

describe("a share listed only on BSE", () => {
	it("is labelled BSE", async () => {
		vi.clearAllMocks();
		fetchStocks.mockResolvedValue([{ ...stock, stockName: "BSEONLY", quantity: 10, avgPrice: 20, exchange: "BSE" }]);
		fetchStockHistoryById.mockResolvedValue([{ ...lot, quantitySold: 0, splitFactor: undefined, avgPrice: 20 }]);
		fetchCorporateActions.mockResolvedValue([]);
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		const row = within(screen.getByRole("table")).getByText("BSEONLY").closest("tr");
		expect(within(row).getByText("BSE")).toBeInTheDocument();
	});
});

describe("moving a holding into the stock it became", () => {
	const preview = {
		from: { stockName: "SAMPLEPP", quantity: 10 },
		into: { stockName: "SAMPLEFP", exists: false, exchange: "NSE", before: null, after: { quantity: 10, avgPrice: 900 } },
		moves: [{ date: "2025-01-06", from: { quantity: 10, price: 500 }, to: { quantity: 10, price: 900 } }],
		cost: 9000,
	};

	beforeEach(() => {
		vi.clearAllMocks();
		fetchStocks.mockResolvedValue([
			{ ...stock, stockName: "SAMPLEPP", quantity: 10, avgPrice: 500, unlisted: { since: "2026-12-12", convertedTo: "SAMPLEFP" } },
		]);
		fetchStockHistoryById.mockResolvedValue([{ ...lot, quantitySold: 0, splitFactor: undefined, avgPrice: 500 }]);
		fetchCorporateActions.mockResolvedValue([]);
		previewMove.mockResolvedValue(preview);
		moveStock.mockResolvedValue({ stock: { _id: "s9" }, preview });
	});

	async function openMove() {
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		const row = within(screen.getByRole("table")).getByText("SAMPLEPP").closest("tr");
		fireEvent.click(within(row).getByRole("button", { name: "History" }));
		fireEvent.click(await screen.findByRole("button", { name: "Move into SAMPLEFP" }));
		return screen.findByRole("dialog", { name: /Move into another stock/ });
	}

	it("starts at the suggested stock and shows the server's preview before moving", async () => {
		const dialog = await openMove();
		expect(within(dialog).getByLabelText("Became")).toHaveValue("SAMPLEFP");
		const confirm = within(dialog).getByRole("button", { name: "Move" });
		expect(confirm).toBeDisabled();

		fireEvent.change(within(dialog).getByLabelText(/Paid later/), { target: { value: "400" } });
		fireEvent.change(within(dialog).getByLabelText("Date of the new shares"), { target: { value: "2025-06-02" } });

		expect(await within(dialog).findByText("10 SAMPLEPP → 10 SAMPLEFP", {}, { timeout: 3000 })).toBeInTheDocument();
		expect(previewMove).toHaveBeenLastCalledWith("s1", {
			intoSymbol: "SAMPLEFP",
			ratioFrom: 1,
			ratioTo: 1,
			extraPerShare: 400,
			date: "2025-06-02",
		});
		expect(within(dialog).getByText(/becomes 10 @ ₹900/)).toBeInTheDocument();

		fireEvent.click(within(dialog).getByRole("button", { name: "Move into SAMPLEFP" }));
		await waitFor(() => expect(moveStock).toHaveBeenCalledWith("s1", expect.objectContaining({ intoSymbol: "SAMPLEFP", extraPerShare: 400 })));
	});

	it("shows why the server refuses and keeps the move disabled", async () => {
		previewMove.mockRejectedValue(new Error("SAMPLEPP has sales recorded."));
		const dialog = await openMove();
		fireEvent.change(within(dialog).getByLabelText("Date of the new shares"), { target: { value: "2025-06-02" } });
		expect(await within(dialog).findByText("SAMPLEPP has sales recorded.", {}, { timeout: 3000 })).toBeInTheDocument();
		expect(within(dialog).getByRole("button", { name: "Move" })).toBeDisabled();
	});

	it("shows where a moved buy came from", async () => {
		fetchStocks.mockResolvedValue([{ ...stock, stockName: "SAMPLEFP", quantity: 10, avgPrice: 900, aliases: ["SAMPLEPP"] }]);
		fetchStockHistoryById.mockResolvedValue([
			{ ...lot, quantity: 10, avgPrice: 900, quantitySold: 0, convertedFrom: { stockName: "SAMPLEPP", quantity: 10, avgPrice: 500, extraPerShare: 400 } },
		]);
		renderWithProviders(<DashboardPage />, { preloadedState: signedIn() });
		await waitForPortfolio();
		const row = within(screen.getByRole("table")).getByText("SAMPLEFP").closest("tr");
		fireEvent.click(within(row).getByRole("button", { name: "History" }));
		expect(await screen.findByText("Moved from SAMPLEPP: 10 @ ₹500.00 + ₹400.00 paid later")).toBeInTheDocument();
	});
});
