import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
	currentSymbol,
	loadBundledSymbolChanges,
	parseSymbolChanges,
	useSymbolChanges,
} from "../../src/services/symbol-change.service.mjs";
import { instrumentMaster } from "../../src/services/instrument-master.service.mjs";

const sample = [
	"NAME OF THE COMPANY,OLD SYMBOL,NEW SYMBOL,EFFECTIVE DATE",
	"Sample Paints Limited,OLDPAINT,MIDPAINT,27-MAY-2010",
	"Sample Paints Limited,MIDPAINT,NEWPAINT,15-APR-2026",
	'"Sample Foods, Limited",FOODAPP,FOODCO,09-APR-2025',
	"Reused Symbol Ltd,REUSED,FIRST,01-JAN-2010",
	"Reused Symbol Ltd,REUSED,SECOND,01-JAN-2020",
	"Loop Ltd,LOOPA,LOOPB,01-JAN-2020",
	"Loop Ltd,LOOPB,LOOPA,02-JAN-2020",
].join("\r\n");

afterEach(() => loadBundledSymbolChanges());

describe("NSE symbol changes", () => {
	it("reads NSE's file, including quoted names and Windows line ends", () => {
		const map = parseSymbolChanges(sample);
		expect(map.get("FOODAPP")).toMatchObject({ to: "FOODCO" });
		expect(map.get("REUSED").to).toBe("SECOND");
	});

	it("follows a chain of renames to the listed symbol, and gives up on loops", () => {
		useSymbolChanges(parseSymbolChanges(sample), "test");
		const listed = new Set(["NEWPAINT", "FOODCO"]);
		expect(currentSymbol("OLDPAINT", (s) => listed.has(s))).toBe("NEWPAINT");
		expect(currentSymbol("foodapp", (s) => listed.has(s))).toBe("FOODCO");
		expect(currentSymbol("LOOPA", (s) => listed.has(s))).toBeNull();
		expect(currentSymbol("UNKNOWN", (s) => listed.has(s))).toBeNull();
	});

	it("lets the instrument list find a renamed stock that has no key or token", () => {
		useSymbolChanges(parseSymbolChanges(sample), "test");
		instrumentMaster.use([{ trading_symbol: "FOODCO", instrument_key: "NSE_EQ|INE555E01015", isin: "INE555E01015" }], "upstox");
		expect(instrumentMaster.locate({ symbol: "FOODAPP" })?.trading_symbol).toBe("FOODCO");
	});

	it("bundles a copy that knows ZOMATO became ETERNAL", () => {
		const bundled = parseSymbolChanges(fs.readFileSync(new URL("../../assets/symbolchange.csv", import.meta.url), "utf8"));
		expect(bundled.get("ZOMATO")?.to).toBe("ETERNAL");
		expect(bundled.size).toBeGreaterThan(500);
	});
});
