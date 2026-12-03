import {
	CLOSE_PROTOCOL_MISMATCH,
	type ClientMessage,
	clientMessageSchema,
	type ErrorCode,
	PROTOCOL_VERSION,
	type ServerMessage,
	type Topic,
} from "@arathos/shared";
import { and, eq, lt } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "../db/client.ts";
import { processedCommands } from "../db/schema.ts";
import { AppError } from "../http/errors.ts";
import { currentLogContext, runWithLogContext } from "../logging/context.ts";
import { errorFields, type Logger } from "../logging/logger.ts";

/** Who a connection belongs to. */
export interface Viewer {
	userId: string;
	/** The sign-in session (its id, the token's hash). */
	sessionId: string;
}

/** One open WebSocket. */
export interface Connection {
	readonly id: string;
	readonly viewer: Viewer;
	send(message: ServerMessage): void;
	close(code: number, reason: string): void;
}

/**
 * A family of topics, such as `campaign:<id>`. Everything a viewer receives on it passes
 * through `canRead`, `snapshot` and `project`: the projection for live updates.
 */
export interface TopicDefinition {
	kind: string;
	canRead(viewer: Viewer, id: string): boolean;
	snapshot(viewer: Viewer, id: string): unknown;
	/** The event as this viewer sees it, or undefined to send them nothing. Default: as is. */
	project?(viewer: Viewer, id: string, type: string, payload: unknown): unknown;
}

export interface CommandContext {
	viewer: Viewer;
	/** The connection the command came on: locks end when it drops (E5.6). */
	connectionId: string;
	correlationId: string;
	/** The client sent it again after a drop (E10.3). */
	resent: boolean;
}

/**
 * A command a client can send. Handlers run inside the hub's transaction, together with
 * the record that makes a resent command answer from memory (E10.3), so they must not
 * open transactions of their own. Events they publish are sent only after the commit.
 */
export interface CommandDefinition<P = unknown, R = unknown> {
	type: string;
	payload: z.ZodType<P>;
	handle(context: CommandContext, payload: P): R;
}

/** What other services use to reach clients, without depending on the hub itself. */
export interface Realtime {
	publish(topic: Topic, type: string, payload?: unknown, correlationId?: string): void;
	/** Drops subscriptions to a topic whose viewers may no longer read it. */
	recheck(topic: Topic): void;
	closeSession(sessionId: string, code: number): void;
	closeUser(userId: string, code: number): void;
	closeOtherSessions(userId: string, keepSessionId: string, code: number): void;
	closeAll(code: number): void;
}

/** A Realtime that does nothing, for code paths without clients. */
export const noRealtime: Realtime = {
	publish() {},
	recheck() {},
	closeSession() {},
	closeUser() {},
	closeOtherSessions() {},
	closeAll() {},
};

/** Commands are remembered this long (E10.3). */
export const COMMAND_MEMORY_MS = 24 * 60 * 60 * 1000;

interface Subscription {
	seq: number;
}

interface PendingEvent {
	topic: Topic;
	type: string;
	payload: unknown;
	correlationId: string | undefined;
}

export interface RealtimeHubDeps {
	db: Db;
	logger: Logger;
	now?: () => number;
}

export class RealtimeHub implements Realtime {
	/** Changes on every server start: clients know sequence numbers began again. */
	readonly epoch = crypto.randomUUID();
	private readonly db: Db;
	private readonly logger: Logger;
	private readonly now: () => number;
	private readonly connections = new Map<Connection, Map<Topic, Subscription>>();
	private readonly topics = new Map<string, TopicDefinition>();
	private readonly commands = new Map<string, CommandDefinition>();
	/** Events published during a command, sent once its transaction commits. */
	private pending: PendingEvent[] | undefined;
	private readonly disconnectListeners: ((connectionId: string) => void)[] = [];
	private readonly presenceListeners: ((userId: string) => void)[] = [];

	constructor(deps: RealtimeHubDeps) {
		this.db = deps.db;
		this.logger = deps.logger;
		this.now = deps.now ?? Date.now;
	}

	registerTopic(definition: TopicDefinition): void {
		this.topics.set(definition.kind, definition);
	}

	registerCommand<P, R>(definition: CommandDefinition<P, R>): void {
		this.commands.set(definition.type, definition as CommandDefinition);
	}

	get connectionCount(): number {
		return this.connections.size;
	}

	// --- Connection lifecycle -------------------------------------------------------------

	connect(connection: Connection): void {
		this.connections.set(connection, new Map());
		connection.send({
			v: PROTOCOL_VERSION,
			kind: "welcome",
			userId: connection.viewer.userId,
			epoch: this.epoch,
		});
		this.log(connection, undefined, () =>
			this.logger.info({ connectionId: connection.id }, "ws.connected"),
		);
		for (const listener of this.presenceListeners) listener(connection.viewer.userId);
	}

