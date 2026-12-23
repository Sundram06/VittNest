import express from "express";
import cors from "cors";
import helmet from "helmet";
import passport from "passport";
import { env } from "./config/env.mjs";
import { configureGooglePassport } from "./providers/google-oauth.provider.mjs";
import authRoutes from "./routes/auth.routes.mjs";
import stockRoutes from "./routes/stock.routes.mjs";
import historyRoutes from "./routes/history.routes.mjs";
import corporateActionRoutes from "./routes/corporate-action.routes.mjs";
import marketRoutes from "./routes/market.routes.mjs";
import transferRoutes from "./routes/transfer.routes.mjs";
import systemRoutes from "./routes/system.routes.mjs";
import contactRoutes from "./routes/contact.routes.mjs";
import { errorHandler } from "./middlewares/error-handler.mjs";
import { notFound } from "./middlewares/not-found.mjs";
import { requestId } from "./middlewares/request-id.mjs";
import { jsonBody } from "./middlewares/json-body.mjs";
import { rateLimit } from "./middlewares/rate-limit.mjs";

export const createApp = () => {
	const app = express();
	// Without this, behind a proxy all users share one per-IP rate-limit budget.
	app.set("trust proxy", env.TRUST_PROXY);

	app.use(requestId);
	app.use(helmet());

	app.use(
		cors({
			origin: env.FE_URL,
			credentials: true,
			// Lets the browser read export file names.
			exposedHeaders: ["Content-Disposition"],
		}),
	);
	// Ahead of body parsing so a flood is turned away cheaply. Render's health
	// check is never limited.
	app.use(rateLimit({ windowMinutes: 1, limit: 300, skip: (req) => req.path === "/healthz" }));
	app.use(jsonBody);

	configureGooglePassport(passport);
	app.use(passport.initialize());

	app.use(systemRoutes);
	app.use(authRoutes);
	app.use(stockRoutes);
	app.use(historyRoutes);
	app.use(corporateActionRoutes);
	app.use(marketRoutes);
	app.use(transferRoutes);
	app.use(contactRoutes);

	app.use(notFound);
	app.use(errorHandler);

	return app;
};
