import { jwtDecode } from "jwt-decode";
import { logout } from "../../store/auth-slice";
import store from "../../store/store.js";

let tokenExpiryTimerId = null;
let scheduledToken = null;

// Must match the backend's SESSION_MAX_SECONDS.
const SESSION_MAX_SECONDS = 12 * 60 * 60;

const END_MESSAGES = {
	invalid: "Invalid session. Please login again.",
	idle: "You were signed out after an hour without activity. Please sign in again.",
	limit: "Sessions last up to 12 hours. Please sign in again.",
	expired: "Session expired. Please login again.",
};

/** Why a token's expiry ends the session: the 12-hour limit, or an hour without activity. */
const expiryReason = (token) => {
	const { exp, sst } = jwtDecode(token);
	if (!sst) return "expired";
	return exp >= sst + SESSION_MAX_SECONDS - 60 ? "limit" : "idle";
};

// Only call when the session is really over, never as part of a "do we have a token?" check.
export const expireSession = (reason = "expired") => {
	localStorage.removeItem("token");
	sessionStorage.setItem("sessionExpired", "1");
	store.dispatch(
		logout({
			message: END_MESSAGES[reason] ?? END_MESSAGES.expired,
			sessionActive: "expired",
		}),
	);
};

export const clearTokenExpiryTimer = () => {
	if (tokenExpiryTimerId) {
		clearTimeout(tokenExpiryTimerId);
		tokenExpiryTimerId = null;
	}
	scheduledToken = null;
};

// No side effects, so it is safe on every request; callers decide which status ends the session.
export const getTokenStatus = (token) => {
	if (!token) return "missing";
	try {
		const { exp } = jwtDecode(token);
		return exp - Math.floor(Date.now() / 1000) <= 0 ? "expired" : "valid";
	} catch {
		return "invalid";
	}
};

export const isTokenValid = (token) => getTokenStatus(token) === "valid";

export const scheduleTokenExpiryTimer = (token) => {
	if (!isTokenValid(token)) {
		clearTokenExpiryTimer();
		return false;
	}

	if (scheduledToken === token && tokenExpiryTimerId) {
		return true;
	}

	const { exp } = jwtDecode(token);
	const timeUntillExpiry = exp - Math.floor(Date.now() / 1000);

	clearTokenExpiryTimer();
	scheduledToken = token;
	const reason = expiryReason(token);
	tokenExpiryTimerId = setTimeout(
		() => {
			expireSession(reason);
			clearTokenExpiryTimer();
		},
		Math.max(0, timeUntillExpiry * 1000),
	);

	return true;
};

export const getValidTokenOrThrow = () => {
	const token = localStorage.getItem("token");
	const status = getTokenStatus(token);

	if (status === "valid") return token;

	// A missing token must not log the user out: a request can race a sign-in or
	// an empty storage read. The route guards handle the redirect.
	if (status !== "missing") expireSession(status);

	throw new Error("Session expired. Please login again.");
};
