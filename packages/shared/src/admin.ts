import { z } from "zod";
import { logLevelSchema } from "./logs.ts";

/** Password-reset links are valid for 24 hours (story E1.4, ADR 0016). */
export const PASSWORD_RESET_TTL_MS = 24 * 60 * 60 * 1000;

/** Largest backup accepted for a restore (ADR 0016). */
export const RESTORE_MAX_BYTES = 1024 * 1024 * 1024;

/** A user as the admin dashboard lists them (story E1.3). */
export const adminUserSchema = z.object({
	id: z.string(),
	username: z.string(),
	isAdmin: z.boolean(),
	createdAt: z.number().int(),
	lastSignInAt: z.number().int().nullable(),
	disabledAt: z.number().int().nullable(),
});
export type AdminUser = z.infer<typeof adminUserSchema>;

export const listUsersResponseSchema = z.object({ users: z.array(adminUserSchema) });
export type ListUsersResponse = z.infer<typeof listUsersResponseSchema>;

/** The token is returned once; only its hash is stored. */
export const createResetLinkResponseSchema = z.object({
	token: z.string(),
	expiresAt: z.number().int(),
});
export type CreateResetLinkResponse = z.infer<typeof createResetLinkResponseSchema>;

/** `GET /api/password-resets/:token` for a usable link. */
export const resetCheckResponseSchema = z.object({
	username: z.string(),
	expiresAt: z.number().int(),
});
export type ResetCheckResponse = z.infer<typeof resetCheckResponseSchema>;

export function resetPasswordPath(token: string): string {
	return `/reset-password/${encodeURIComponent(token)}`;
}

/** Filters of the admin log viewer (story E13.3): user, session, correlation ID, time. */
export const logQuerySchema = z.object({
	userId: z.string().min(1).max(64).optional(),
	sessionId: z.string().min(1).max(64).optional(),
	correlationId: z.string().min(1).max(64).optional(),
	level: logLevelSchema.or(z.literal("fatal")).optional(),
	from: z.coerce.number().int().nonnegative().optional(),
	to: z.coerce.number().int().nonnegative().optional(),
	/** Rows older than this id: the next page. */
	before: z.coerce.number().int().positive().optional(),
	limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type LogQuery = z.input<typeof logQuerySchema>;

export const logEntrySchema = z.object({
	id: z.number().int(),
	ts: z.number().int(),
	level: z.string(),
	source: z.enum(["server", "client"]),
	userId: z.string().nullable(),
	username: z.string().nullable(),
	sessionId: z.string().nullable(),
	correlationId: z.string().nullable(),
	event: z.string(),
	meta: z.record(z.string(), z.unknown()).nullable(),
});
export type LogEntry = z.infer<typeof logEntrySchema>;

export const logPageSchema = z.object({
	entries: z.array(logEntrySchema),
	/** Pass as `before` for the next, older page; null when there is none. */
	nextBefore: z.number().int().nullable(),
});
export type LogPage = z.infer<typeof logPageSchema>;