	/** Called with a user's id whenever one of their connections opens or ends. */
	onPresenceChange(listener: (userId: string) => void): void {
		this.presenceListeners.push(listener);
	}

	/** Whether the user has any open connection (E7.4: connected or away). */
	isUserConnected(userId: string): boolean {
		for (const connection of this.connections.keys()) {
			if (connection.viewer.userId === userId) return true;
		}
		return false;
	}

	/** Called with the id of every connection that ends, however it ends. */
	onDisconnect(listener: (connectionId: string) => void): void {
		this.disconnectListeners.push(listener);
	}

	private dropped(connection: Connection): void {
		for (const listener of this.disconnectListeners) listener(connection.id);
		for (const listener of this.presenceListeners) listener(connection.viewer.userId);
	}

	disconnect(connection: Connection, code: number): void {
		if (!this.connections.delete(connection)) return;
		this.dropped(connection);
		this.log(connection, undefined, () =>
			this.logger.info({ connectionId: connection.id, code }, "ws.disconnected"),
		);
	}

	/** Handles one message from a client. */
	handle(connection: Connection, raw: string): void {
		let json: unknown;
		try {
			json = JSON.parse(raw);
		} catch {
			this.reject(connection, "protocol.invalid_message");
			return;
		}
		if (typeof json === "object" && json !== null && "v" in json && json.v !== PROTOCOL_VERSION) {
			this.reject(connection, "protocol.version_mismatch");
			connection.close(CLOSE_PROTOCOL_MISMATCH, "protocol version mismatch");
			return;
		}
		const parsed = clientMessageSchema.safeParse(json);
		if (!parsed.success) {
			this.reject(connection, "protocol.invalid_message");
			return;
		}
		const message = parsed.data;

		switch (message.kind) {
			case "ping":
				connection.send({ v: PROTOCOL_VERSION, kind: "pong" });
				return;
			case "subscribe":
				this.log(connection, undefined, () => this.subscribe(connection, message.topics));
				return;
			case "unsubscribe":
				for (const topic of message.topics) this.connections.get(connection)?.delete(topic);
				return;
			case "command":
				this.log(connection, message.correlationId, () => this.command(connection, message));
				return;
		}
	}

	// --- Topics ---------------------------------------------------------------------------

	private definition(topic: Topic): { definition: TopicDefinition; id: string } | undefined {
		const separator = topic.indexOf(":");
		const definition = this.topics.get(topic.slice(0, separator));
		return definition === undefined ? undefined : { definition, id: topic.slice(separator + 1) };
	}

	private subscribe(connection: Connection, topics: Topic[]): void {
		const subscriptions = this.connections.get(connection);
		if (subscriptions === undefined) return;
		for (const topic of topics) {
			const found = this.definition(topic);
			// An unknown topic and one the viewer can't read look the same (no hint).
			if (found === undefined || !found.definition.canRead(connection.viewer, found.id)) {
				subscriptions.delete(topic);
				connection.send({ v: PROTOCOL_VERSION, kind: "revoked", topic });
				continue;
			}
			subscriptions.set(topic, { seq: 0 });
			const data = found.definition.snapshot(connection.viewer, found.id);
			connection.send({ v: PROTOCOL_VERSION, kind: "snapshot", topic, seq: 0, data });
		}
		this.logger.info({ topics: topics.length }, "ws.subscribed");
	}

	/** Sends an event to every subscriber, projected for each; held until a command commits. */
	publish(
		topic: Topic,
		type: string,
		payload: unknown = {},
		// Events carry the correlation ID of the request or command that caused them (E13.3).
		correlationId: string | undefined = currentLogContext()?.correlationId,
	): void {
		if (this.pending !== undefined) {
			this.pending.push({ topic, type, payload, correlationId });
			return;
		}
		const found = this.definition(topic);
		if (found === undefined) return;
		for (const [connection, subscriptions] of this.connections) {
			const subscription = subscriptions.get(topic);
			if (subscription === undefined) continue;
			const projected =
				found.definition.project === undefined
					? payload
					: found.definition.project(connection.viewer, found.id, type, payload);
			if (projected === undefined) continue;
			subscription.seq += 1;
			connection.send({
				v: PROTOCOL_VERSION,
				kind: "event",
				topic,
				seq: subscription.seq,
				type,
				payload: projected,
				...(correlationId === undefined ? {} : { correlationId }),
			});
		}
	}

	recheck(topic: Topic): void {
		const found = this.definition(topic);
		if (found === undefined) return;
		for (const [connection, subscriptions] of this.connections) {
			if (subscriptions.has(topic) && !found.definition.canRead(connection.viewer, found.id)) {
				subscriptions.delete(topic);
				connection.send({ v: PROTOCOL_VERSION, kind: "revoked", topic });
			}
		}
	}

	// --- Commands -------------------------------------------------------------------------

