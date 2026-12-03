import { z } from "zod";
import { correlationIdSchema } from "./correlation.ts";
import { errorCodeSchema } from "./errors.ts";

/**
 * The realtime protocol (stories E10, E13.5, ADR 0019): one WebSocket per tab, one
 * versioned envelope. Clients send commands up and subscribe to topics; the server sends
 * snapshots and events already projected for the viewer.
 */
export const PROTOCOL_VERSION = 1;

/** `campaign:<id>`, `page:<id>`, `live:<id>`, `user:<id>`. */
export const topicSchema = z.string().regex(/^[a-z]+:[A-Za-z0-9_-]{1,64}$/);
export type Topic = z.infer<typeof topicSchema>;

/** Namespaced message types: `campaign.members_changed`, `widget.party.entry_added`. */
export const messageTypeSchema = z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/);

/** Heartbeat about every 15 seconds; a connection silent for 45 seconds is closed. */
export const HEARTBEAT_INTERVAL_MS = 15_000;
export const IDLE_TIMEOUT_SECONDS = 45;

const envelope = { v: z.literal(PROTOCOL_VERSION) };

// --- Client to server -------------------------------------------------------------------

export const clientMessageSchema = z.discriminatedUnion("kind", [
	z.object({ ...envelope, kind: z.literal("ping") }),
	z.object({
		...envelope,
		kind: z.literal("subscribe"),
		topics: z.array(topicSchema).min(1).max(50),
	}),
	z.object({
		...envelope,
		kind: z.literal("unsubscribe"),
		topics: z.array(topicSchema).min(1).max(50),
	}),
	z.object({
		...envelope,
		kind: z.literal("command"),
		/** Client-generated; a resent command with the same id is applied once (E10.3). */
		id: z.string().uuid(),
		type: messageTypeSchema,
		payload: z.unknown(),
		correlationId: correlationIdSchema.optional(),
		/** Set when the client sends it again after a drop (E10.3). */
		resent: z.boolean().optional(),
	}),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

// --- Server to client -------------------------------------------------------------------

export const serverMessageSchema = z.discriminatedUnion("kind", [
	z.object({
		...envelope,
		kind: z.literal("welcome"),
		userId: z.string(),
		/** Changes when the server restarts; sequence numbers start again then. */
		epoch: z.string(),
	}),
	z.object({ ...envelope, kind: z.literal("pong") }),
	z.object({
		...envelope,
		kind: z.literal("snapshot"),
		topic: topicSchema,
		/** The event sequence continues from here on this subscription. */
		seq: z.number().int().nonnegative(),
		data: z.unknown(),
	}),
	z.object({
		...envelope,
		kind: z.literal("event"),
		topic: topicSchema,
		/** Increases by one per event on this subscription; a gap means a missed event. */
		seq: z.number().int().positive(),
		type: messageTypeSchema,
		payload: z.unknown(),
		correlationId: correlationIdSchema.optional(),
	}),
	/** The outcome of a command: its result, or the error code it failed with. */
	z.discriminatedUnion("ok", [
		z.object({
			...envelope,
			kind: z.literal("ack"),
			id: z.string(),
			ok: z.literal(true),
			result: z.unknown(),
		}),
		z.object({
			...envelope,
			kind: z.literal("ack"),
			id: z.string(),
			ok: z.literal(false),
			code: errorCodeSchema,
		}),
	]),
	/** A topic the viewer may no longer read, or one they asked for but can't read. */
	z.object({ ...envelope, kind: z.literal("revoked"), topic: topicSchema }),
	z.object({ ...envelope, kind: z.literal("error"), code: errorCodeSchema }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

/** Close codes the server uses; the client reconnects after any of them except these. */
export const CLOSE_SIGNED_OUT = 4001;
export const CLOSE_PROTOCOL_MISMATCH = 4002;

export function topic(kind: "campaign" | "page" | "live" | "user", id: string): Topic {
	return `${kind}:${id}`;
}

/** Live update payloads for the campaign and user topics (milestone 3.1). */
export const CAMPAIGN_UPDATED = "campaign.updated";
export const CAMPAIGN_MEMBERS_CHANGED = "campaign.members_changed";
/** Something on a wiki page changed; sent only to people who can read it (ADR 0020). */
export const WIKI_PAGE_CHANGED = "wiki.page_changed";
export const USER_CAMPAIGNS_CHANGED = "user.campaigns_changed";
