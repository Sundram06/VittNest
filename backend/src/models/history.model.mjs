import mongoose from "mongoose";

const Schema = mongoose.Schema;

const historySchema = new Schema({
	id: Schema.ObjectId,
	quantity: Number,
	avgPrice: Number,
	age: Number,
	stockId: { type: Schema.Types.ObjectId, ref: "Stock" },
	userId: { type: Schema.Types.ObjectId, ref: "User" },
	date: { type: Date, default: Date.now },
	// Caches rebuilt from SellEvent by every ledger replay; never write them directly.
	dateSold: Date,
	quantitySold: Number,
	sellingPrice: Number,
	pnl: Number,
	// Set when a split or bonus applies to this lot. quantitySold and sellingPrice
	// are then in post-action units: quantity × splitFactor shares at avgPrice / splitFactor.
	splitFactor: Number,
	// For import dedupe and undo; manual rows omit them.
	source: { type: String, default: "MANUAL" },
	externalTradeId: String,
	externalOrderId: String,
	importBatchId: Schema.Types.ObjectId,
	isEstimatedDate: { type: Boolean, default: false },
	isin: String,
	exchange: String,
	// Set when the buy was moved here from a stock it converted into this one
	// (partly paid to fully paid, a merger): what it was before the move.
	convertedFrom: {
		type: new Schema(
			{ stockName: String, quantity: Number, avgPrice: Number, extraPerShare: Number, date: Date },
			{ _id: false },
		),
		default: undefined,
	},
});

historySchema.index({ stockId: 1, date: 1, _id: 1 });
historySchema.index(
	{ userId: 1, externalTradeId: 1 },
	{ unique: true, partialFilterExpression: { externalTradeId: { $type: "string" } } },
);

export const History =
	mongoose.models.History || mongoose.model("History", historySchema);
