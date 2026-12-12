import { beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen, signedIn, within } from "./render.jsx";

const previewImport = vi.fn();
vi.mock("../util/api/transfer.mjs", () => ({
	previewImport: (...a) => previewImport(...a),
	commitImport: vi.fn(),
	listImports: vi.fn(async () => []),
	undoImport: vi.fn(),
}));
vi.mock("../util/api/market.mjs", () => ({ searchInstruments: vi.fn(async () => []) }));

const ImportPage = (await import("../pages/ImportPage")).default;

const missingBuy = {
	fileName: "equity.csv, ipo.csv",
	source: "ZERODHA",
	exportedAt: null,
	alreadyImported: null,
	skipped: null,
	untouched: [],
	stocks: [
		{
			stockName: "SAMPLEIPO",
			exists: false,
			status: "invalid",
			file: { lots: 0, sells: 1 },
			duplicates: { lots: 0, sells: 0 },
			adds: { lots: 0, sells: 1 },
			corrections: [],
			before: null,
			defaultChoice: "keep",
			options: {
				keep: { ok: true, after: null },
				merge: { ok: false, reason: "There is no buy before the sale of 12 on 2025-03-18. Shares from an IPO allotment, bonus, split or transfer are not in a broker tradebook: add that report too, or add the buy by hand.", missing: { before: "2025-03-18", quantity: 12 } },
				replace: { ok: false, reason: "same", missing: { before: "2025-03-18", quantity: 12 } },
			},
		},
	],
};

const csv = (name) => new File(["symbol,isin,trade_date\n"], name, { type: "text/csv" });

describe("import page", () => {
	beforeEach(() => previewImport.mockReset());

	it("sends every chosen file in one preview and offers to add a missing buy", async () => {
		previewImport.mockResolvedValue(missingBuy);
		const user = userEvent.setup();
		const { container } = renderWithProviders(<ImportPage />, { route: "/import", preloadedState: signedIn() });

		await user.upload(container.querySelector("#import-file"), [csv("equity.csv"), csv("ipo.csv")]);

		expect(previewImport).toHaveBeenCalledTimes(1);
		expect(previewImport.mock.calls[0][0].files.map((f) => f.fileName)).toEqual(["equity.csv", "ipo.csv"]);
		expect(await screen.findByText(/no buy before the sale of 12 on 2025-03-18/)).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Add the buy" }));

		const dialog = await screen.findByRole("dialog");
		expect(within(dialog).getByText(/Add the 12 SAMPLEIPO shares you received before 2025-03-18/)).toBeInTheDocument();
		expect(within(dialog).getByLabelText("Quantity")).toHaveValue(12);
		expect(within(dialog).getByLabelText(/Stock Name/)).toHaveValue("SAMPLEIPO");
	});

	it("tells people to add the IPO report alongside the tradebook", () => {
		renderWithProviders(<ImportPage />, { route: "/import", preloadedState: signedIn() });
		expect(screen.getByText(/IPO allotments in a separate report/)).toBeInTheDocument();
	});
});
