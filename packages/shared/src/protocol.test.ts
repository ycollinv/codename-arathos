import { describe, expect, test } from "bun:test";
import { clientMessageSchema, serverMessageSchema, topic, topicSchema } from "./protocol.ts";

describe("topics", () => {
	test("are kind:id with a short safe id", () => {
		expect(topic("campaign", "abc-123")).toBe("campaign:abc-123");
		expect(topicSchema.safeParse("campaign:abc_1").success).toBe(true);
		for (const bad of [
			"campaign",
			"Campaign:1",
			"campaign:",
			"campaign:a b",
			`x:${"a".repeat(65)}`,
		]) {
			expect(topicSchema.safeParse(bad).success).toBe(false);
		}
	});
});

describe("client messages", () => {
	test("accepts ping, subscriptions and commands", () => {
		const id = crypto.randomUUID();
		for (const message of [
			{ v: 1, kind: "ping" },
			{ v: 1, kind: "subscribe", topics: ["user:u1"] },
			{ v: 1, kind: "unsubscribe", topics: ["user:u1"] },
			{ v: 1, kind: "command", id, type: "wiki.save", payload: {} },
		]) {
			expect(clientMessageSchema.safeParse(message).success).toBe(true);
		}
	});

	test("refuses commands without a UUID and unknown kinds", () => {
		expect(
			clientMessageSchema.safeParse({ v: 1, kind: "command", id: "1", type: "a.b", payload: {} })
				.success,
		).toBe(false);
		expect(clientMessageSchema.safeParse({ v: 1, kind: "dance" }).success).toBe(false);
	});
});

describe("server messages", () => {
	test("acks carry a result or an error code", () => {
		expect(
			serverMessageSchema.safeParse({ v: 1, kind: "ack", id: "x", ok: true, result: { n: 1 } })
				.success,
		).toBe(true);
		expect(
			serverMessageSchema.safeParse({
				v: 1,
				kind: "ack",
				id: "x",
				ok: false,
				code: "common.internal",
			}).success,
		).toBe(true);
		expect(
			serverMessageSchema.safeParse({ v: 1, kind: "ack", id: "x", ok: false, code: "nope" })
				.success,
		).toBe(false);
	});

	test("events have a positive sequence number", () => {
		const event = {
			v: 1,
			kind: "event",
			topic: "user:u1",
			type: "user.campaigns_changed",
			payload: {},
		};
		expect(serverMessageSchema.safeParse({ ...event, seq: 1 }).success).toBe(true);
		expect(serverMessageSchema.safeParse({ ...event, seq: 0 }).success).toBe(false);
	});
});
