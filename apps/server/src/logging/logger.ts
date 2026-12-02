import pino, { type DestinationStream, type Logger } from "pino";
import { currentLogContext } from "./context.ts";

export type { Logger } from "pino";

export interface LoggerOptions {
	level: "debug" | "info" | "warn" | "error";
	/** Where JSON lines go; stdout and the logs table in production. */
	destinations: DestinationStream[];
}

/**
 * Structured JSON logger (pino). Every line carries `event` (a dotted identifier) and,
 * inside a request, the correlation ID, user and session from the log context.
 *
 * Log what happened, never content: no Markdown, titles or metadata values.
 */
export function createLogger(options: LoggerOptions): Logger {
	const streams = options.destinations.map((stream) => ({ stream, level: options.level }));
	return pino(
		{
			level: options.level,
			// No base fields: lines without `source` are the server's; browser lines add source "client".
			base: null,
			messageKey: "event",
			timestamp: pino.stdTimeFunctions.epochTime,
			formatters: { level: (label) => ({ level: label }) },
			mixin() {
				const context = currentLogContext();
				if (context === undefined) return {};
				return {
					correlationId: context.correlationId,
					...(context.userId === undefined ? {} : { userId: context.userId }),
					...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
				};
			},
		},
		pino.multistream(streams),
	);
}

/** Logs an error by its type and stack frames only: an error message can quote content. */
export function errorFields(error: unknown): { errorName: string; stack?: string } {
	if (!(error instanceof Error)) return { errorName: typeof error };
	const frames = error.stack
		?.split("\n")
		.filter((line) => line.trimStart().startsWith("at "))
		.join("\n");
	return frames ? { errorName: error.name, stack: frames } : { errorName: error.name };
}
