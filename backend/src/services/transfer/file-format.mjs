import { createHash } from "node:crypto";

// The message is shown to the user, so it should say what is wrong with the file.
export class FileFormatError extends Error {}

export const hashContent = (content) => createHash("sha256").update(content).digest("hex");

export const normalizeSymbol = (name) => String(name ?? "").trim().toUpperCase();
