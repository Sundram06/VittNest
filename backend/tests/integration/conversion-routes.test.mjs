import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const previewMock = vi.fn();
const convertMock = vi.fn();

vi.mock("../../src/middlewares/authenticate-jwt.mjs", () => ({
	authenticateJWT: (req, res, next) => {
		if (!req.headers.authorization) return res.status(401).json({ message: "Unauthorized" });
		req.userId = "test-user-id";
		next();
	},
}));

vi.mock("../../src/services/conversion.service.mjs", () => ({
	previewConversion: previewMock,
	convertStock: convertMock,
}));

const { createApp } = await import("../../src/app.mjs");
const app = createApp();
const auth = { Authorization: "Bearer t" };
const body = { intoSymbol: "FULLPAID", ratioFrom: 1, ratioTo: 1, extraPerShare: 400, date: "2024-03-01" };

describe("move routes", () => {
	beforeEach(() => vi.clearAllMocks());

	it("needs a token", async () => {
		expect((await request(app).post("/stocks/s1/move").send(body)).status).toBe(401);
	});

	it("previews and moves with validated input", async () => {
		previewMock.mockResolvedValueOnce({ preview: { cost: 2700 } });
		const preview = await request(app).post("/stocks/s1/move/preview").set(auth).send(body);
		expect(preview.status).toBe(200);
		expect(preview.body).toEqual({ cost: 2700 });
		expect(previewMock).toHaveBeenCalledWith("test-user-id", "s1", expect.objectContaining({ extraPerShare: 400, date: expect.any(Date) }));

		convertMock.mockResolvedValueOnce({ stock: { _id: "s2" }, preview: {} });
		expect((await request(app).post("/stocks/s1/move").set(auth).send(body)).status).toBe(200);
	});

	it.each([
		[{ intoSymbol: "" }, /Choose the stock/],
		[{ ratioTo: 1.5 }, /whole number/],
		[{ extraPerShare: -1 }, /negative/],
		[{ date: "2999-01-01" }, /future/],
	])("rejects %o", async (change, message) => {
		const res = await request(app).post("/stocks/s1/move").set(auth).send({ ...body, ...change });
		expect(res.status).toBe(400);
		expect(res.body.message).toMatch(message);
		expect(convertMock).not.toHaveBeenCalled();
	});

	it("passes refusals through", async () => {
		convertMock.mockResolvedValueOnce({ error: "has sales", statusCode: 400 });
		const res = await request(app).post("/stocks/s1/move").set(auth).send(body);
		expect(res.status).toBe(400);
		expect(res.body.message).toBe("has sales");
	});
});
