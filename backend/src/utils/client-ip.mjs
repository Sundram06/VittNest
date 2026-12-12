import { env } from "../config/env.mjs";

// For raw requests such as WebSocket upgrades, which never get Express's req.ip.
// Mirrors "trust proxy" for `true` and a hop count; any other setting uses the socket.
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
