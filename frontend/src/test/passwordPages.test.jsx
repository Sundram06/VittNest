import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "./render.jsx";
import ForgotPasswordPage from "../pages/ForgotPasswordPage";
import ResetPasswordPage from "../pages/ResetPasswordPage";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let fetchMock;
beforeEach(() => {
	localStorage.clear();
	fetchMock = vi.fn();
	vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
	vi.unstubAllGlobals();
	window.history.replaceState(null, "", "/");
});

describe("forgot password page", () => {
	const submit = async () => {
		await userEvent.type(screen.getByLabelText(/email/i), "a@example.com");
		await userEvent.click(screen.getByRole("button", { name: "Send Reset Link" }));
	};

	it("sends one request however often the button is pressed", async () => {
		let answer;
		fetchMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
		renderWithProviders(<ForgotPasswordPage />, { route: "/forgot-password" });

		await submit();
		expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();
		await userEvent.type(screen.getByLabelText(/email/i), "{Enter}");

		answer(json(200, { message: "sent" }));
		expect(await screen.findByText(/a password reset link has been sent/)).toBeInTheDocument();
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toMatch(/\/api\/forgot-password$/);
		expect(JSON.parse(init.body)).toEqual({ email: "a@example.com" });
		expect(init.headers.Authorization).toBeUndefined();
	});

	it("shows the server's message when it refuses, and lets the user try again", async () => {
		fetchMock.mockResolvedValue(json(429, { message: "Too many requests. Try again later.", code: "RATE_LIMITED" }));
		renderWithProviders(<ForgotPasswordPage />, { route: "/forgot-password" });

		await submit();

		expect(await screen.findByText("Too many requests. Try again later.")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Send Reset Link" })).toBeEnabled();
	});

	it("shows a plain message when the server cannot be reached", async () => {
		fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
		renderWithProviders(<ForgotPasswordPage />, { route: "/forgot-password" });

		await submit();

		expect(await screen.findByText("Failed to send reset email. Please try again later.")).toBeInTheDocument();
	});
});

describe("reset password page", () => {
	const renderReset = () => {
		window.history.replaceState(null, "", "/reset-password?email=a%40example.com&token=t0k3n");
		return renderWithProviders(<ResetPasswordPage />, { route: "/reset-password?email=a%40example.com&token=t0k3n" });
	};

	const submit = async () => {
		await userEvent.type(screen.getByLabelText(/new password/i), "secret123");
		await userEvent.click(screen.getByRole("button", { name: "Reset Password" }));
	};

	it("sends the link's email and token with the new password, without a session token", async () => {
		localStorage.setItem("token", "not-a-jwt");
		fetchMock.mockResolvedValue(json(200, { message: "Password reset successful" }));
		renderReset();

		await submit();

		expect(await screen.findByText(/Password reset successfully/)).toBeInTheDocument();
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toMatch(/\/api\/reset-password$/);
		expect(JSON.parse(init.body)).toEqual({ email: "a@example.com", token: "t0k3n", newPassword: "secret123" });
		expect(init.headers.Authorization).toBeUndefined();
		expect(localStorage.getItem("token")).toBe("not-a-jwt");
	});

	it("disables the form while the reset is saved", async () => {
		fetchMock.mockReturnValue(new Promise(() => {}));
		renderReset();

		await submit();

		expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
		await userEvent.type(screen.getByLabelText(/new password/i), "{Enter}");
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("shows the server's message for an expired link", async () => {
		fetchMock.mockResolvedValue(json(400, { message: "Invalid or expired reset token." }));
		renderReset();

		await submit();

		expect(await screen.findByText("Invalid or expired reset token.")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Reset Password" })).toBeEnabled();
	});
});
