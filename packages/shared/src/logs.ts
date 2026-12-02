import { z } from "zod";
import { correlationIdSchema } from "./correlation.ts";

/**
 * Logs record what happened, never content: no Markdown, titles or metadata values
 * (story E13.3). Events are dotted identifiers; meta holds small scalar values such as
 * ids, counts, durations and outcomes.
 */
export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export const logLevelSchema = z.enum(LOG_LEVELS);
export type LogLevel = z.infer<typeof logLevelSchema>;

export const logEventSchema = z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/, {
	message: "events are dotted lowercase identifiers",
});

export const logMetaSchema = z
	.record(
		z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/),
		z.union([z.string().max(200), z.number(), z.boolean(), z.null()]),
	)
	.refine((meta) => Object.keys(meta).length <= 20, { message: "at most 20 meta keys" });
export type LogMeta = z.infer<typeof logMetaSchema>;

/** One entry recorded by the web app's logger. */
export const clientLogEntrySchema = z.object({
	ts: z.number().int().nonnegative(),
	level: logLevelSchema,
	event: logEventSchema.max(64),
	correlationId: correlationIdSchema.optional(),
	meta: logMetaSchema.optional(),
});
export type ClientLogEntry = z.infer<typeof clientLogEntrySchema>;

/** What the web app sends to `POST /api/logs`. */
export const clientLogBatchSchema = z.object({
	entries: z.array(clientLogEntrySchema).min(1).max(100),
});
export type ClientLogBatch = z.infer<typeof clientLogBatchSchema>;

/** Logs are kept this many days. */
export const LOG_RETENTION_DAYS = 14;
