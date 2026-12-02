import { AsyncLocalStorage } from "node:async_hooks";

/** Who and what a log line belongs to; set once per request or WebSocket command. */
export interface LogContext {
	correlationId: string;
	userId?: string;
	sessionId?: string;
}

const storage = new AsyncLocalStorage<LogContext>();

export function runWithLogContext<T>(context: LogContext, fn: () => T): T {
	return storage.run(context, fn);
}

export function currentLogContext(): LogContext | undefined {
	return storage.getStore();
}

/** Adds the user and session once auth has identified them (milestone 1.3). */
export function setLogIdentity(identity: { userId?: string; sessionId?: string }): void {
	const context = storage.getStore();
	if (context === undefined) return;
	if (identity.userId !== undefined) context.userId = identity.userId;
	if (identity.sessionId !== undefined) context.sessionId = identity.sessionId;
}