	private command(
		connection: Connection,
		message: Extract<ClientMessage, { kind: "command" }>,
	): void {
		const started = performance.now();
		const { userId } = connection.viewer;
		const done = (outcome: string) =>
			this.logger.info(
				{
					type: message.type,
					outcome,
					durationMs: Math.round((performance.now() - started) * 10) / 10,
				},
				"ws.command",
			);

		const seen = this.db
			.select()
			.from(processedCommands)
			.where(and(eq(processedCommands.userId, userId), eq(processedCommands.commandId, message.id)))
			.get();
		if (seen !== undefined) {
			connection.send(
				seen.errorCode === null
					? {
							v: PROTOCOL_VERSION,
							kind: "ack",
							id: message.id,
							ok: true,
							result: JSON.parse(seen.resultJson ?? "null"),
						}
					: {
							v: PROTOCOL_VERSION,
							kind: "ack",
							id: message.id,
							ok: false,
							code: seen.errorCode as ErrorCode,
						},
			);
			done("duplicate");
			return;
		}

		const definition = this.commands.get(message.type);
		if (definition === undefined) {
			connection.send({
				v: PROTOCOL_VERSION,
				kind: "ack",
				id: message.id,
				ok: false,
				code: "protocol.unknown_command",
			});
			done("unknown_command");
			return;
		}
		const payload = definition.payload.safeParse(message.payload);
		if (!payload.success) {
			connection.send({
				v: PROTOCOL_VERSION,
				kind: "ack",
				id: message.id,
				ok: false,
				code: "common.validation_failed",
			});
			done("invalid");
			return;
		}

		const context: CommandContext = {
			viewer: connection.viewer,
			connectionId: connection.id,
			correlationId: message.correlationId ?? crypto.randomUUID(),
			resent: message.resent === true,
		};
		const remember = (resultJson: string | null, errorCode: string | null) =>
			this.db
				.insert(processedCommands)
				.values({ userId, commandId: message.id, resultJson, errorCode, createdAt: this.now() })
				.run();

		this.pending = [];
		let events: PendingEvent[] = [];
		try {
			const result = this.db.$client.transaction(() => {
				const value = definition.handle(context, payload.data);
				remember(JSON.stringify(value ?? null), null);
				return value;
			})();
			events = this.pending;
			this.pending = undefined;
			connection.send({
				v: PROTOCOL_VERSION,
				kind: "ack",
				id: message.id,
				ok: true,
				result: result ?? null,
			});
			for (const event of events)
				this.publish(event.topic, event.type, event.payload, event.correlationId);
			done("ok");
		} catch (error) {
			this.pending = undefined;
			if (error instanceof AppError) {
				// A refusal is an answer too: a resent copy gets the same one.
				remember(null, error.code);
				connection.send({
					v: PROTOCOL_VERSION,
					kind: "ack",
					id: message.id,
					ok: false,
					code: error.code,
				});
				done(error.code);
				return;
			}
			this.logger.error(errorFields(error), "ws.command_failed");
			connection.send({
				v: PROTOCOL_VERSION,
				kind: "ack",
				id: message.id,
				ok: false,
				code: "common.internal",
			});
			done("error");
		}
	}

	/** Forgets commands older than a day; returns how many went. */
	purgeCommands(): number {
		const cutoff = this.now() - COMMAND_MEMORY_MS;
		return this.db
			.delete(processedCommands)
			.where(lt(processedCommands.createdAt, cutoff))
			.returning({ id: processedCommands.commandId })
			.all().length;
	}

	// --- Closing --------------------------------------------------------------------------

	private closeWhere(test: (connection: Connection) => boolean, code: number): void {
		for (const connection of [...this.connections.keys()]) {
			if (!test(connection)) continue;
			this.connections.delete(connection);
			this.dropped(connection);
			connection.close(code, "closed by the server");
		}
	}

	closeSession(sessionId: string, code: number): void {
		this.closeWhere((c) => c.viewer.sessionId === sessionId, code);
	}

	closeUser(userId: string, code: number): void {
		this.closeWhere((c) => c.viewer.userId === userId, code);
	}

	closeOtherSessions(userId: string, keepSessionId: string, code: number): void {
		this.closeWhere(
			(c) => c.viewer.userId === userId && c.viewer.sessionId !== keepSessionId,
			code,
		);
	}

	closeAll(code: number): void {
		this.closeWhere(() => true, code);
	}

	// --- Helpers --------------------------------------------------------------------------

	private reject(connection: Connection, code: ErrorCode): void {
		connection.send({ v: PROTOCOL_VERSION, kind: "error", code });
	}

	/** Runs work with the connection's identity in the log context. */
	private log(connection: Connection, correlationId: string | undefined, work: () => void): void {
		runWithLogContext(
			{
				correlationId: correlationId ?? crypto.randomUUID(),
				userId: connection.viewer.userId,
				sessionId: connection.viewer.sessionId.slice(0, 16),
			},
			work,
		);
	}
}
