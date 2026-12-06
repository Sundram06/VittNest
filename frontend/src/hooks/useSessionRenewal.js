import { useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import { jwtDecode } from "jwt-decode";
import { tokenRenewed } from "../store/auth-slice";
import { renewSession } from "../util/api/auth.mjs";

// Renew at most this often, so steady use costs one small request per few minutes.
const RENEW_AFTER_MS = 5 * 60 * 1000;
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "scroll", "touchstart"];

/**
 * Keeps an active session alive. Tokens last an hour; any activity on the
 * page after a token is five minutes old trades it for a fresh one. With no
 * activity nothing is renewed, so the expiry timer in App signs the user out
 * an hour after they stopped. The server refuses renewals 12 hours after
 * sign-in, so that limit holds however active the user is.
 */
export default function useSessionRenewal() {
	const dispatch = useDispatch();
	const token = useSelector((state) => state.auth.token);

	useEffect(() => {
		if (!token) return undefined;

		let issuedAtMs;
		try {
			issuedAtMs = jwtDecode(token).iat * 1000;
		} catch {
			return undefined;
		}

		let inFlight = false;
		const onActivity = () => {
			if (inFlight || Date.now() - issuedAtMs < RENEW_AFTER_MS) return;
			inFlight = true;
			renewSession()
				.then(({ token: next }) => {
					localStorage.setItem("token", next);
					dispatch(tokenRenewed(next));
				})
				// A refusal (the 12-hour limit) or a network error leaves the
				// current token to run out on its own.
				.catch(() => {})
				.finally(() => {
					inFlight = false;
				});
		};

		ACTIVITY_EVENTS.forEach((type) => window.addEventListener(type, onActivity, { passive: true }));
		return () => ACTIVITY_EVENTS.forEach((type) => window.removeEventListener(type, onActivity));
	}, [token, dispatch]);
}
