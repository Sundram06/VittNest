import { z } from "zod";

const MAX_TOTAL_BYTES = 4 * 1024 * 1024;

const file = z.object({
	fileName: z.string().max(255).optional(),
	content: z.string({ message: "Choose a file to import" }).min(1, "The file is empty"),
});

const files = z
	.array(file, { message: "Choose a file to import" })
	.min(1, "Choose a file to import")
	.max(10, "Import at most 10 files at once")
	.refine((list) => list.reduce((sum, f) => sum + f.content.length, 0) <= MAX_TOTAL_BYTES, {
		message: "The files are too large together (4 MB max)",
	});

export const importPreviewSchema = z.object({ files });

export const importCommitSchema = z.object({
	files,
	choices: z.record(z.string(), z.enum(["keep", "merge", "replace"])).optional(),
	replaceAll: z.boolean().optional(),
	confirmReplaceAll: z.string().optional(),
});
