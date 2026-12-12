import { apiJson } from "./request.mjs";

// The server forwards the message, so the recipient address never reaches the browser.
export const sendContactMessage = (message) =>
	apiJson("/api/contact", { method: "POST", body: message, auth: false, fallback: "Your message could not be sent. Try again." });
