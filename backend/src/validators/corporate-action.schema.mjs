import { z } from "zod";

const ratio = (name) =>
	z.coerce
		.number({ message: `${name} must be a number` })
		.int(`${name} must be a whole number`)
		.min(1, `${name} must be at least 1`)
		.max(1000, `${name} must be at most 1000`);

export const createCorporateActionSchema = z
	.object({
		stockId: z.string().trim().min(1, "stockId is required"),
		type: z.enum(["SPLIT", "BONUS"], { message: "type must be SPLIT or BONUS" }),
		exDate: z.coerce.date({ message: "exDate must be a date" }),
		ratioFrom: ratio("ratioFrom"),
		ratioTo: ratio("ratioTo"),
	})
	.refine((v) => v.ratioTo > v.ratioFrom, {
		message: "A split or bonus must increase the number of shares",
		path: ["ratioTo"],
	})
	// The replay applies an action to every trade dated after it, so a future ex-date
	// would scale today's holdings early.
	.refine((v) => v.exDate.getTime() <= Date.now() + 24 * 60 * 60 * 1000, {
		message: "The ex-date cannot be in the future",
		path: ["exDate"],
	});
