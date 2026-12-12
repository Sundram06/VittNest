import http from "node:http";
import https from "node:https";
import { isProduction } from "./env.mjs";

// Some networks return only AAAA records for Google but have no IPv6 route, so
// the OAuth token exchange hangs and sign-in returns 500. PREFER_IPV4=false
// turns this off; true forces it in production too.
export const preferIPv4 = () => {
	const flag = process.env.PREFER_IPV4;
	const on = flag === "true" || (flag !== "false" && !isProduction);
	if (!on) return false;

	http.globalAgent.options.family = 4;
	https.globalAgent.options.family = 4;
	return true;
};
