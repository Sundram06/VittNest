import { clearTokenExpiryTimer, isTokenValid } from "./session.mjs";
import { apiFetch, apiJson } from "./request.mjs";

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
	// Revokes copies of the token server-side; local sign-out must not depend on it succeeding.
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

export const fetchMe = () => apiJson("/api/me", { fallback: "Unable to load your account" });

// Fails once the 12-hour session limit is reached.
export const renewSession = () =>
	apiJson("/api/auth/renew", { method: "POST", fallback: "Unable to renew your session" });
