import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, waitFor } from "./render.jsx";
import useHydrateAuth from "../hooks/useHydrateAuth";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const b64 = (obj) => btoa(JSON.stringify(obj)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const tokenExpiringIn = (seconds) =>
	`${b64({ alg: "HS256", typ: "JWT" })}.${b64({ userId: "u1", exp: Math.floor(Date.now() / 1000) + seconds })}.sig`;

function Hydrate() {
	useHydrateAuth();
	return null;
}

const signedOutLoading = {
	auth: { user: null, token: null, isAuthLoading: true, sessionActive: null, logoutMessage: null },
};

describe("useHydrateAuth", () => {
	let fetchMock;
	beforeEach(() => {
		localStorage.clear();
		sessionStorage.clear();
		fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
	});
	afterEach(() => vi.unstubAllGlobals());

	it("loads the user for a stored token", async () => {
		const token = tokenExpiringIn(3600);
		localStorage.setItem("token", token);
		fetchMock.mockResolvedValue(json(200, { _id: "u1", email: "a@example.com" }));

		const { store } = renderWithProviders(<Hydrate />, { preloadedState: signedOutLoading });

		await waitFor(() => expect(store.getState().auth.user?.email).toBe("a@example.com"));
		expect(store.getState().auth.isAuthLoading).toBe(false);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toMatch(/\/api\/me$/);
		expect(init.headers.Authorization).toBe(`Bearer ${token}`);
	});

	it("ends the session when the server rejects the token", async () => {
		localStorage.setItem("token", tokenExpiringIn(3600));
		fetchMock.mockResolvedValue(json(401, { message: "Unauthorized" }));

		renderWithProviders(<Hydrate />, { preloadedState: signedOutLoading });

		await waitFor(() => expect(localStorage.getItem("token")).toBeNull());
		expect(sessionStorage.getItem("sessionExpired")).toBe("1");
	});

	it("keeps the token when the server has an error", async () => {
		const token = tokenExpiringIn(3600);
		localStorage.setItem("token", token);
		fetchMock.mockResolvedValue(json(503, { message: "Service unavailable" }));

		const { store } = renderWithProviders(<Hydrate />, { preloadedState: signedOutLoading });

		await waitFor(() => expect(store.getState().auth.isAuthLoading).toBe(false));
		expect(localStorage.getItem("token")).toBe(token);
		expect(store.getState().auth.user).toBeNull();
	});

	it("keeps the token when the server cannot be reached", async () => {
		const token = tokenExpiringIn(3600);
		localStorage.setItem("token", token);
		fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

		const { store } = renderWithProviders(<Hydrate />, { preloadedState: signedOutLoading });

		await waitFor(() => expect(store.getState().auth.isAuthLoading).toBe(false));
		expect(localStorage.getItem("token")).toBe(token);
	});

	it("does not send a token that has already expired", async () => {
		localStorage.setItem("token", tokenExpiringIn(-60));

		const { store } = renderWithProviders(<Hydrate />, { preloadedState: signedOutLoading });

		await waitFor(() => expect(store.getState().auth.isAuthLoading).toBe(false));
		expect(fetchMock).not.toHaveBeenCalled();
		expect(localStorage.getItem("token")).toBeNull();
	});

	it("does nothing without a stored token", async () => {
		const { store } = renderWithProviders(<Hydrate />, { preloadedState: signedOutLoading });

		await waitFor(() => expect(store.getState().auth.isAuthLoading).toBe(false));
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
