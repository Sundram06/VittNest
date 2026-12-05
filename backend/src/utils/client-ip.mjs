import { env } from "../config/env.mjs";

/**
 * The client's address for a raw request, such as a WebSocket upgrade, which
 * never passes through Express's req.ip. Trusts X-Forwarded-For the way
 * Express's "trust proxy" does for `true` and a hop count; any other setting
 * uses the socket address.
 */
export const clientIp = (req, trustProxy = env.TRUST_PROXY) => {
	const socketIp = req.socket?.remoteAddress ?? "";
	const forwarded = String(req.headers?.["x-forwarded-for"] ?? "")
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean);
	// Farthest hop first, the socket's own address last.
	const chain = [...forwarded, socketIp];

	if (trustProxy === true) return chain[0];
	if (Number.isInteger(trustProxy) && trustProxy > 0) return chain[Math.max(0, chain.length - 1 - trustProxy)];
	return socketIp;
};
