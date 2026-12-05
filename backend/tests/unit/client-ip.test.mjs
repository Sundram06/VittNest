import { describe, expect, it } from "vitest";
import { clientIp } from "../../src/utils/client-ip.mjs";

const req = (forwarded, socket = "10.0.0.9") => ({
	socket: { remoteAddress: socket },
	headers: forwarded ? { "x-forwarded-for": forwarded } : {},
});

describe("clientIp", () => {
	it("uses the socket address when no proxy is trusted, ignoring a forged header", () => {
		expect(clientIp(req("1.2.3.4"), false)).toBe("10.0.0.9");
	});

	it("takes the address one hop in front of a single trusted proxy", () => {
		expect(clientIp(req("1.2.3.4"), 1)).toBe("1.2.3.4");
	});

	it("does not trust an address a client prepended itself", () => {
		// The client sent "6.6.6.6"; the proxy appended the real address.
		expect(clientIp(req("6.6.6.6, 1.2.3.4"), 1)).toBe("1.2.3.4");
	});

	it("walks back the given number of proxies", () => {
		expect(clientIp(req("1.2.3.4, 172.16.0.1"), 2)).toBe("1.2.3.4");
	});

	it("falls back to the farthest address when there are fewer hops than trusted", () => {
		expect(clientIp(req(undefined), 1)).toBe("10.0.0.9");
	});
});
