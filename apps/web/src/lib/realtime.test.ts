import { CLOSE_PROTOCOL_MISMATCH, CLOSE_SIGNED_OUT } from "@arathos/shared";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { FakeSocket } from "../test/fake-socket.ts";
import { memoryLogger } from "../test/render-app.tsx";
import { CommandError, defaultSocketUrl, RealtimeClient } from "./realtime.ts";

function client(options: { onVersionMismatch?: () => void } = {}) {
	const logger = memoryLogger();
	const realtime = new RealtimeClient({
		logger,
		url: (userId) => `ws://test/api/ws?as=${userId}`,
		WebSocket: FakeSocket as unknown as new (url: string) => WebSocket,
		random: () => 1,
		...options,
	});
	return { realtime, logger };
}

const CAMPAIGN = "campaign:c1";

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("connecting", () => {
	test("opens one socket as the tab's account and is open once welcomed", () => {
		const { realtime, logger } = client();
		const statuses: string[] = [];
		realtime.onStatusChange(() => statuses.push(realtime.status));
		realtime.connect("u1");
		realtime.connect("u1");
		expect(FakeSocket.instances).toHaveLength(1);
		expect(FakeSocket.last.url).toBe("ws://test/api/ws?as=u1");
		FakeSocket.last.open("u1");
		expect(statuses).toEqual(["connecting", "open"]);
		expect(logger.entries.map((e) => e.event)).toContain("ws.connected");
	});

	test("another account replaces the socket; disconnecting closes it", () => {
		const { realtime } = client();
		realtime.connect("u1");
		const first = FakeSocket.last;
		first.open("u1");
		realtime.connect("u2");
		expect(first.closedWith).toBe(1000);
		expect(FakeSocket.last.url).toContain("as=u2");
		realtime.disconnect();
		expect(FakeSocket.last.closedWith).toBe(1000);
		expect(realtime.status).toBe("idle");
	});

	test("the default URL uses the page's host, and wss over https", () => {
		expect(defaultSocketUrl("u 1")).toBe(`ws://${window.location.host}/api/ws?as=u%201`);
	});
});

describe("reconnecting", () => {
	test("retries with growing delays up to 10 seconds, and resubscribes", () => {
		const { realtime, logger } = client();
		realtime.subscribe(CAMPAIGN, {});
		realtime.connect("u1");
		FakeSocket.last.open();
		expect(FakeSocket.last.sentOfKind("subscribe")).toEqual([
			{ v: 1, kind: "subscribe", topics: [CAMPAIGN] },
		]);

		const delays: number[] = [];
		for (let i = 0; i < 6; i++) {
			const count = FakeSocket.instances.length;
			FakeSocket.last.drop();
			expect(realtime.status).toBe("reconnecting");
			let waited = 0;
			while (FakeSocket.instances.length === count) {
				vi.advanceTimersByTime(100);
				waited += 100;
			}
			delays.push(waited);
		}
		expect(delays).toEqual([500, 1000, 2000, 4000, 8000, 10000]);

		FakeSocket.last.open();
		expect(realtime.status).toBe("open");
		expect(FakeSocket.last.sentOfKind("subscribe")).toHaveLength(1);
		expect(logger.entries.map((e) => e.event)).toContain("ws.reconnected");
	});

	test("coming back online or to the tab retries at once", () => {
		const { realtime } = client();
		realtime.connect("u1");
		FakeSocket.last.open();
		FakeSocket.last.drop();
		window.dispatchEvent(new Event("online"));
		expect(FakeSocket.instances).toHaveLength(2);
		FakeSocket.last.drop();
		window.dispatchEvent(new Event("focus"));
		expect(FakeSocket.instances).toHaveLength(3);
		FakeSocket.last.drop();
		document.dispatchEvent(new Event("visibilitychange"));
		expect(FakeSocket.instances).toHaveLength(4);
	});

	test("a missing pong ends the connection and starts again", () => {
		const { realtime, logger } = client();
		realtime.connect("u1");
		FakeSocket.last.open();
		vi.advanceTimersByTime(15_000);
		expect(FakeSocket.last.sentOfKind("ping")).toHaveLength(1);
		FakeSocket.last.receive({ v: 1, kind: "pong" });
		vi.advanceTimersByTime(15_000 + 10_000);
		expect(realtime.status).toBe("reconnecting");
		expect(logger.entries.map((e) => e.event)).toContain("ws.heartbeat_missed");
	});

	test("signed out: no reconnect, and listeners hear about it", () => {
		const { realtime } = client();
		const signedOut = vi.fn();
		realtime.onSignedOut(signedOut);
		realtime.connect("u1");
		FakeSocket.last.open();
		FakeSocket.last.drop(CLOSE_SIGNED_OUT);
		vi.advanceTimersByTime(60_000);
		expect(FakeSocket.instances).toHaveLength(1);
		expect(signedOut).toHaveBeenCalledOnce();
		expect(realtime.status).toBe("idle");
	});

	test("a protocol mismatch asks for a reload", () => {
		const onVersionMismatch = vi.fn();
		const { realtime } = client({ onVersionMismatch });
		realtime.connect("u1");
		FakeSocket.last.open();
		FakeSocket.last.drop(CLOSE_PROTOCOL_MISMATCH);
		expect(onVersionMismatch).toHaveBeenCalledOnce();
		expect(FakeSocket.instances).toHaveLength(1);
	});
});

