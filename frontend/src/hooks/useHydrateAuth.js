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
					if (err.status === 401 || err.status === 403 || err.status === 404) {
						expireSession();
						return;
					}

					// A 5xx, proxy error or being offline is no proof the token is bad,
					// so keep it and allow a retry rather than logging a valid user out.
					hasFetched.current = false;
					dispatch(setAuthLoading(false));
				},
			);
		} else if (!token) {
			dispatch(setAuthLoading(false));
		}
	}, [user, token, dispatch]);
}
