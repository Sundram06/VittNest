import { clearTokenExpiryTimer, isTokenValid } from "./session.mjs";
import { apiFetch, apiJson } from "./request.mjs";

// Registering and signing in happen before there is a token, hence auth: false.
export const addUser = (registerData) =>
	apiJson("/register", { method: "POST", body: registerData, auth: false, fallback: "Unable to register user" });

export const loginUser = (loginData) =>
	apiJson("/login", { method: "POST", body: loginData, auth: false, fallback: "Unable to login" });

export const requestPasswordReset = (email) =>
	apiJson("/api/forgot-password", {
		method: "POST",
		body: { email },
		auth: false,
		fallback: "Failed to send reset email. Please try again later.",
	});

export const resetPassword = ({ email, token, newPassword }) =>
	apiJson("/api/reset-password", {
		method: "POST",
		body: { email, token, newPassword },
		auth: false,
		fallback: "Failed to reset password. The link may have expired.",
	});

/** Trades the one-time code from the Google redirect for `{ user, token }`. */
export const exchangeGoogleCode = (code) =>
	apiJson("/api/auth/google/exchange", {
		method: "POST",
		body: { code },
		auth: false,
		fallback: "Google sign-in failed",
	});

export const verifyEmail = ({ email, token }) =>
	apiJson("/api/verify-email", {
		method: "POST",
		body: { email, token },
		auth: false,
		fallback: "Verification failed.",
	});

export const resendVerification = (email) =>
	apiJson("/api/resend-verification", {
		method: "POST",
		body: { email },
		auth: false,
		fallback: "Failed to resend. Please try again.",
	});

export async function logoutUser() {
	// Revokes the token on the server too, so a copy of it stops working. Signing
	// out locally must not depend on that request succeeding.
	if (isTokenValid(localStorage.getItem("token"))) {
		try {
			await apiFetch("/logout", { method: "POST" });
		} catch {
			// Server unreachable: the token still expires on its own.
		}
	}
	localStorage.removeItem("token");
	clearTokenExpiryTimer();
}

/** The signed-in user for the stored token. */
export const fetchMe = () => apiJson("/api/me", { fallback: "Unable to load your account" });

/** Swaps the current token for a fresh one in the same session. Fails once the session limit is reached. */
export const renewSession = () =>
	apiJson("/api/auth/renew", { method: "POST", fallback: "Unable to renew your session" });
