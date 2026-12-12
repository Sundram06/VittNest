import jwt from "jsonwebtoken";
import { SESSION_IDLE_SECONDS, SESSION_MAX_SECONDS } from "../config/constants.mjs";
import { env } from "../config/env.mjs";

// Pinned so a token signed with any other algorithm is rejected outright.
const ALGORITHM = "HS256";

export const nowSeconds = () => Math.floor(Date.now() / 1000);

// `ver` must match the user's tokenVersion. `sst` (sign-in time) is kept across
// renewals, so no token outlives it plus the session maximum.
export const signAuthToken = ({ userId, tokenVersion = 0, sessionStart = nowSeconds() }) => {
	const exp = Math.min(nowSeconds() + SESSION_IDLE_SECONDS, sessionStart + SESSION_MAX_SECONDS);
	return jwt.sign({ userId: String(userId), ver: tokenVersion, sst: sessionStart, exp }, env.JWT_SECRET, {
		algorithm: ALGORITHM,
	});
};

export const verifyAuthToken = (token) => jwt.verify(token, env.JWT_SECRET, { algorithms: [ALGORITHM] });
