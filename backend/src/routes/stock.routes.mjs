import { Router } from "express";
import { authenticateJWT } from "../middlewares/authenticate-jwt.mjs";
import { asyncHandler } from "../utils/async-handler.mjs";
import {
	confirmNoSplit,
	moveStock,
	previewMove,
	ignorePriceHint,
	createStock,
	listStocks,
	removeAllStocks,
	removeStock,
} from "../controllers/stock.controller.mjs";
import { validateRequest } from "../middlewares/validate-request.mjs";
import { createStockSchema } from "../validators/stock.schema.mjs";
import { conversionSchema } from "../validators/conversion.schema.mjs";

const router = Router();

router.post("/stocks", authenticateJWT, validateRequest(createStockSchema), asyncHandler(createStock));
router.get("/stocks", authenticateJWT, asyncHandler(listStocks));
router.delete("/stocks", authenticateJWT, asyncHandler(removeAllStocks));
router.delete("/stocks/:id", authenticateJWT, asyncHandler(removeStock));
router.post("/stocks/:id/no-split", authenticateJWT, asyncHandler(confirmNoSplit));
router.post("/stocks/:id/price-hint/dismiss", authenticateJWT, asyncHandler(ignorePriceHint));
router.post("/stocks/:id/move/preview", authenticateJWT, validateRequest(conversionSchema), asyncHandler(previewMove));
router.post("/stocks/:id/move", authenticateJWT, validateRequest(conversionSchema), asyncHandler(moveStock));

export default router;
