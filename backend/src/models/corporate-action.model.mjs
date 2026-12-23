import mongoose from "mongoose";

const Schema = mongoose.Schema;

// A split or bonus the user confirmed. Holdings dated before exDate become
// quantity × ratioTo / ratioFrom at price × ratioFrom / ratioTo; trades on or
// after exDate are already in post-action units. The ledger replay applies it;
// History and SellEvent rows stay as entered.
const corporateActionSchema = new Schema(
	{
		userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
		stockId: { type: Schema.Types.ObjectId, ref: "Stock", required: true },
		type: { type: String, enum: ["SPLIT", "BONUS"], required: true },
		exDate: { type: Date, required: true },
		ratioFrom: { type: Number, required: true, min: 1 },
		ratioTo: { type: Number, required: true, min: 1 },
	},
	{ timestamps: true },
);

corporateActionSchema.index({ stockId: 1, exDate: 1 });

export const CorporateAction =
	mongoose.models.CorporateAction || mongoose.model("CorporateAction", corporateActionSchema);
