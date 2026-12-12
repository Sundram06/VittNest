import fetch from "node-fetch";
import { getAnalyticsToken } from "../providers/analytics-token.provider.mjs";
import { marketCache } from "./market-cache.service.mjs";
import { logInfo, logError } from "../utils/logger.mjs";

const LTP_URL = "https://api.upstox.com/v3/market-quote/ltp";

// The WebSocket sends nothing while the market is closed, so prices are seeded over REST.
export const fetchAndCacheLTP = async (instrumentKeys) => {
	if (!instrumentKeys || instrumentKeys.length === 0) return;

	try {
		const token = getAnalyticsToken();
		const url = `${LTP_URL}?instrument_key=${instrumentKeys.join(",")}`;

		const res = await fetch(url, {
			headers: {
				Authorization: `Bearer ${token}`,
				Accept: "application/json",
			},
		});

		if (!res.ok) {
			logError("LTP REST fetch failed", { status: res.status, statusText: res.statusText });
			return;
		}

		const json = await res.json();
		if (json.status !== "success" || !json.data) {
			logError("LTP REST unexpected response", { body: JSON.stringify(json).slice(0, 200) });
			return;
		}

		const entries = Object.entries(json.data);
		let count = 0;
		for (const [, quote] of entries) {
			// instrument_token is in the cache's NSE_EQ|ISIN format.
			const key = quote.instrument_token;
			const ltp = quote.last_price;
			if (key && ltp != null) {
				marketCache.updateLTP(key, { ltp, cp: quote.cp ?? ltp });
				count++;
			}
		}

		logInfo("LTP REST seed complete", { count });
	} catch (err) {
		logError("LTP REST fetch error", { message: err.message });
	}
};
