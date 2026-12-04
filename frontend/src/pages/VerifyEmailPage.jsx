import { useState, useEffect, useRef } from "react";
import { Box, Button, Typography, Alert, CircularProgress } from "@mui/material";
import { Link, useNavigate } from "react-router-dom";
import MarkEmailReadOutlinedIcon from "@mui/icons-material/MarkEmailReadOutlined";
import AuthShell from "../component/AuthShell";
import { resendVerification, verifyEmail } from "../util/api/auth.mjs";

export default function VerifyEmailPage() {
	const [status, setStatus] = useState("loading"); // loading | success | invalid | resend_form
	const [message, setMessage] = useState("");
	const [resendEmail, setResendEmail] = useState("");
	const [resendStatus, setResendStatus] = useState(""); // "" | sending | sent | error
	const [resendError, setResendError] = useState("");
	const navigate = useNavigate();
	const verification = useRef(null);

	useEffect(() => {
		const params = new URLSearchParams(window.location.search);
		const token = params.get("token");
		const email = params.get("email");
		const resend = params.get("resend");

		if (resend === "1") {
			setResendEmail(email || "");
			setStatus("resend_form");
			return;
		}

		if (!token || !email) {
			setStatus("invalid");
			setMessage("Invalid verification link.");
			return;
		}

		// A link works once. StrictMode runs this effect twice, and a second
		// request would be refused and overwrite the success, so every run waits
		// on the same request. No cleanup flag: it would silence the only request.
		verification.current ??= verifyEmail({ token, email });
		verification.current.then(
			() => setStatus("success"),
			(err) => {
				if (err.code === "INVALID_TOKEN") {
					setResendEmail(email);
					setStatus("expired");
					setMessage(err.message || "This verification link has expired.");
				} else {
					setStatus("invalid");
					setMessage(err.status ? err.message : "Something went wrong. Please try again.");
				}
			},
		);
	}, []);

	const handleResend = async () => {
		setResendStatus("sending");
		setResendError("");
		try {
			await resendVerification(resendEmail);
			setResendStatus("sent");
		} catch (err) {
			setResendError(err.status ? err.message : "Failed to resend. Please try again.");
			setResendStatus("error");
		}
	};

	return (
		<AuthShell icon={<MarkEmailReadOutlinedIcon />}>
			{status === "loading" && (
				<Box textAlign="center">
					<CircularProgress sx={{ mb: 2 }} />
					<Typography>Verifying your email…</Typography>
				</Box>
			)}

			{status === "success" && (
				<>
					<Typography variant="h5" fontWeight="bold" textAlign="center" gutterBottom>
						Email verified
					</Typography>
					<Alert severity="success" sx={{ mb: 3 }}>
						Your email has been verified. You can now log in.
					</Alert>
					<Button variant="contained" fullWidth onClick={() => navigate("/login")}>
						Go to Login
					</Button>
				</>
			)}

			{(status === "expired" || status === "invalid") && (
				<>
					<Typography variant="h5" fontWeight="bold" textAlign="center" gutterBottom>
						{status === "expired" ? "Link expired" : "Invalid link"}
					</Typography>
					<Alert severity="error" sx={{ mb: 3 }}>
						{message}
					</Alert>
					{status === "expired" && (
						resendStatus === "sent" ? (
							<Alert severity="success">
								A new verification link has been sent to <strong>{resendEmail}</strong>.
							</Alert>
						) : (
							<>
								{resendError && <Alert severity="error" sx={{ mb: 2 }}>{resendError}</Alert>}
								<Button
									variant="contained"
									fullWidth
									disabled={resendStatus === "sending"}
									onClick={handleResend}
								>
									{resendStatus === "sending" ? "Sending…" : "Resend verification email"}
								</Button>
							</>
						)
					)}
					<Box mt={2} textAlign="center">
						<Link to="/login" style={{ color: "inherit", fontSize: "0.9rem", opacity: 0.8 }}>
							Back to Login
						</Link>
					</Box>
				</>
			)}

			{status === "resend_form" && (
				<>
					<Typography variant="h5" fontWeight="bold" textAlign="center" gutterBottom>
						Resend verification
					</Typography>
					{resendStatus === "sent" ? (
						<Alert severity="success">
							A new verification link has been sent to <strong>{resendEmail}</strong>.
						</Alert>
					) : (
						<>
							<Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
								We&apos;ll send a new verification link to <strong>{resendEmail}</strong>.
							</Typography>
							{resendError && <Alert severity="error" sx={{ mb: 2 }}>{resendError}</Alert>}
							<Button
								variant="contained"
								fullWidth
								disabled={resendStatus === "sending"}
								onClick={handleResend}
							>
								{resendStatus === "sending" ? "Sending…" : "Send new link"}
							</Button>
						</>
					)}
					<Box mt={2} textAlign="center">
						<Link to="/login" style={{ color: "inherit", fontSize: "0.9rem", opacity: 0.8 }}>
							Back to Login
						</Link>
					</Box>
				</>
			)}
		</AuthShell>
	);
}
