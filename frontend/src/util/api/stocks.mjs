import { apiJson } from "./request.mjs";

export const createStock = (stockData) =>
	apiJson("/stocks", { method: "POST", body: stockData, fallback: "Unable to create stock" });

export const fetchStocks = () => apiJson("/stocks", { fallback: "Unable to fetch stocks" });

export const deleteStock = (stockId) =>
	apiJson(`/stocks/${stockId}`, { method: "DELETE", fallback: "Failed to delete stock" });

export const deleteAllStocks = () =>
	apiJson("/stocks", { method: "DELETE", fallback: "Failed to delete all stocks and history" });

export const confirmNoSplit = (stockId) =>
	apiJson(`/stocks/${stockId}/no-split`, { method: "POST", fallback: "Unable to update the stock" });

export const dismissPriceHint = (stockId) =>
	apiJson(`/stocks/${stockId}/price-hint/dismiss`, { method: "POST", fallback: "Unable to update the stock" });

export const previewMove = (stockId, move) =>
	apiJson(`/stocks/${stockId}/move/preview`, { method: "POST", body: move, fallback: "Unable to preview the move" });

export const moveStock = (stockId, move) =>
	apiJson(`/stocks/${stockId}/move`, { method: "POST", body: move, fallback: "Unable to move the shares" });
