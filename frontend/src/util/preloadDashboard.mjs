import { historyQuery, stocksQuery } from "./api/portfolioQueries.mjs";

// Safe to call repeatedly: the dynamic import is cached.
export const preloadDashboardCode = () => import("../pages/DashboardPage").catch(() => {});

// Failures are ignored: the dashboard's own queries retry and report errors.
export const preloadDashboard = (queryClient) => {
	preloadDashboardCode();
	queryClient.prefetchQuery(stocksQuery);
	queryClient.prefetchQuery(historyQuery);
};
