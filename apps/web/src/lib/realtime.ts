import {
	CLOSE_PROTOCOL_MISMATCH,
	CLOSE_SIGNED_OUT,
	type ErrorCode,
	HEARTBEAT_INTERVAL_MS,
	PROTOCOL_VERSION,
	type ServerMessage,
	serverMessageSchema,
} from "@arathos/shared";
import type { ClientLogger } from "./logger.ts";

/**
 * The tab's one WebSocket (ADR 0019, epic E10). It reconnects by itself, follows topics
 * across reconnects, notices missed events, and resends commands until they are
 * acknowledged (the server applies each command once).
 *
 * Status: `idle` (no account), `connecting` (first attempt), `open`, `reconnecting`
 * (the connection was lost; the UI says so).
 */
export type RealtimeStatus = "idle" | "connecting" | "open" | "reconnecting";

export interface TopicHandlers {
	/** The topic's current state: on subscribing, and again after a reconnect or a gap. */
	onSnapshot?(data: unknown): void;
	onEvent?(type: string, payload: unknown): void;
	/** The viewer can't (or can no longer) read the topic. */
	onRevoked?(): void;
}

export class CommandError extends Error {
	constructor(readonly code: ErrorCode) {
		super(code);
		this.name = "CommandError";
	}
}

export interface RealtimeClientOptions {
	logger: ClientLogger;
	/** The socket URL for an account. */
	url?: (userId: string) => string;
	WebSocket?: new (url: string) => WebSocket;
	/** The server speaks another protocol version: the page must reload. */
	onVersionMismatch?: () => void;
	random?: () => number;
}

const BACKOFF_MIN_MS = 500;
const BACKOFF_MAX_MS = 10_000;
/** A pong later than this after a ping means the connection is dead. */
const PONG_TIMEOUT_MS = 10_000;

interface TopicState {
	handlers: Set<TopicHandlers>;
	/** Last sequence number seen; undefined until the snapshot arrives. */
	seq: number | undefined;
}

interface PendingCommand {
	message: {
		v: number;
		kind: "command";
		id: string;
		type: string;
		payload: unknown;
		correlationId?: string;
	};
	resolve(result: unknown): void;
	reject(error: Error): void;
}

export function defaultSocketUrl(userId: string): string {
	const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
	return `${protocol}//${window.location.host}/api/ws?as=${encodeURIComponent(userId)}`;
}

export class RealtimeClient {
	private readonly options: Required<Omit<RealtimeClientOptions, "onVersionMismatch">> &
		Pick<RealtimeClientOptions, "onVersionMismatch">;
	private socket: WebSocket | undefined;
	private userId: string | undefined;
	private attempt = 0;
	private retryTimer: ReturnType<typeof setTimeout> | undefined;
	private pingTimer: ReturnType<typeof setInterval> | undefined;
	private pongTimer: ReturnType<typeof setTimeout> | undefined;
	private readonly topics = new Map<string, TopicState>();
	private readonly commands = new Map<string, PendingCommand>();
	private readonly listeners = new Set<() => void>();
	private readonly signedOutListeners = new Set<() => void>();
	private currentStatus: RealtimeStatus = "idle";
	private readonly wake = () => {
		if (this.userId !== undefined && this.socket === undefined) this.retryNow();
	};
	private readonly onVisibility = () => {
		if (document.visibilityState === "visible") this.wake();
	};

	constructor(options: RealtimeClientOptions) {
		this.options = {
			url: defaultSocketUrl,
			WebSocket: globalThis.WebSocket,
			random: Math.random,
			...options,
		};
	}

	get status(): RealtimeStatus {
		return this.currentStatus;
	}

	/** For useSyncExternalStore. */
	onStatusChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/** Called when the server closes the socket because the session ended. */
	onSignedOut(listener: () => void): () => void {
		this.signedOutListeners.add(listener);
		return () => this.signedOutListeners.delete(listener);
	}

	/** Connects as this account; a different account replaces the connection. */
	connect(userId: string): void {
		if (this.userId === userId) return;
		this.disconnect();
		this.userId = userId;
		window.addEventListener("online", this.wake);
		window.addEventListener("focus", this.wake);
		document.addEventListener("visibilitychange", this.onVisibility);
		this.setStatus("connecting");
		this.open();
	}

	/** Closes the connection and stops reconnecting (no account in this tab). */
	disconnect(): void {
		if (this.userId === undefined) return;
		this.userId = undefined;
		window.removeEventListener("online", this.wake);
		window.removeEventListener("focus", this.wake);
		document.removeEventListener("visibilitychange", this.onVisibility);
		clearTimeout(this.retryTimer);
		this.stopHeartbeat();
		const socket = this.socket;
		this.socket = undefined;
		socket?.close(1000, "closed by the client");
		for (const topic of this.topics.values()) topic.seq = undefined;
		for (const command of this.commands.values()) command.reject(new Error("disconnected"));
		this.commands.clear();
		this.attempt = 0;
		this.setStatus("idle");
	}

	/** Follows a topic until the returned function is called. */
	subscribe(topic: string, handlers: TopicHandlers): () => void {
		let state = this.topics.get(topic);
		if (state === undefined) {
			state = { handlers: new Set(), seq: undefined };
			this.topics.set(topic, state);
			this.sendSubscribe([topic]);
		}
		state.handlers.add(handlers);
		return () => {
			const current = this.topics.get(topic);
			if (current === undefined) return;
			current.handlers.delete(handlers);
			if (current.handlers.size > 0) return;
			this.topics.delete(topic);
			this.send({ v: PROTOCOL_VERSION, kind: "unsubscribe", topics: [topic] });
		};
	}

