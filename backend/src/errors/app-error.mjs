export class AppError extends Error {
	// `message` is shown to the user; `code` is what the frontend branches on.
	constructor(message, statusCode = 500, { code = null, details = null } = {}) {
		super(message);
		this.name = "AppError";
		this.statusCode = statusCode;
		this.code = code;
		this.details = details;
	}
}
