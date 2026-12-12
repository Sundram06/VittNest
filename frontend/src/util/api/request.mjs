import { API_URL } from "./config.mjs";
import { getValidTokenOrThrow } from "./session.mjs";

async function toError(response, fallback) {
	const data = await response.json().catch(() => ({}));
	const error = new Error(data?.message || fallback);
	if (data?.code) error.code = data.code;
	error.status = response.status;
	return error;
}

export async function apiFetch(path, { method = "GET", body, auth = true, fallback = "Something went wrong. Try again." } = {}) {
	const headers = {};
	if (auth) headers.Authorization = `Bearer ${getValidTokenOrThrow()}`;
	if (body !== undefined) headers["Content-Type"] = "application/json";

	const response = await fetch(`${API_URL}${path}`, {
		method,
		headers,
		...(body !== undefined && { body: JSON.stringify(body) }),
	});

	if (!response.ok) throw await toError(response, fallback);
	return response;
}

export async function apiJson(path, options) {
	const response = await apiFetch(path, options);
	return response.status === 204 ? null : response.json();
}
