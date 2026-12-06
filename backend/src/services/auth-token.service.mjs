import { SESSION_MAX_SECONDS } from "../config/constants.mjs";
import { User } from "../models/index.mjs";
import { nowSeconds, signAuthToken, verifyAuthToken } from "../utils/jwt.mjs";

// A renewal that would leave less than this before the session maximum is
// refused: the next one would be refused anyway.
const MIN_RENEWAL_SECONDS = 60;

export const issueAuthToken = (user) =>
	signAuthToken({ userId: user._id, tokenVersion: user.tokenVersion ?? 0 });

/**
 * Resolves a session token to `{ userId, sessionStart }`. Returns null when
 * the token is malformed, expired, signed differently, or revoked by a later
 * logout or password reset. Tokens issued before tokenVersion existed carry
 * no `ver` and stay valid until the user's first revocation; tokens issued
 * before session starts were recorded use their issue time.
 */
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

/** A fresh token for the same session, or null once the session maximum is reached. */
export const renewAuthToken = async ({ userId, sessionStart }) => {
	if (sessionStart + SESSION_MAX_SECONDS - nowSeconds() < MIN_RENEWAL_SECONDS) return null;
	const user = await User.findById(userId).select("tokenVersion").lean();
	if (!user) return null;
	return signAuthToken({ userId, tokenVersion: user.tokenVersion ?? 0, sessionStart });
};

/** Invalidates every token issued to the user so far. */
export const revokeAuthTokens = (userId) => User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
