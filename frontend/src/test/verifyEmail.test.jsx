import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, screen } from "./render.jsx";
import VerifyEmailPage from "../pages/VerifyEmailPage";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// The server clears the token on the first successful verify, so any later
// request with the same link is refused.
function serverWithOneUseToken() {
	let used = false;
	return vi.fn(async (url) => {
		if (!url.endsWith("/api/verify-email")) return json(200, { message: "sent" });
		if (used) return json(400, { message: "Invalid or expired verification link.", code: "INVALID_TOKEN" });
		used = true;
		return json(200, { message: "Email verified successfully. You can now log in." });
	});
}

const verifyCalls = (fetchMock) => fetchMock.mock.calls.filter(([url]) => url.endsWith("/api/verify-email"));

const renderPage = (search, { strict = false } = {}) => {
	window.history.replaceState(null, "", `/verify-email${search}`);
	const page = strict ? (
		<StrictMode>
			<VerifyEmailPage />
		</StrictMode>
	) : (
		<VerifyEmailPage />
	);
	return renderWithProviders(page, { route: `/verify-email${search}` });
};

describe("verify email page", () => {
	let fetchMock;
	beforeEach(() => {
		localStorage.clear();
		fetchMock = serverWithOneUseToken();
		vi.stubGlobal("fetch", fetchMock);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		window.history.replaceState(null, "", "/");
	});

	it("verifies the link once and shows success under StrictMode", async () => {
		renderPage("?token=abc&email=a%40example.com", { strict: true });

		expect(await screen.findByText("Email verified")).toBeInTheDocument();
		expect(verifyCalls(fetchMock)).toHaveLength(1);
		expect(screen.queryByText("Link expired")).not.toBeInTheDocument();
	});

	it("sends no token with the request, even when a stale one is stored", async () => {
		localStorage.setItem("token", "not-a-jwt");
		renderPage("?token=abc&email=a%40example.com");

		expect(await screen.findByText("Email verified")).toBeInTheDocument();
		const [, init] = verifyCalls(fetchMock)[0];
		expect(init.headers.Authorization).toBeUndefined();
		expect(localStorage.getItem("token")).toBe("not-a-jwt");
	});

	it("offers a new link when the server says the link expired", async () => {
		fetchMock.mockImplementation(async (url) =>
			url.endsWith("/api/verify-email")
				? json(400, { message: "Invalid or expired verification link.", code: "INVALID_TOKEN" })
				: json(200, { message: "sent" }),
		);
		renderPage("?token=abc&email=a%40example.com");

		expect(await screen.findByText("Link expired")).toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "Resend verification email" }));

		expect(await screen.findByText(/A new verification link has been sent/)).toBeInTheDocument();
		const resend = fetchMock.mock.calls.find(([url]) => url.endsWith("/api/resend-verification"));
		expect(JSON.parse(resend[1].body)).toEqual({ email: "a@example.com" });
	});

	it("shows the server's message when a resend is refused", async () => {
		fetchMock.mockImplementation(async () =>
			json(429, { message: "A verification email was sent recently. Please wait a few minutes before requesting another." }),
		);
		renderPage("?resend=1&email=a%40example.com");

		await userEvent.click(await screen.findByRole("button", { name: "Send new link" }));

		expect(await screen.findByText(/sent recently/)).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Send new link" })).toBeEnabled();
	});

	it("does not call the server for a link without a token", async () => {
		renderPage("?email=a%40example.com");

		expect(await screen.findByText("Invalid verification link.")).toBeInTheDocument();
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
