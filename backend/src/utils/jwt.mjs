import jwt from "jsonwebtoken";
import { SESSION_IDLE_SECONDS, SESSION_MAX_SECONDS } from "../config/constants.mjs";
import { env } from "../config/env.mjs";

// Pinned so a token signed with any other algorithm is rejected outright.
const ALGORITHM = "HS256";

export const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * Signs a session token. `ver` must match the user's tokenVersion for the
 * token to stay valid. `sst` is when the session began (sign-in); it is kept
 * across renewals, and no token outlives `sst` plus the session maximum.
 */
export const signAuthToken = ({ userId, tokenVersion = 0, sessionStart = nowSeconds() }) => {
	const exp = Math.min(nowSeconds() + SESSION_IDLE_SECONDS, sessionStart + SESSION_MAX_SECONDS);
	return jwt.sign({ userId: String(userId), ver: tokenVersion, sst: sessionStart, exp }, env.JWT_SECRET, {
		algorithm: ALGORITHM,
	});
};

/** Returns the token's payload, or throws when it is malformed, expired or signed differently. */
export const verifyAuthToken = (token) => jwt.verify(token, env.JWT_SECRET, { algorithms: [ALGORITHM] });
