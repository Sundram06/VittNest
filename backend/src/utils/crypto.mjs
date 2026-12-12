import crypto from "node:crypto";

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("hex");

// Tokens are stored as this hash, so a database leak does not expose working links.
export const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

// Constant time, so a comparison does not leak how many leading characters matched.
export const safeEqual = (a, b) => {
	const left = Buffer.from(String(a));
	const right = Buffer.from(String(b));
	return left.length === right.length && crypto.timingSafeEqual(left, right);
};
