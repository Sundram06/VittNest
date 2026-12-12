import { LoginCode } from "../models/index.mjs";
import { randomToken, sha256 } from "../utils/crypto.mjs";

const LOGIN_CODE_TTL_MS = 60 * 1000;

export const createLoginCode = async (userId) => {
	const code = randomToken();
	await LoginCode.create({
		codeHash: sha256(code),
		userId,
		expiresAt: new Date(Date.now() + LOGIN_CODE_TTL_MS),
	});
	return code;
};

export const redeemLoginCode = async (code) => {
	const doc = await LoginCode.findOneAndDelete({
		codeHash: sha256(code),
		expiresAt: { $gt: new Date() },
	});
	return doc ? doc.userId : null;
};
