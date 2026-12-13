import { afterEach, describe, expect, it } from "vitest";
import { companyCode, instrumentMaster, toBseOnlyList, toEquityList } from "../../src/services/instrument-master.service.mjs";
import { subscriptionService } from "../../src/services/subscription.service.mjs";

const OLD_KEY = "NSE_EQ|INE814H01011";
const NEW_KEY = "NSE_EQ|INE814H01029";

const current = [
	{ trading_symbol: "ADANIPOWER", instrument_key: NEW_KEY, isin: "INE814H01029", exchange_token: "17388", exchange: "NSE" },
	{ trading_symbol: "TMPV", instrument_key: "NSE_EQ|INE155A01022", isin: "INE155A01022", exchange_token: "3456", exchange: "NSE" },
	{ trading_symbol: "GATECH", instrument_key: "NSE_EQ|INE224E01028", isin: "INE224E01028", exchange_token: "1", exchange: "NSE" },
	{ trading_symbol: "GATECHDVR", instrument_key: "NSE_EQ|INE224E01036", isin: "INE224E01036", exchange_token: "2", exchange: "NSE" },
];
const snapshot = [{ trading_symbol: "ADANIPOWER", instrument_key: OLD_KEY, isin: "INE814H01011", exchange: "NSE" }];

afterEach(() => instrumentMaster.use(snapshot, "bundled"));

describe("instrument list", () => {
	it("keeps only cash equity from Upstox's full exchange file", () => {
		const list = toEquityList([
			{ segment: "NSE_EQ", trading_symbol: "ADANIPOWER", instrument_key: NEW_KEY, isin: "INE814H01029", exchange_token: 17388, name: "ADANI POWER LTD" },
			{ segment: "NSE_FO", trading_symbol: "ADANIPOWER25OCTFUT", instrument_key: "NSE_FO|123" },
			{ segment: "NSE_INDEX", trading_symbol: "NIFTY 50", instrument_key: "NSE_INDEX|Nifty 50" },
		]);

		expect(list).toEqual([
			{ trading_symbol: "ADANIPOWER", instrument_key: NEW_KEY, isin: "INE814H01029", exchange_token: "17388", name: "ADANI POWER LTD", exchange: "NSE" },
		]);
	});
});

describe("choosing the key to price a stock with", () => {
	it("uses Upstox's current key for a symbol with nothing stored", () => {
		instrumentMaster.use(current, "upstox");
		expect(subscriptionService.resolveKey("ADANIPOWER", undefined)).toBe(NEW_KEY);
	});

	it("replaces a stored key that Upstox no longer prices", () => {
		instrumentMaster.use(current, "upstox");
		expect(subscriptionService.resolveKey("ADANIPOWER", OLD_KEY)).toBe(NEW_KEY);
	});

	it("keeps a stored key that is still current", () => {
		instrumentMaster.use(current, "upstox");
		expect(subscriptionService.resolveKey("ADANIPOWER", NEW_KEY)).toBe(NEW_KEY);
	});

	it("keeps the stored key when only the bundled snapshot is available", () => {
		// The snapshot is older than most stored keys, so it must not overrule them.
		instrumentMaster.use(snapshot, "bundled");
		expect(subscriptionService.resolveKey("ADANIPOWER", NEW_KEY)).toBe(NEW_KEY);
	});

	it("keeps an unknown stored key rather than dropping the stock", () => {
		instrumentMaster.use(current, "upstox");
		expect(subscriptionService.resolveKey("SOMEDELISTED", "NSE_EQ|INE000000000")).toBe("NSE_EQ|INE000000000");
	});
});

describe("identifying a stock", () => {
	it("reads the issuer and share type from an ISIN", () => {
		expect(companyCode("INE814H01011")).toBe("814H01");
		expect(companyCode("INE814H01029")).toBe("814H01");
		expect(companyCode("INF174KA1ZD3")).toBeNull();
		expect(companyCode(undefined)).toBeNull();
	});

	it("finds a renamed stock by its NSE token", () => {
		instrumentMaster.use(current, "upstox");
		expect(instrumentMaster.locate({ token: "3456", symbol: "TATAMOTORS" })?.trading_symbol).toBe("TMPV");
		expect(subscriptionService.resolveKey("TATAMOTORS", undefined, "3456")).toBe("NSE_EQ|INE155A01022");
	});

	it("finds a split stock by its issuer when no token is stored", () => {
		instrumentMaster.use(current, "upstox");
		expect(instrumentMaster.locate({ key: OLD_KEY, symbol: "SOMETHINGELSE" })?.instrument_key).toBe(NEW_KEY);
	});

	it("does not guess between two live shares of one issuer", () => {
		instrumentMaster.use(current, "upstox");
		expect(instrumentMaster.locate({ key: "NSE_EQ|INE224E01010" })).toBeNull();
	});

	it("gives a new stock the current key and token, but only from the live list", () => {
		instrumentMaster.use(current, "upstox");
		expect(instrumentMaster.identityFor({ key: OLD_KEY, symbol: "ADANIPOWER" })).toEqual({
			instrumentKey: NEW_KEY,
			exchangeToken: "17388",
		});
		instrumentMaster.use(snapshot, "bundled");
		expect(instrumentMaster.identityFor({ key: OLD_KEY, symbol: "ADANIPOWER" })).toEqual({ instrumentKey: OLD_KEY });
	});
});

describe("shares listed only on BSE", () => {
	const bseRows = [
		{ segment: "BSE_EQ", trading_symbol: "BSEONLY", instrument_key: "BSE_EQ|INE447A01015", isin: "INE447A01015", exchange_token: 500028, name: "SAMPLE PROJECTS" },
		{ segment: "BSE_EQ", trading_symbol: "ADANIPOWER", instrument_key: "BSE_EQ|INE814H01029", isin: "INE814H01029", exchange_token: 533096 },
		{ segment: "BSE_EQ", trading_symbol: "SOMEBOND", instrument_key: "BSE_EQ|INE123A07019", isin: "INE123A07019", exchange_token: 1 },
	];

	it("keeps only company shares that NSE does not list", () => {
		const list = toBseOnlyList(bseRows, new Set(["INE814H01029"]));
		expect(list).toEqual([
			{ trading_symbol: "BSEONLY", instrument_key: "BSE_EQ|INE447A01015", isin: "INE447A01015", exchange_token: "500028", name: "SAMPLE PROJECTS", exchange: "BSE" },
		]);
	});

	it("never mistakes a BSE scrip code for an NSE token, and prefers NSE for a shared symbol", () => {
		const bse = toBseOnlyList(bseRows, new Set(["INE814H01029"]));
		const clash = { trading_symbol: "STEADY", instrument_key: "NSE_EQ|INE333C01011", isin: "INE333C01011", exchange_token: "500028", exchange: "NSE" };
		instrumentMaster.use([...current, clash, ...bse, { ...bse[0], trading_symbol: "ADANIPOWER", instrument_key: "BSE_EQ|INE000X01011", isin: "INE000X01011", exchange_token: "599999" }], "upstox");

		expect(instrumentMaster.locate({ token: "500028" })?.trading_symbol).toBe("STEADY");
		expect(instrumentMaster.locate({ token: "500028", exchange: "BSE" })?.trading_symbol).toBe("BSEONLY");
		expect(instrumentMaster.locate({ symbol: "ADANIPOWER" })?.exchange).toBe("NSE");
		expect(instrumentMaster.identityFor({ symbol: "BSEONLY" })).toEqual({
			instrumentKey: "BSE_EQ|INE447A01015",
			exchangeToken: "500028",
			exchange: "BSE",
		});
	});
});
