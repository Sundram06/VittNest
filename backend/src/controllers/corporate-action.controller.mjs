import {
	deleteCorporateAction,
	listCorporateActions,
	recordCorporateAction,
} from "../services/corporate-action.service.mjs";

export const getCorporateActions = async (req, res) => {
	res.json(await listCorporateActions(req.userId));
};

export const addCorporateAction = async (req, res) => {
	const result = await recordCorporateAction(req.userId, req.validated);
	if (result.error) return res.status(result.statusCode).json({ message: result.error });
	return res.status(201).json({ action: result.action, stock: result.stock });
};

export const removeCorporateAction = async (req, res) => {
	const result = await deleteCorporateAction(req.userId, req.params.id);
	if (result.error) return res.status(result.statusCode).json({ message: result.error });
	return res.json({ stock: result.stock });
};
