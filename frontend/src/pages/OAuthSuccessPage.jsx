import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import FullPageLoader from "../component/FullPageLoader";
import useCompleteSignIn from "../hooks/useCompleteSignIn";
import { exchangeGoogleCode } from "../util/api/auth.mjs";
import { preloadDashboardCode } from "../util/preloadDashboard.mjs";

// Nothing from the URL is trusted: the one-time #code becomes a session only once the backend
// accepts it. Every exit navigates with replace so the code never stays in history.
export default function OAuthSuccessPage() {
	const navigate = useNavigate();
	const completeSignIn = useCompleteSignIn();
	// Effects run twice in development; the code is single-use.
	const started = useRef(false);

	useEffect(() => {
		if (started.current) return;
		started.current = true;
		// No token yet, but the dashboard's code can download during the exchange.
		preloadDashboardCode();

		const failSignIn = () => navigate("/login?error=google", { replace: true });
		const code = new URLSearchParams(window.location.hash.slice(1)).get("code");
		if (!code) {
			failSignIn();
			return;
		}
		exchangeGoogleCode(code).then(completeSignIn, failSignIn);
	}, [completeSignIn, navigate]);

	return <FullPageLoader title="Signing you in with Google" detail="Loading your portfolio…" />;
}
