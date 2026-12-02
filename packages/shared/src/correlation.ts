import { z } from "zod";

/**
 * One correlation ID follows a user action from the browser to the HTTP request or
 * WebSocket command, the database write and every resulting event (story E13.3).
 */
export const CORRELATION_HEADER = "x-correlation-id";

export const correlationIdSchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
export type CorrelationId = z.infer<typeof correlationIdSchema>;

export function newCorrelationId(): CorrelationId {
	return crypto.randomUUID();
}

/** Returns the value if it is a valid correlation ID, otherwise a new one. */
export function correlationIdOrNew(value: string | null | undefined): CorrelationId {
	return value != null && correlationIdSchema.safeParse(value).success ? value : newCorrelationId();
}
