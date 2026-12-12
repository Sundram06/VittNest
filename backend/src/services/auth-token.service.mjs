import { SESSION_MAX_SECONDS } from "../config/constants.mjs";
import { User } from "../models/index.mjs";
import { nowSeconds, signAuthToken, verifyAuthToken } from "../utils/jwt.mjs";

// Refused below this: the next renewal would hit the session maximum anyway.
const MIN_RENEWAL_SECONDS = 60;

export const issueAuthToken = (user) =>
	signAuthToken({ userId: user._id, tokenVersion: user.tokenVersion ?? 0 });

// Older tokens may lack `ver` (treated as 0, valid until the first revocation)
// or `sst` (the issue time is used as the session start).
export const resolveAuthToken = async (token) => {
	let payload;
	try {
		payload = verifyAuthToken(token);
	} catch {
		return null;
	}

	const user = await User.findById(payload.userId).select("tokenVersion").lean().catch(() => null);
	if (!user || (user.tokenVersion ?? 0) !== (payload.ver ?? 0)) return null;
	return { userId: String(user._id), sessionStart: payload.sst ?? payload.iat };
};

export const renewAuthToken = async ({ userId, sessionStart }) => {
	if (sessionStart + SESSION_MAX_SECONDS - nowSeconds() < MIN_RENEWAL_SECONDS) return null;
	const user = await User.findById(userId).select("tokenVersion").lean();
	if (!user) return null;
	return signAuthToken({ userId, tokenVersion: user.tokenVersion ?? 0, sessionStart });
};

export const revokeAuthTokens = (userId) => User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
