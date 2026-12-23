import { convertStock, previewConversion } from "../services/conversion.service.mjs";
import {
	createStockForUser,
	deleteAllStocks,
	deleteStockById,
	dismissIsinChange,
	dismissPriceHint,
	listStocksForUser,
} from "../services/stock.service.mjs";

export const createStock = async (req, res) => {
	const payload = req.validated || req.body;
	const stock = await createStockForUser(req.userId, payload);
	if (stock?.error) {
		return res.status(stock.statusCode).json({ message: stock.error, ...(stock.code && { code: stock.code }) });
	}
	return res.json(stock);
};

export const ignorePriceHint = async (req, res) => {
	const result = await dismissPriceHint(req.userId, req.params.id);
	if (result.error) return res.status(result.statusCode).json({ message: result.error });
	return res.json({ stock: result.stock });
};

export const previewMove = async (req, res) => {
	const result = await previewConversion(req.userId, req.params.id, req.validated);
	if (result.error) return res.status(result.statusCode).json({ message: result.error });
	return res.json(result.preview);
};

export const moveStock = async (req, res) => {
	const result = await convertStock(req.userId, req.params.id, req.validated);
	if (result.error) return res.status(result.statusCode).json({ message: result.error });
	return res.json({ stock: result.stock, preview: result.preview });
};

export const confirmNoSplit = async (req, res) => {
	const result = await dismissIsinChange(req.userId, req.params.id);
	if (result.error) return res.status(result.statusCode).json({ message: result.error });
	return res.json({ stock: result.stock });
};

export const listStocks = async (req, res) => {
	const stocks = await listStocksForUser(req.userId);
	return res.json(stocks);
};

export const removeAllStocks = async (req, res) => {
	await deleteAllStocks(req.userId);
	return res.status(204).send();
};

export const removeStock = async (req, res) => {
	await deleteStockById(req.userId, req.params.id);
	return res.status(200).json({ message: "Stock and related history deleted" });
};
