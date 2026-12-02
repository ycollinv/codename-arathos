import { z } from "zod";
import { correlationIdSchema } from "./correlation.ts";

/**
 * Every error the server can return, as a code. The server never sends sentences;
 * the web app translates each code with the i18next key `errors.<code>`.
 * Codes are namespaced per feature, e.g. `wiki.section.locked`.
 */
export const ERROR_CODES = [
	"common.internal",
	"common.not_found",
	"common.validation_failed",
	"common.payload_too_large",
] as const;

export const errorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

/** Body of every error response from the HTTP API. */
export const errorResponseSchema = z.object({
	error: z.object({
		code: errorCodeSchema,
		correlationId: correlationIdSchema,
	}),
});
export type ErrorResponse = z.infer<typeof errorResponseSchema>;
