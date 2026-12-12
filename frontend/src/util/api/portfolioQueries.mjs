import { fetchStocks } from "./stocks.mjs";
import { fetchStockHistoryById } from "./history.mjs";

// Shared by the components and the sign-in prefetch, so a prefetched result is reused.
const shared = {
	staleTime: 60 * 1000,
	gcTime: 5 * 60 * 1000,
	refetchOnWindowFocus: false,
};

export const stocksQuery = { queryKey: ["stocks"], queryFn: fetchStocks, ...shared };
export const historyQuery = { queryKey: ["history"], queryFn: fetchStockHistoryById, ...shared };
