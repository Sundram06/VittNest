import { useDispatch, useSelector } from "react-redux";
import { login, setAuthLoading } from "../store/auth-slice";
import { expireSession } from "../util/api/session.mjs";
import { fetchMe } from "../util/api/auth.mjs";
import { useEffect, useRef } from "react";

export default function useHydrateAuth() {
	const dispatch = useDispatch();
	const user = useSelector((s) => s.auth.user);
	const token = localStorage.getItem("token");
	const hasFetched = useRef(false);

	useEffect(() => {
		if (!user && token && !hasFetched.current) {
			dispatch(setAuthLoading(true));
			hasFetched.current = true;
			fetchMe().then(
				(me) => dispatch(login({ user: me, token })),
				(err) => {
					// The server rejected the token itself, or the account is
					// gone. That is a real dead session, so end it.
					if (err.status === 401 || err.status === 403 || err.status === 404) {
						expireSession();
						return;
					}

					// Anything else (5xx, proxy error, offline) is not proof the
					// token is bad. Keep it and allow a retry rather than logging
					// a valid user out. A token that was already expired locally
					// has been cleared by the request helper before this runs.
					hasFetched.current = false;
					dispatch(setAuthLoading(false));
				},
			);
		} else if (!token) {
			dispatch(setAuthLoading(false));
		}
	}, [user, token, dispatch]);
}
