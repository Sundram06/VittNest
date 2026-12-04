import { useState, useEffect } from "react";
import { Box, Button, TextField, Alert } from "@mui/material";
import { Link, useNavigate } from "react-router-dom";
import PasswordOutlinedIcon from "@mui/icons-material/PasswordOutlined";
import AuthShell from "../component/AuthShell";
import { resetPassword } from "../util/api/auth.mjs";

export default function ResetPasswordPage() {
	const [email, setEmail] = useState("");
	const [token, setToken] = useState("");
	const [newPassword, setNewPassword] = useState("");
	const [success, setSuccess] = useState(false);
	const [error, setError] = useState("");
	const [saving, setSaving] = useState(false);
	const navigate = useNavigate();

	useEffect(() => {
		const params = new URLSearchParams(window.location.search);
		const emailParam = params.get("email");
		const tokenParam = params.get("token");
		if (emailParam) setEmail(emailParam);
		if (tokenParam) setToken(tokenParam);
	}, []);

	const linkValid = Boolean(email && token);

	const handleSubmit = async (e) => {
		e.preventDefault();
		setError("");
		setSaving(true);
		try {
			await resetPassword({ email, token, newPassword });
			setSuccess(true);
			setTimeout(() => navigate("/login"), 3000);
		} catch (err) {
			setError(err.status ? err.message : "Failed to reset password. Please try again later.");
		} finally {
			setSaving(false);
		}
	};

	return (
		<AuthShell icon={<PasswordOutlinedIcon />} title="Reset Password">
			{success ? (
				<Alert severity="success">Password reset successfully. Redirecting to login…</Alert>
			) : !linkValid ? (
				<>
					<Alert severity="error" sx={{ mb: 2 }}>
						This reset link is missing or incomplete. Request a new one.
					</Alert>
					<Button variant="contained" fullWidth onClick={() => navigate("/forgot-password")}>
						Request new link
					</Button>
				</>
			) : (
				<Box component="form" onSubmit={handleSubmit}>
					<TextField
						label="New Password"
						type="password"
						fullWidth
						required
						autoFocus
						margin="normal"
						autoComplete="new-password"
						value={newPassword}
						onChange={(e) => setNewPassword(e.target.value)}
						inputProps={{ minLength: 6 }}
						helperText="At least 6 characters"
					/>
					{error && (
						<Alert severity="error" sx={{ mt: 1, mb: 1 }}>
							{error}
						</Alert>
					)}
					<Button type="submit" variant="contained" color="primary" fullWidth sx={{ mt: 3 }} disabled={saving}>
						{saving ? "Saving…" : "Reset Password"}
					</Button>
				</Box>
			)}
			<Box mt={2} textAlign="center">
				<Link to="/login" style={{ color: "inherit", fontSize: "0.9rem", opacity: 0.8 }}>
					Back to Login
				</Link>
			</Box>
		</AuthShell>
	);
}
