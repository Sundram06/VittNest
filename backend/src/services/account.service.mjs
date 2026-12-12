import { User } from "../models/index.mjs";
import { withTransaction } from "./ledger.service.mjs";

// The cascade to stocks, lots and sell events lives on the User model, so every path that deletes users gets it.
export async function deleteUserAccount(userId) {
	return withTransaction(async (session) => {
		const deleted = await User.findOneAndDelete({ _id: userId }, { session });
		return Boolean(deleted);
	});
}
