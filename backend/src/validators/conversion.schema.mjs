import { z } from "zod";

const ratio = (name) =>
	z.coerce
		.number({ message: `${name} must be a number` })
		.int(`${name} must be a whole number`)
		.min(1, `${name} must be at least 1`)
		.max(1000, `${name} must be at most 1000`);

export const conversionSchema = z.object({
	intoSymbol: z.string().trim().min(1, "Choose the stock these shares became"),
	ratioFrom: ratio("ratioFrom"),
	ratioTo: ratio("ratioTo"),
	extraPerShare: z.coerce.number({ message: "extraPerShare must be a number" }).min(0, "extraPerShare cannot be negative").default(0),
	date: z.coerce
		.date({ message: "date must be a date" })
		.refine((d) => d.getTime() <= Date.now() + 24 * 60 * 60 * 1000, "The conversion date cannot be in the future"),
});
