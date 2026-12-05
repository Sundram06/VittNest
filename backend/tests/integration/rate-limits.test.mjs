// Per-user limits on routes that call Upstox or do heavy work. Each test uses
// its own user ids, because the counters live for the whole file.
import { describe, expect, it, vi } from "vitest";
import request from "supertest";

vi.mock("../../src/middlewares/authenticate-jwt.mjs", () => ({
	authenticateJWT: (req, res, next) => {
		req.userId = req.headers["x-test-user"] ?? "default-user";
		req.auth = { userId: req.userId, sessionStart: Math.floor(Date.now() / 1000) };
		next();
	},
}));
vi.mock("../../src/services/instrument.service.mjs", () => ({ searchInstruments: vi.fn(async () => []) }));
vi.mock("../../src/services/market-history.service.mjs", () => ({ fetchPriceHistory: vi.fn(async () => []) }));
vi.mock("../../src/services/transfer/plan.service.mjs", () => ({ previewImport: vi.fn(async () => ({ stocks: [] })) }));
vi.mock("../../src/services/transfer/commit.service.mjs", () => ({ commitImport: vi.fn(async () => ({ batch: null })) }));
vi.mock("../../src/services/export.service.mjs", () => ({
	buildBackup: vi.fn(async () => ({ app: "vittnest", stocks: [] })),
	buildHoldingsCsv: vi.fn(async () => "Symbol\r\n"),
	buildTransactionsCsv: vi.fn(async () => "Date\r\n"),
}));
vi.mock("../../src/services/auth-token.service.mjs", () => ({
	renewAuthToken: vi.fn(async () => "renewed-token"),
	revokeAuthTokens: vi.fn(),
	resolveAuthToken: vi.fn(),
	issueAuthToken: vi.fn(),
}));

const { createApp } = await import("../../src/app.mjs");
const app = createApp();

/** Sends `count` requests as `user` and returns their status codes. */
async function statuses(count, user, send) {
	const codes = [];
	for (let i = 0; i < count; i += 1) codes.push((await send(user)).status);
	return codes;
}

const search = (user) => request(app).get("/api/instruments/search?q=infy").set("x-test-user", user);
const history = (user) => request(app).get("/api/market/history/INFY").set("x-test-user", user);
const preview = (user) => request(app).post("/api/import/preview").set("x-test-user", user).send({ content: "x" });
const commit = (user) => request(app).post("/api/import/commit").set("x-test-user", user).send({ content: "x" });
const renew = (user) => request(app).post("/api/auth/renew").set("x-test-user", user);

describe("per-user rate limits", () => {
	it.each([
		["instrument search", search, 60],
		["price history", history, 30],
		["import preview", preview, 20],
		["import commit", commit, 10],
		["session renew", renew, 30],
	])("allows %s %i times, then answers 429 RATE_LIMITED", async (label, send, limit) => {
		const user = `${label}-user`;
		const codes = await statuses(limit, user, send);
		expect(codes.every((code) => code < 400)).toBe(true);

		const blocked = await send(user);
		expect(blocked.status).toBe(429);
		expect(blocked.body.code).toBe("RATE_LIMITED");

		// Another user keeps their own budget.
		expect((await send(`${label}-other`)).status).toBeLessThan(400);
	});

	it("shares one export budget across the three downloads", async () => {
		const user = "exporter";
		const paths = ["/api/export/json", "/api/export/holdings.csv", "/api/export/transactions.csv"];
		for (let i = 0; i < 30; i += 1) {
			expect((await request(app).get(paths[i % 3]).set("x-test-user", user)).status).toBe(200);
		}
		expect((await request(app).get(paths[0]).set("x-test-user", user)).status).toBe(429);
	});
});
