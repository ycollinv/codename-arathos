import {
	type ClientLogEntry,
	type CorrelationId,
	type LogLevel,
	type LogMeta,
	newCorrelationId,
} from "@arathos/shared";

/**
 * The web app's logger (story E13.3): navigation, user actions, WebSocket traffic and
 * errors are buffered and sent to the server in batches.
 *
 * Log what happened, never content: events are dotted identifiers and meta holds ids,
 * counts and outcomes, never Markdown, titles or metadata values.
 */
export interface ClientLogger {
	log(level: LogLevel, event: string, meta?: LogMeta, correlationId?: CorrelationId): void;
	/** Records a user action and returns the correlation ID that its requests should carry. */
	action(event: string, meta?: LogMeta): CorrelationId;
	error(event: string, error: unknown, correlationId?: CorrelationId): void;
	flush(): Promise<void>;
	/** Sends whatever is buffered without waiting, for when the page is being hidden. */
	flushNow(): void;
	stop(): void;
}

export interface ClientLoggerOptions {
	endpoint?: string;
	flushIntervalMs?: number;
	/** Entries that trigger an immediate send. */
	batchSize?: number;
	/** Entries kept while the server is unreachable; the oldest go first. */
	maxBuffered?: number;
	fetch?: typeof fetch;
	sendBeacon?: (url: string, data: Blob) => boolean;
	now?: () => number;
}

export function createClientLogger(options: ClientLoggerOptions = {}): ClientLogger {
	const endpoint = options.endpoint ?? "/api/logs";
	const batchSize = options.batchSize ?? 20;
	const maxBuffered = options.maxBuffered ?? 200;
	const now = options.now ?? Date.now;
	const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

	let buffer: ClientLogEntry[] = [];
	let inFlight: Promise<void> | undefined;

	const body = (entries: ClientLogEntry[]) => JSON.stringify({ entries });

	async function send(entries: ClientLogEntry[]): Promise<void> {
		try {
			const response = await doFetch(endpoint, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: body(entries),
				keepalive: true,
			});
			if (!response.ok && response.status >= 500) requeue(entries);
		} catch {
			requeue(entries);
		}
	}

	function requeue(entries: ClientLogEntry[]) {
		buffer = [...entries, ...buffer].slice(-maxBuffered);
	}

	function take(): ClientLogEntry[] {
		const entries = buffer.slice(0, 100);
		buffer = buffer.slice(100);
		return entries;
	}

	async function flush(): Promise<void> {
		if (inFlight !== undefined) await inFlight;
		if (buffer.length === 0) return;
		inFlight = send(take()).finally(() => {
			inFlight = undefined;
		});
		await inFlight;
	}

	function log(level: LogLevel, event: string, meta?: LogMeta, correlationId?: CorrelationId) {
		const entry: ClientLogEntry = { ts: now(), level, event };
		if (meta !== undefined) entry.meta = meta;
		if (correlationId !== undefined) entry.correlationId = correlationId;
		buffer.push(entry);
		if (buffer.length > maxBuffered) buffer = buffer.slice(-maxBuffered);
		if (buffer.length >= batchSize) void flush();
	}

	const timer = setInterval(() => void flush(), options.flushIntervalMs ?? 5000);

	return {
		log,
		action(event, meta) {
			const correlationId = newCorrelationId();
			log("info", event, meta, correlationId);
			return correlationId;
		},
		error(event, error, correlationId) {
			const errorName = error instanceof Error ? error.name : typeof error;
			log("error", event, { errorName }, correlationId);
		},
		flush,
		flushNow() {
			if (buffer.length === 0) return;
			const entries = take();
			const beacon =
				options.sendBeacon ??
				(typeof navigator !== "undefined" && "sendBeacon" in navigator
					? navigator.sendBeacon.bind(navigator)
					: undefined);
			const blob = new Blob([body(entries)], { type: "application/json" });
			if (beacon === undefined || !beacon(endpoint, blob)) void send(entries);
		},
		stop() {
			clearInterval(timer);
		},
	};
}

/** Records uncaught errors and sends the buffer when the page is hidden. Returns a cleanup. */
export function attachGlobalLogging(logger: ClientLogger, target: Window = window): () => void {
	const onError = (event: ErrorEvent) => logger.error("app.uncaught_error", event.error);
	const onRejection = (event: PromiseRejectionEvent) =>
		logger.error("app.unhandled_rejection", event.reason);
	const onHide = () => logger.flushNow();
	const onVisibility = () => {
		if (target.document.visibilityState === "hidden") logger.flushNow();
	};
	target.addEventListener("error", onError);
	target.addEventListener("unhandledrejection", onRejection);
	target.addEventListener("pagehide", onHide);
	target.document.addEventListener("visibilitychange", onVisibility);
	return () => {
		target.removeEventListener("error", onError);
		target.removeEventListener("unhandledrejection", onRejection);
		target.removeEventListener("pagehide", onHide);
		target.document.removeEventListener("visibilitychange", onVisibility);
	};
}
