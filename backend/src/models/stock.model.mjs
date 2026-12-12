import mongoose from "mongoose";

const Schema = mongoose.Schema;

const stockSchema = new Schema({
	id: Schema.ObjectId,
	stockName: String,
	instrumentKey: { type: String }, // "NSE_EQ|<ISIN>"; missing on older stocks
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
