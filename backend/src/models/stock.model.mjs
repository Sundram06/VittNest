import mongoose from "mongoose";

const Schema = mongoose.Schema;

const stockSchema = new Schema({
	id: Schema.ObjectId,
	stockName: String,
	instrumentKey: { type: String }, // "NSE_EQ|<ISIN>"; missing on older stocks
	// NSE's token for the share. Unlike the ISIN and the symbol it survives
	// splits and renames, so the daily instrument sync matches stocks by it.
	exchangeToken: { type: String },
	// "BSE" for a share NSE does not list; then exchangeToken is the BSE scrip
	// code. Unset means NSE.
	exchange: { type: String, enum: ["BSE"] },
	// Earlier symbols of a renamed stock, so files using the old name still match it.
	aliases: { type: [String], default: undefined },
	// Set when the ISIN moved to a newer one of the same issuer, which almost
	// always means a split. Adds and sales wait until the user records the split
	// or says there was none.
	// The ISIN the holding's quantities are known to be in: set by the sync when
	// nothing needed asking, and when the user answers a flag. A later ISIN of the
	// same issuer is compared against it.
	isinConfirmed: { type: String },
	// Set while Upstox no longer lists the stock (delisted, merged or converted), so
	// the app can say why it has no price. convertedTo names the company's live
	// share when these were its partly-paid shares.
	unlisted: {
		type: new Schema({ since: Date, convertedTo: String }, { _id: false }),
		default: undefined,
	},
	// Set by the daily price check when a held purchase is far above Upstox's
	// split-adjusted price for its day: a split or bonus may be missing. Only a
	// hint; nothing is blocked. priceHintDismissed holds the hint the user waved off.
	priceHint: {
		type: new Schema(
			{
				ratioFrom: Number,
				ratioTo: Number,
				lotDate: String,
				paid: Number,
				adjusted: Number,
				fitsFrom: String,
				checkedAt: Date,
			},
			{ _id: false },
		),
		default: undefined,
	},
	priceHintDismissed: { type: String },
	isinChange: {
		type: new Schema(
			{ fromIsin: String, toIsin: String, detectedAt: Date },
			{ _id: false },
		),
		default: undefined,
	},
	quantity: Number,
	avgPrice: Number,
	totalCostOfStock: Number,
	userId: { type: Schema.Types.ObjectId, ref: "User" },
});

// Stops concurrent adds or imports from splitting one symbol's lots across two
// ledgers. Existing duplicates must be merged first (npm run merge:duplicate-stocks)
// or the index build fails.
stockSchema.index({ userId: 1, stockName: 1 }, { unique: true });

export const Stock = mongoose.models.Stock || mongoose.model("Stock", stockSchema);
