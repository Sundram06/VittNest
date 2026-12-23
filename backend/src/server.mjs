import { createServer } from "http";
import connectMongo from "./models/connection.mjs";
import { extractData } from "../assets/extractData.mjs";
import { env } from "./config/env.mjs";
import { createApp } from "./app.mjs";
import { preferIPv4 } from "./config/network.mjs";
import {
	connect as connectUpstox,
	disconnect as disconnectUpstox,
	subscribe,
} from "./providers/upstox-websocket.provider.mjs";

import {
	initInternalWebSocket,
	closeInternalWebSocket,
} from "./websocket/market-data.websocket.mjs";
import { subscriptionService } from "./services/subscription.service.mjs";
import { refreshFromUpstox, startDailyRefresh } from "./services/instrument-master.service.mjs";
import { syncStocks } from "./services/instrument-sync.service.mjs";
import { refreshSymbolChanges } from "./services/symbol-change.service.mjs";
import { checkPrices } from "./services/price-check.service.mjs";
import { fetchAndCacheLTP } from "./services/market-quote.service.mjs";
import { logInfo, logError } from "./utils/logger.mjs";

async function runInstrumentSync() {
	try {
		await refreshSymbolChanges();
		await syncStocks();
		await checkPrices();
	} catch (err) {
		logError("Instrument sync failed", { message: err.message });
	}
}

const start = async () => {
	if (preferIPv4()) logInfo("Outbound requests prefer IPv4");
	await connectMongo();
	extractData();
	// Before subscribing: stored keys are brought up to date against this list.
	if (await refreshFromUpstox()) await runInstrumentSync();
	startDailyRefresh(runInstrumentSync);

	const app = createApp();
	const httpServer = createServer(app);

	initInternalWebSocket(httpServer);

	httpServer.listen(env.PORT, () => {
		logInfo("Server running", { port: env.PORT });
	});

	subscriptionService.onSubscriptionChange((keys) => {
		subscribe(keys);
		fetchAndCacheLTP(keys);
	});

	try {
		const keys = await subscriptionService.syncFromDB();
		logInfo("Subscription sync complete", { instruments: keys.length });
		// The socket sends nothing while the market is closed, so seed prices via REST.
		await fetchAndCacheLTP(keys);
		await connectUpstox();
	} catch (err) {
		logError("Failed to initialize market data feed", { message: err.message });
	}

	const shutdown = () => {
		logInfo("Shutting down...");
		disconnectUpstox();
		closeInternalWebSocket();
		httpServer.close(() => process.exit(0));
	};

	process.on("SIGTERM", shutdown);
	process.on("SIGINT", shutdown);
};

start().catch((err) => {
	console.error("Server failed to start:", err);
	process.exit(1);
});
