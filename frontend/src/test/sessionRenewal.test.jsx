import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, renderWithProviders, waitFor } from "./render.jsx";

const renewSession = vi.fn();
vi.mock("../util/api/auth.mjs", () => ({ renewSession: (...a) => renewSession(...a) }));

const useSessionRenewal = (await import("../hooks/useSessionRenewal")).default;
const { scheduleTokenExpiryTimer, clearTokenExpiryTimer } = await import("../util/api/session.mjs");
const store = (await import("../store/store.js")).default;

const HOUR = 3600;
const now = () => Math.floor(Date.now() / 1000);
const b64 = (obj) => btoa(JSON.stringify(obj)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
const tokenWith = (claims) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ userId: "u1", ...claims })}.sig`;

function Renewer() {
	useSessionRenewal();
	return null;
}

const signedInWith = (token) => ({
	auth: { user: { _id: "u1" }, token, isAuthLoading: false, sessionActive: "active", logoutMessage: null },
});

describe("session renewal", () => {
	beforeEach(() => {
		renewSession.mockReset();
		localStorage.clear();
	});

	it("renews a token older than five minutes when the user is active", async () => {
		const old = tokenWith({ iat: now() - 10 * 60, exp: now() + 50 * 60, sst: now() - 10 * 60 });
		const next = tokenWith({ iat: now(), exp: now() + HOUR, sst: now() - 10 * 60 });
		renewSession.mockResolvedValueOnce({ token: next });
		const { store: testStore } = renderWithProviders(<Renewer />, { preloadedState: signedInWith(old) });

		fireEvent.pointerDown(window);

		await waitFor(() => expect(testStore.getState().auth.token).toBe(next));
		expect(localStorage.getItem("token")).toBe(next);
		expect(renewSession).toHaveBeenCalledTimes(1);
	});

	it("leaves a fresh token alone", () => {
		const fresh = tokenWith({ iat: now() - 60, exp: now() + HOUR - 60, sst: now() - 60 });
		renderWithProviders(<Renewer />, { preloadedState: signedInWith(fresh) });

		fireEvent.keyDown(window);

		expect(renewSession).not.toHaveBeenCalled();
	});

	it("does nothing without activity", () => {
		const old = tokenWith({ iat: now() - 30 * 60, exp: now() + 30 * 60, sst: now() - 30 * 60 });
		renderWithProviders(<Renewer />, { preloadedState: signedInWith(old) });

		expect(renewSession).not.toHaveBeenCalled();
	});
});

describe("session end message", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => {
		clearTokenExpiryTimer();
		vi.useRealTimers();
	});

	it("says the user was idle when an ordinary token runs out", () => {
		scheduleTokenExpiryTimer(tokenWith({ iat: now(), exp: now() + 60, sst: now() - 2 * HOUR }));

		vi.advanceTimersByTime(61 * 1000);

		expect(store.getState().auth.logoutMessage).toMatch(/an hour without activity/);
	});

	it("names the 12-hour limit when the session reaches it", () => {
		const sst = now() - 12 * HOUR + 60;
		scheduleTokenExpiryTimer(tokenWith({ iat: now(), exp: sst + 12 * HOUR, sst }));

		vi.advanceTimersByTime(61 * 1000);

		expect(store.getState().auth.logoutMessage).toMatch(/12 hours/);
	});
});
