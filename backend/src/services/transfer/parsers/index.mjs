import { FileFormatError } from "../file-format.mjs";
import * as vittnest from "./vittnest.parser.mjs";
import * as zerodha from "./zerodha.parser.mjs";

// Every parser yields CanonicalTrade[], the only shape the rest of the pipeline sees:
//   CanonicalTrade = {
//     stockName,                      normalised symbol, e.g. "INFY"
//     isin?, exchange?, instrumentKey?,
//     side: "BUY" | "SELL",
//     date: Date, quantity: number, price: number,
//     source: "VITTNEST" | "ZERODHA",
//     externalTradeId?,               the broker's own id
//     externalOrderId?,               fills of one order share this
//     isEstimatedDate?                true when the file gave a day, not a time
//   }
// A parser exports claims(content) and parse(content) -> { source, exportedAt, trades, matching }.
// A backup also returns actions (splits and bonuses) and carriesActions: true, which makes its
// splits authoritative when a stock is replaced. Broker files never list splits.
// see matching.mjs for the "exact" and "day" rules.
const PARSERS = [vittnest, zerodha];

export function parsePortfolioFile(content) {
	const parser = PARSERS.find((p) => p.claims(content));
	if (!parser) {
		throw new FileFormatError(
			"This file isn't a VittNest backup or a Zerodha tradebook. Download the tradebook from Zerodha Console as CSV, or use a backup file from Import / Export.",
		);
	}
	return parser.parse(content);
}

export { FileFormatError };