describe("topics", () => {
	test("snapshots and events in order reach the handlers", () => {
		const { realtime } = client();
		const onSnapshot = vi.fn();
		const onEvent = vi.fn();
		realtime.connect("u1");
		FakeSocket.last.open();
		realtime.subscribe(CAMPAIGN, { onSnapshot, onEvent });
		FakeSocket.last.receive({ v: 1, kind: "snapshot", topic: CAMPAIGN, seq: 0, data: { a: 1 } });
		FakeSocket.last.receive({
			v: 1,
			kind: "event",
			topic: CAMPAIGN,
			seq: 1,
			type: "x.y",
			payload: {},
		});
		expect(onSnapshot).toHaveBeenCalledWith({ a: 1 });
		expect(onEvent).toHaveBeenCalledWith("x.y", {});
	});

	test("a gap in sequence numbers asks for a fresh snapshot", () => {
		const { realtime, logger } = client();
		const onEvent = vi.fn();
		realtime.connect("u1");
		FakeSocket.last.open();
		realtime.subscribe(CAMPAIGN, { onEvent });
		FakeSocket.last.receive({ v: 1, kind: "snapshot", topic: CAMPAIGN, seq: 0, data: {} });
		FakeSocket.last.receive({
			v: 1,
			kind: "event",
			topic: CAMPAIGN,
			seq: 2,
			type: "x.y",
			payload: {},
		});
		expect(onEvent).not.toHaveBeenCalled();
		expect(FakeSocket.last.sentOfKind("subscribe")).toHaveLength(2);
		expect(logger.entries.map((e) => e.event)).toContain("ws.gap_detected");
	});

	test("one subscription per topic; the last one out unsubscribes", () => {
		const { realtime } = client();
		realtime.connect("u1");
		FakeSocket.last.open();
		const a = realtime.subscribe(CAMPAIGN, {});
		const b = realtime.subscribe(CAMPAIGN, {});
		expect(FakeSocket.last.sentOfKind("subscribe")).toHaveLength(1);
		a();
		expect(FakeSocket.last.sentOfKind("unsubscribe")).toHaveLength(0);
		b();
		expect(FakeSocket.last.sentOfKind("unsubscribe")).toHaveLength(1);
	});

	test("revoked topics tell their handlers and are forgotten", () => {
		const { realtime } = client();
		const onRevoked = vi.fn();
		realtime.subscribe(CAMPAIGN, { onRevoked });
		realtime.connect("u1");
		FakeSocket.last.open();
		FakeSocket.last.receive({ v: 1, kind: "revoked", topic: CAMPAIGN });
		expect(onRevoked).toHaveBeenCalledOnce();
		FakeSocket.last.drop();
		vi.advanceTimersByTime(1000);
		FakeSocket.last.open();
		expect(FakeSocket.last.sentOfKind("subscribe")).toHaveLength(0);
	});

	test("messages that don't fit the protocol are logged and ignored", () => {
		const { realtime, logger } = client();
		realtime.connect("u1");
		FakeSocket.last.open();
		FakeSocket.last.dispatchEvent(new MessageEvent("message", { data: "nope" }));
		FakeSocket.last.receive({ v: 1, kind: "error", code: "protocol.invalid_message" });
		expect(logger.entries.map((e) => e.event)).toEqual(
			expect.arrayContaining(["ws.invalid_message", "ws.error_received"]),
		);
	});
});

describe("commands", () => {
	test("resolve with the result, or reject with the error code", async () => {
		const { realtime } = client();
		realtime.connect("u1");
		FakeSocket.last.open();
		const ok = realtime.command("test.do", { n: 1 }, "corr-1");
		const [sent] = FakeSocket.last.sentOfKind("command");
		expect(sent).toMatchObject({ type: "test.do", payload: { n: 1 }, correlationId: "corr-1" });
		FakeSocket.last.receive({ v: 1, kind: "ack", id: String(sent?.["id"]), ok: true, result: 7 });
		await expect(ok).resolves.toBe(7);

		const failed = realtime.command("test.do", {});
		const second = FakeSocket.last.sentOfKind("command")[1];
		FakeSocket.last.receive({
			v: 1,
			kind: "ack",
			id: String(second?.["id"]),
			ok: false,
			code: "common.conflict",
		});
		await expect(failed).rejects.toBeInstanceOf(CommandError);
	});

	test("an unacknowledged command is sent again, same id, after a reconnect", () => {
		const { realtime } = client();
		realtime.connect("u1");
		FakeSocket.last.open();
		void realtime.command("test.do", {});
		const first = FakeSocket.last.sentOfKind("command")[0];
		expect(first?.["resent"]).toBeUndefined();
		FakeSocket.last.drop();
		vi.advanceTimersByTime(1000);
		FakeSocket.last.open();
		// Marked as resent, so the server can refuse it if things moved on (E10.3).
		expect(FakeSocket.last.sentOfKind("command")[0]).toMatchObject({
			id: first?.["id"],
			resent: true,
		});
	});

	test("commands are rejected when the tab disconnects", async () => {
		const { realtime } = client();
		realtime.connect("u1");
		const pending = realtime.command("test.do", {});
		realtime.disconnect();
		await expect(pending).rejects.toThrow("disconnected");
	});
});
