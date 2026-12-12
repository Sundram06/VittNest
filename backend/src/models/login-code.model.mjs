import mongoose from "mongoose";

const Schema = mongoose.Schema;

const loginCodeSchema = new Schema({
	codeHash: { type: String, required: true, unique: true },
	userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
	// Redemption also checks the time: the TTL cleanup runs only about once a minute.
	expiresAt: { type: Date, required: true, index: { expires: 0 } },
});

export const LoginCode = mongoose.models.LoginCode || mongoose.model("LoginCode", loginCodeSchema);
