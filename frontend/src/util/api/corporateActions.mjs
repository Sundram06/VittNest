import { apiJson } from "./request.mjs";

export const fetchCorporateActions = () =>
	apiJson("/corporate-actions", { fallback: "Unable to load splits and bonuses" });

export const recordCorporateAction = (action) =>
	apiJson("/corporate-actions", { method: "POST", body: action, fallback: "Unable to save the split or bonus" });

export const deleteCorporateAction = (id) =>
	apiJson(`/corporate-actions/${id}`, { method: "DELETE", fallback: "Unable to remove the split or bonus" });
