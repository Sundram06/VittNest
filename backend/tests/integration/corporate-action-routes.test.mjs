import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const recordMock = vi.fn();
const deleteMock = vi.fn();
const listMock = vi.fn();

vi.mock("../../src/middlewares/authenticate-jwt.mjs", () => ({
	authenticateJWT: (req, res, next) => {
		if (!req.headers.authorization) return res.status(401).json({ message: "Unauthorized" });
		req.userId = "test-user-id";
		next();
	},
}));

vi.mock("../../src/services/corporate-action.service.mjs", () => ({
	recordCorporateAction: recordMock,
	deleteCorporateAction: deleteMock,
	listCorporateActions: listMock,
}));

const { createApp } = await import("../../src/app.mjs");
const app = createApp();
const auth = { Authorization: "Bearer t" };
const valid = { stockId: "s1", type: "SPLIT", exDate: "2025-03-10", ratioFrom: 1, ratioTo: 5 };

describe("corporate action routes", () => {
	beforeEach(() => vi.clearAllMocks());

	it("needs a token", async () => {
		expect((await request(app).get("/corporate-actions")).status).toBe(401);
		expect((await request(app).post("/corporate-actions").send(valid)).status).toBe(401);
		expect((await request(app).delete("/corporate-actions/a1")).status).toBe(401);
	});

	it("lists the user's actions", async () => {
		listMock.mockResolvedValueOnce([{ _id: "a1" }]);
		const res = await request(app).get("/corporate-actions").set(auth);
		expect(res.status).toBe(200);
		expect(res.body).toEqual([{ _id: "a1" }]);
		expect(listMock).toHaveBeenCalledWith("test-user-id");
	});

	it("records a valid action", async () => {
		recordMock.mockResolvedValueOnce({ action: { _id: "a1" }, stock: { _id: "s1" } });
		const res = await request(app).post("/corporate-actions").set(auth).send(valid);
		expect(res.status).toBe(201);
		expect(recordMock).toHaveBeenCalledWith(
			"test-user-id",
			expect.objectContaining({ stockId: "s1", type: "SPLIT", ratioFrom: 1, ratioTo: 5, exDate: expect.any(Date) }),
		);
	});

	it.each([
		[{ type: "MERGER" }, /SPLIT or BONUS/],
		[{ ratioFrom: 1.5 }, /whole number/],
		[{ ratioFrom: 0 }, /at least 1/],
		[{ ratioFrom: 5, ratioTo: 1 }, /increase/],
		[{ ratioFrom: 2, ratioTo: 2 }, /increase/],
		[{ exDate: "2999-01-01" }, /future/],
		[{ exDate: "not a date" }, /date/],
		[{ stockId: "" }, /stockId/],
	])("rejects %o", async (change, message) => {
		const res = await request(app).post("/corporate-actions").set(auth).send({ ...valid, ...change });
		expect(res.status).toBe(400);
		expect(res.body.message).toMatch(message);
		expect(recordMock).not.toHaveBeenCalled();
	});

	it("passes service refusals through", async () => {
		recordMock.mockResolvedValueOnce({ error: "fraction", statusCode: 400 });
		const res = await request(app).post("/corporate-actions").set(auth).send(valid);
		expect(res.status).toBe(400);
		expect(res.body.message).toBe("fraction");

		deleteMock.mockResolvedValueOnce({ error: "Split or bonus not found", statusCode: 404 });
		expect((await request(app).delete("/corporate-actions/a1").set(auth)).status).toBe(404);
	});

	it("removes an action", async () => {
		deleteMock.mockResolvedValueOnce({ action: { _id: "a1" }, stock: { _id: "s1" } });
		const res = await request(app).delete("/corporate-actions/a1").set(auth);
		expect(res.status).toBe(200);
		expect(deleteMock).toHaveBeenCalledWith("test-user-id", "a1");
	});
});