	/**
	 * Sends a command and resolves with its result. Until it is acknowledged it is sent
	 * again after every reconnect, under the same id, so it is applied once.
	 */
	command(type: string, payload: unknown, correlationId?: string): Promise<unknown> {
		const id = crypto.randomUUID();
		return new Promise((resolve, reject) => {
			const message = {
				v: PROTOCOL_VERSION,
				kind: "command" as const,
				id,
				type,
				payload,
				...(correlationId === undefined ? {} : { correlationId }),
			};
			this.commands.set(id, { message, resolve, reject });
			this.send(message);
		});
	}

	// --- Connection --------------------------------------------------------------------

	private open(): void {
		const userId = this.userId;
		if (userId === undefined) return;
		const socket = new this.options.WebSocket(this.options.url(userId));
		this.socket = socket;
		socket.addEventListener("message", (event) => {
			if (this.socket === socket) this.receive(String(event.data));
		});
		socket.addEventListener("close", (event) => {
			if (this.socket === socket) this.closed(event.code);
		});
	}

	private closed(code: number): void {
		this.socket = undefined;
		this.stopHeartbeat();
		for (const topic of this.topics.values()) topic.seq = undefined;
		this.options.logger.log("info", "ws.closed", { code });
		if (code === CLOSE_SIGNED_OUT) {
			this.disconnect();
			for (const listener of this.signedOutListeners) listener();
			return;
		}
		if (code === CLOSE_PROTOCOL_MISMATCH) {
			this.disconnect();
			this.options.onVersionMismatch?.();
			return;
		}
		this.setStatus("reconnecting");
		this.scheduleRetry();
	}

	private scheduleRetry(): void {
		clearTimeout(this.retryTimer);
		const base = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** this.attempt);
		// Jitter, so a restarted server isn't hit by every tab at once.
		const delay = Math.round(base * (0.5 + this.options.random() / 2));
		this.attempt += 1;
		this.retryTimer = setTimeout(() => this.open(), delay);
	}

	private retryNow(): void {
		clearTimeout(this.retryTimer);
		this.open();
	}

	private receive(raw: string): void {
		let message: ServerMessage;
		try {
			message = serverMessageSchema.parse(JSON.parse(raw));
		} catch {
			this.options.logger.log("warn", "ws.invalid_message");
			return;
		}
		switch (message.kind) {
			case "welcome":
				this.welcomed();
				return;
			case "pong":
				clearTimeout(this.pongTimer);
				this.pongTimer = undefined;
				return;
			case "snapshot": {
				const state = this.topics.get(message.topic);
				if (state === undefined) return;
				state.seq = message.seq;
				for (const handlers of state.handlers) handlers.onSnapshot?.(message.data);
				return;
			}
			case "event": {
				const state = this.topics.get(message.topic);
				if (state === undefined || state.seq === undefined) return;
				if (message.seq !== state.seq + 1) {
					// An event went missing: start the topic again from a fresh snapshot.
					this.options.logger.log("warn", "ws.gap_detected", {
						expected: state.seq + 1,
						received: message.seq,
					});
					state.seq = undefined;
					this.sendSubscribe([message.topic]);
					return;
				}
				state.seq = message.seq;
				for (const handlers of state.handlers) handlers.onEvent?.(message.type, message.payload);
				return;
			}
			case "revoked": {
				const state = this.topics.get(message.topic);
				if (state === undefined) return;
				this.topics.delete(message.topic);
				for (const handlers of state.handlers) handlers.onRevoked?.();
				return;
			}
			case "ack": {
				const pending = this.commands.get(message.id);
				if (pending === undefined) return;
				this.commands.delete(message.id);
				if (message.ok) pending.resolve(message.result);
				else pending.reject(new CommandError(message.code));
				return;
			}
			case "error":
				this.options.logger.log("warn", "ws.error_received", { code: message.code });
				return;
		}
	}

	private welcomed(): void {
		this.options.logger.log("info", this.attempt === 0 ? "ws.connected" : "ws.reconnected", {
			attempts: this.attempt,
		});
		this.attempt = 0;
		this.setStatus("open");
		this.startHeartbeat();
		if (this.topics.size > 0) this.sendSubscribe([...this.topics.keys()]);
		// Sent again after a drop: the server refuses them if what they change moved on (E10.3).
		for (const command of this.commands.values()) this.send({ ...command.message, resent: true });
	}

	private startHeartbeat(): void {
		this.stopHeartbeat();
		this.pingTimer = setInterval(() => {
			this.send({ v: PROTOCOL_VERSION, kind: "ping" });
			if (this.pongTimer !== undefined) return;
			this.pongTimer = setTimeout(() => {
				this.options.logger.log("warn", "ws.heartbeat_missed");
				// The connection is dead even if the browser hasn't noticed: start again.
				const socket = this.socket;
				if (socket === undefined) return;
				this.closed(1006);
				socket.close();
			}, PONG_TIMEOUT_MS);
		}, HEARTBEAT_INTERVAL_MS);
	}

	private stopHeartbeat(): void {
		clearInterval(this.pingTimer);
		clearTimeout(this.pongTimer);
		this.pingTimer = undefined;
		this.pongTimer = undefined;
	}

	private sendSubscribe(topics: string[]): void {
		this.send({ v: PROTOCOL_VERSION, kind: "subscribe", topics });
	}

	/** Sends when open; anything else is sent again on (re)connect. */
	private send(message: unknown): void {
		if (this.currentStatus !== "open" || this.socket === undefined) return;
		if (this.socket.readyState !== 1) return;
		this.socket.send(JSON.stringify(message));
	}

	private setStatus(status: RealtimeStatus): void {
		if (this.currentStatus === status) return;
		this.currentStatus = status;
		for (const listener of this.listeners) listener();
	}
}
