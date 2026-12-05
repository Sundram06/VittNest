import { Router } from "express";
import { asyncHandler } from "../utils/async-handler.mjs";
import { authenticateJWT } from "../middlewares/authenticate-jwt.mjs";
import { validateRequest } from "../middlewares/validate-request.mjs";
import { rateLimit } from "../middlewares/rate-limit.mjs";
import { instrumentSearchQuerySchema, priceHistoryQuerySchema } from "../validators/market.schema.mjs";
import { getInstrumentSearch, getPriceHistory } from "../controllers/market.controller.mjs";

const router = Router();

// Both call Upstox with the one shared analytics token whenever the cache
// misses; capping each user keeps one client from using up its quota.
const limits = {
	search: rateLimit({ windowMinutes: 1, limit: 60, by: "user" }),
	priceHistory: rateLimit({ windowMinutes: 1, limit: 30, by: "user" }),
};

router.get(
	"/api/instruments/search",
	authenticateJWT,
	limits.search,
	validateRequest(instrumentSearchQuerySchema, (req) => req.query),
	asyncHandler(getInstrumentSearch),
);
router.get(
	"/api/market/history/:instrument",
	authenticateJWT,
	limits.priceHistory,
	validateRequest(priceHistoryQuerySchema, (req) => req.query),
	asyncHandler(getPriceHistory),
);

export default router;
