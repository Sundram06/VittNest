import { useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import { jwtDecode } from "jwt-decode";
import { tokenRenewed } from "../store/auth-slice";
import { renewSession } from "../util/api/auth.mjs";

const RENEW_AFTER_MS = 5 * 60 * 1000;
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "scroll", "touchstart"];

// Tokens last an hour. Activity renews them, so an idle user is signed out an hour
// after they stopped; the server refuses renewals 12 hours after sign-in.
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
				// On refusal or network error the current token runs out on its own.
				.catch(() => {})
				.finally(() => {
					inFlight = false;
				});
		};

		ACTIVITY_EVENTS.forEach((type) => window.addEventListener(type, onActivity, { passive: true }));
		return () => ACTIVITY_EVENTS.forEach((type) => window.removeEventListener(type, onActivity));
	}, [token, dispatch]);
}
