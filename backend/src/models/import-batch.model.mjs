import mongoose from "mongoose";

const Schema = mongoose.Schema;

// `before` lets undo put a stock back; `fingerprintAfter` lets undo refuse when
// the user has changed that stock since.
const entrySchema = new Schema(
	{
		stockId: { type: Schema.Types.ObjectId, required: true },
		stockName: { type: String, required: true },
		// deleted: removed by a replace-all import because the file didn't list it.
		action: { type: String, enum: ["created", "merged", "replaced", "deleted"], required: true },
		// { stock, lots, events } as raw documents, so undo restores the original _ids.
		before: { type: Schema.Types.Mixed, default: null },
		fingerprintAfter: { type: String, required: true },
		lotsAdded: { type: Number, default: 0 },
		sellsAdded: { type: Number, default: 0 },
		tradesCorrected: { type: Number, default: 0 },
	},
	{ _id: false },
);

const importBatchSchema = new Schema(
	{
		userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
		source: { type: String, required: true },
		fileName: { type: String, default: "" },
		fileHash: { type: String, required: true },
		status: { type: String, enum: ["COMMITTED", "UNDONE"], default: "COMMITTED" },
		replaceAll: { type: Boolean, default: false },
		entries: { type: [entrySchema], default: [] },
		undoneAt: Date,
	},
	{ timestamps: true },
);

importBatchSchema.index({ userId: 1, createdAt: -1 });
importBatchSchema.index({ userId: 1, fileHash: 1 });

export const ImportBatch =
	mongoose.models.ImportBatch || mongoose.model("ImportBatch", importBatchSchema);
