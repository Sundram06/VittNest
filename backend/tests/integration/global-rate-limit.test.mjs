import { describe, expect, it } from "vitest";
import request from "supertest";

const { createApp } = await import("../../src/app.mjs");

describe("per-IP flood guard", () => {
	it("allows 300 requests a minute from one address, then answers 429", async () => {
		const app = createApp();
		for (let i = 0; i < 300; i += 1) {
			expect((await request(app).get("/")).status).not.toBe(429);
		}
		const blocked = await request(app).get("/");
		expect(blocked.status).toBe(429);
		expect(blocked.body.code).toBe("RATE_LIMITED");
	});

	it("never limits the health check Render polls", async () => {
		const app = createApp();
		for (let i = 0; i < 305; i += 1) await request(app).get("/");
		expect((await request(app).get("/healthz")).status).toBe(200);
	});
});
