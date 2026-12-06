import { Router } from "express";
import { authenticateJWT } from "../middlewares/authenticate-jwt.mjs";
import { asyncHandler } from "../utils/async-handler.mjs";
import { validateRequest } from "../middlewares/validate-request.mjs";
import { importJsonBody } from "../middlewares/json-body.mjs";
import { rateLimit } from "../middlewares/rate-limit.mjs";
import {
	exportHoldingsCsv,
	exportJson,
	exportTransactionsCsv,
	importCommit,
	importList,
	importPreview,
	importUndo,
} from "../controllers/transfer.controller.mjs";
import { importCommitSchema, importPreviewSchema } from "../validators/transfer.schema.mjs";

const router = Router();

// Imports parse up to 5 MB and replay every stock's ledger, the heaviest work
// the server does; exports build the whole portfolio. The three exports share
// one budget.
const limits = {
	export: rateLimit({ windowMinutes: 15, limit: 30, by: "user" }),
	preview: rateLimit({ windowMinutes: 15, limit: 20, by: "user" }),
	commit: rateLimit({ windowMinutes: 15, limit: 10, by: "user" }),
};

router.get("/api/export/json", authenticateJWT, limits.export, asyncHandler(exportJson));
router.get("/api/export/holdings.csv", authenticateJWT, limits.export, asyncHandler(exportHoldingsCsv));
router.get("/api/export/transactions.csv", authenticateJWT, limits.export, asyncHandler(exportTransactionsCsv));

router.post("/api/import/preview", authenticateJWT, limits.preview, importJsonBody, validateRequest(importPreviewSchema), asyncHandler(importPreview));
router.post("/api/import/commit", authenticateJWT, limits.commit, importJsonBody, validateRequest(importCommitSchema), asyncHandler(importCommit));
router.get("/api/import/batches", authenticateJWT, asyncHandler(importList));
router.post("/api/import/batches/:id/undo", authenticateJWT, asyncHandler(importUndo));

export default router;
