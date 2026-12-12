import { useCallback } from "react";
import { useDispatch } from "react-redux";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { login } from "../store/auth-slice";
import { preloadDashboard } from "../util/preloadDashboard.mjs";

export default function useCompleteSignIn() {
	const dispatch = useDispatch();
	const navigate = useNavigate();
	const queryClient = useQueryClient();

	return useCallback(
		({ user, token }) => {
			localStorage.setItem("token", token);
			localStorage.setItem("sessionActive", "active");
			dispatch(login({ user, token }));
			preloadDashboard(queryClient);
			navigate("/dashboard", { replace: true });
		},
		[dispatch, navigate, queryClient],
	);
}
