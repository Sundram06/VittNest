import { ipKeyGenerator, rateLimit as expressRateLimit } from "express-rate-limit";
import { AppError } from "../errors/app-error.mjs";

const keyByIp = (req) => ipKeyGenerator(req.ip);

// Per account, for routes behind authenticateJWT, which must run first.
const keyByUser = (req) => (req.userId ? `user:${req.userId}` : keyByIp(req));

// Per account, so a guesser rotating IP addresses is still stopped. Requests
// without an email fall back to the IP. Must run after express.json().
const keyByEmail = (req) => {
	const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
	return email ? `email:${email}` : keyByIp(req);
};

const KEY_GENERATORS = { ip: keyByIp, email: keyByEmail, user: keyByUser };

// Counts are in memory, per process. Behind a proxy, TRUST_PROXY must be set
// or every visitor shares the proxy's address and its per-IP budget.
export const rateLimit = ({ windowMinutes, limit, by = "ip", countFailuresOnly = false, skip }) =>
	expressRateLimit({
		windowMs: windowMinutes * 60 * 1000,
		limit,
		keyGenerator: KEY_GENERATORS[by],
		skipSuccessfulRequests: countFailuresOnly,
		...(skip && { skip }),
		standardHeaders: "draft-7",
		legacyHeaders: false,
		handler: (req, res, next) => {
			const resetAt = req.rateLimit?.resetTime?.getTime() ?? Date.now() + windowMinutes * 60 * 1000;
			const minutes = Math.max(1, Math.ceil((resetAt - Date.now()) / 60000));
			next(
				new AppError(`Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`, 429, {
					code: "RATE_LIMITED",
				}),
			);
		},
	});
