import { Router } from "express";
import { authenticateJWT } from "../middlewares/authenticate-jwt.mjs";
import { asyncHandler } from "../utils/async-handler.mjs";
import { validateRequest } from "../middlewares/validate-request.mjs";
import {
	addCorporateAction,
	getCorporateActions,
	removeCorporateAction,
} from "../controllers/corporate-action.controller.mjs";
import { createCorporateActionSchema } from "../validators/corporate-action.schema.mjs";

const router = Router();

router.get("/corporate-actions", authenticateJWT, asyncHandler(getCorporateActions));
router.post(
	"/corporate-actions",
	authenticateJWT,
	validateRequest(createCorporateActionSchema),
	asyncHandler(addCorporateAction),
);
router.delete("/corporate-actions/:id", authenticateJWT, asyncHandler(removeCorporateAction));

export default router;
