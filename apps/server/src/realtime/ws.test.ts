import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	CAMPAIGN_MEMBERS_CHANGED,
	CAMPAIGN_UPDATED,
	CLOSE_PROTOCOL_MISMATCH,
	CLOSE_SIGNED_OUT,
	PROTOCOL_VERSION,
	type ServerMessage,
	USER_CAMPAIGNS_CHANGED,
} from "@arathos/shared";
import { z } from "zod";
import { AppError } from "../http/errors.ts";
import {
	adminCookie,
	createTestApp,
	createUser,
	jsonRequest,
	serveTestApp,
	signIn,
	type TestApp,
} from "../test-utils.ts";

/** A test client: collects messages and lets a test wait for the next matching one. */
interface Client {
	socket: WebSocket;
	messages: ServerMessage[];
	next(
		kind: ServerMessage["kind"],
		test?: (message: ServerMessage) => boolean,
	): Promise<ServerMessage>;
	send(message: unknown): void;
	closed: Promise<number>;
}

let t: TestApp;
let server: { url: URL; stop(): Promise<void> };
const clients: Client[] = [];

beforeEach(() => {
	t = createTestApp();
	server = serveTestApp(t);
});

afterEach(async () => {
	for (const client of clients.splice(0)) client.socket.close();
	await server.stop();
	t.cleanup();
});

function wsUrl(as?: string): string {
	const url = new URL("/api/ws", server.url);
	url.protocol = "ws:";
	if (as !== undefined) url.searchParams.set("as", as);
	return url.toString();
}

async function connect(cookie: string, headers: Record<string, string> = {}): Promise<Client> {
	const socket = new WebSocket(wsUrl(), {
		headers: { cookie, origin: server.url.origin, ...headers },
	} as unknown as string[]);
	const messages: ServerMessage[] = [];
	const waiters: {
		kind: string;
		test: (m: ServerMessage) => boolean;
		resolve(m: ServerMessage): void;
	}[] = [];
	let seen = 0;
	const deliver = () => {
		for (const waiter of [...waiters]) {
			const index = messages.findIndex(
				(m, i) => i >= seen && m.kind === waiter.kind && waiter.test(m),
			);
			if (index === -1) continue;
			seen = index + 1;
			waiters.splice(waiters.indexOf(waiter), 1);
			waiter.resolve(messages[index] as ServerMessage);
		}
	};
	socket.addEventListener("message", (event) => {
		messages.push(JSON.parse(String(event.data)) as ServerMessage);
		deliver();
	});
	const closed = new Promise<number>((resolve) =>
		socket.addEventListener("close", (event) => resolve(event.code)),
	);
	const client: Client = {
		socket,
		messages,
		closed,
		next: (kind, test = () => true) =>
			new Promise((resolve, reject) => {
				waiters.push({ kind, test, resolve });
				deliver();
				setTimeout(() => reject(new Error(`no ${kind} message`)), 2000);
			}),
		send: (message) => socket.send(JSON.stringify(message)),
	};
	clients.push(client);
	await client.next("welcome");
	return client;
}

function subscribe(client: Client, ...topics: string[]) {
	client.send({ v: PROTOCOL_VERSION, kind: "subscribe", topics });
}

async function campaignWith(dmCookie: string, name = "Ashfall") {
	const response = await t.app.request("/api/campaigns", jsonRequest("POST", { name }, dmCookie));
	return ((await response.json()) as { id: string }).id;
}

describe("connecting", () => {
	test("a signed-in user is welcomed with their id", async () => {
		const { user, cookie } = await createUser(t, "mira");
		const client = await connect(cookie);
		expect(client.messages[0]).toMatchObject({ kind: "welcome", userId: user.id, v: 1 });
		expect(t.out.lines.some((l) => l["event"] === "ws.connected")).toBe(true);
	});

	test("without a session the upgrade is refused", async () => {
		const response = await fetch(new URL("/api/ws", server.url), {
			headers: {
				upgrade: "websocket",
				connection: "upgrade",
				"sec-websocket-version": "13",
				"sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
			},
		});
		expect(response.status).toBe(401);
	});

	test("another site can't open a socket with the user's cookie", async () => {
		const { cookie } = await createUser(t, "mira");
		const response = await fetch(new URL("/api/ws", server.url), {
			headers: {
				cookie,
				origin: "https://evil.example",
				"sec-fetch-site": "cross-site",
				upgrade: "websocket",
				connection: "upgrade",
				"sec-websocket-version": "13",
				"sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
			},
		});
		expect(response.status).toBe(403);
	});

	test("ping gets pong", async () => {
		const { cookie } = await createUser(t, "mira");
		const client = await connect(cookie);
		client.send({ v: PROTOCOL_VERSION, kind: "ping" });
		await client.next("pong");
	});
});

describe("protocol errors", () => {
	test("a message that isn't JSON or doesn't fit the protocol gets an error", async () => {
		const { cookie } = await createUser(t, "mira");
		const client = await connect(cookie);
		client.socket.send("not json");
		expect(await client.next("error")).toMatchObject({ code: "protocol.invalid_message" });
		client.send({ v: PROTOCOL_VERSION, kind: "dance" });
		expect(await client.next("error")).toMatchObject({ code: "protocol.invalid_message" });
	});

	test("another protocol version closes the socket so the client reloads", async () => {
		const { cookie } = await createUser(t, "mira");
		const client = await connect(cookie);
		client.send({ v: 99, kind: "ping" });
		expect(await client.next("error")).toMatchObject({ code: "protocol.version_mismatch" });
		expect(await client.closed).toBe(CLOSE_PROTOCOL_MISMATCH);
	});
});

describe("topics", () => {
	test("a member gets the campaign snapshot; anyone else gets revoked, like an unknown topic", async () => {
		const dm = await createUser(t, "mira");
		const stranger = await createUser(t, "olek");
		const id = await campaignWith(dm.cookie);

		const member = await connect(dm.cookie);
		subscribe(member, `campaign:${id}`);
		const snapshot = await member.next("snapshot");
		expect(snapshot).toMatchObject({ topic: `campaign:${id}`, seq: 0 });
		expect(JSON.stringify(snapshot)).toContain("Ashfall");

		const other = await connect(stranger.cookie);
		subscribe(other, `campaign:${id}`, "campaign:missing", "nothing:1");
		const revoked = [
			await other.next("revoked"),
			await other.next("revoked"),
			await other.next("revoked"),
		];
		expect(revoked.map((m) => (m as { topic: string }).topic)).toEqual([
			`campaign:${id}`,
			"campaign:missing",
			"nothing:1",
		]);
		expect(JSON.stringify(other.messages)).not.toContain("Ashfall");
	});

	test("the admin is no exception: not a member, no campaign", async () => {
		const dm = await createUser(t, "mira");
		const id = await campaignWith(dm.cookie);
		const admin = await connect(await adminCookie(t));
		subscribe(admin, `campaign:${id}`);
		await admin.next("revoked");
	});

	test("only the user themselves can follow user:<id>", async () => {
		const mira = await createUser(t, "mira");
		const olek = await createUser(t, "olek");
		const client = await connect(olek.cookie);
		subscribe(client, `user:${mira.user.id}`, `user:${olek.user.id}`);
		expect(await client.next("revoked")).toMatchObject({ topic: `user:${mira.user.id}` });
		expect(await client.next("snapshot")).toMatchObject({ topic: `user:${olek.user.id}` });
	});

	test("changes made over HTTP reach subscribers as numbered events without content", async () => {
		const dm = await createUser(t, "mira");
		const player = await createUser(t, "olek");
		const id = await campaignWith(dm.cookie);
		const client = await connect(dm.cookie);
		subscribe(client, `campaign:${id}`);
		await client.next("snapshot");
		const follower = await connect(player.cookie);
		subscribe(follower, `user:${player.user.id}`);
		await follower.next("snapshot");

		await t.app.request(
			`/api/campaigns/${id}/settings`,
			jsonRequest("PATCH", { name: "Secret name" }, dm.cookie),
		);
		const updated = await client.next("event");
		expect(updated).toMatchObject({ type: CAMPAIGN_UPDATED, seq: 1 });
		expect(JSON.stringify(updated)).not.toContain("Secret name");

		t.members.add(id, dm.user.id, player.user.id);
		expect(await client.next("event")).toMatchObject({ type: CAMPAIGN_MEMBERS_CHANGED, seq: 2 });
		expect(await follower.next("event")).toMatchObject({ type: USER_CAMPAIGNS_CHANGED, seq: 1 });
	});

	test("an unsubscribed topic gets no more events", async () => {
		const dm = await createUser(t, "mira");
		const id = await campaignWith(dm.cookie);
		const client = await connect(dm.cookie);
		subscribe(client, `campaign:${id}`);
		await client.next("snapshot");
		client.send({ v: PROTOCOL_VERSION, kind: "unsubscribe", topics: [`campaign:${id}`] });
		client.send({ v: PROTOCOL_VERSION, kind: "ping" });
		await client.next("pong");
		t.campaigns.updateSettings(id, dm.user.id, { name: "Later" });
		client.send({ v: PROTOCOL_VERSION, kind: "ping" });
		await client.next("pong");
		expect(client.messages.some((m) => m.kind === "event")).toBe(false);
	});

	test("a removed member's subscription is revoked at once (E3.6)", async () => {
		const dm = await createUser(t, "mira");
		const player = await createUser(t, "olek");
		const id = await campaignWith(dm.cookie);
		t.members.add(id, dm.user.id, player.user.id);
		const client = await connect(player.cookie);
		subscribe(client, `campaign:${id}`, `user:${player.user.id}`);
		await client.next("snapshot");
		await client.next("snapshot");

		t.members.remove(id, dm.user.id, player.user.id);
		expect(await client.next("revoked")).toMatchObject({ topic: `campaign:${id}` });
		expect(await client.next("event")).toMatchObject({ type: USER_CAMPAIGNS_CHANGED });
		t.campaigns.updateSettings(id, dm.user.id, { name: "After" });
		client.send({ v: PROTOCOL_VERSION, kind: "ping" });
		await client.next("pong");
		expect(client.messages.some((m) => m.kind === "event" && m.topic === `campaign:${id}`)).toBe(
			false,
		);
	});
});

describe("closing", () => {
	test("signing out closes that session's socket only (E2.4)", async () => {
		const { cookie } = await createUser(t, "mira");
		const other = await connect(await signIn(t, "mira", "player-password"));
		const client = await connect(cookie);
		await t.app.request("/api/auth/sign-out", jsonRequest("POST", undefined, cookie));
		expect(await client.closed).toBe(CLOSE_SIGNED_OUT);
		other.send({ v: PROTOCOL_VERSION, kind: "ping" });
		await other.next("pong");
	});

	test("changing the password closes the user's other sessions", async () => {
		const { cookie } = await createUser(t, "mira");
		const otherCookie = await signIn(t, "mira", "player-password");
		const other = await connect(otherCookie);
		const current = await connect(cookie);
		const response = await t.app.request(
			"/api/auth/password",
			jsonRequest(
				"POST",
				{ currentPassword: "player-password", newPassword: "a-new-password-1" },
				cookie,
			),
		);
		expect(response.status).toBeLessThan(300);
		expect(await other.closed).toBe(CLOSE_SIGNED_OUT);
		current.send({ v: PROTOCOL_VERSION, kind: "ping" });
		await current.next("pong");
	});

	test("disabling a user closes all their sockets", async () => {
		const { user, cookie } = await createUser(t, "mira");
		const client = await connect(cookie);
		t.users.disable(user.id);
		expect(await client.closed).toBe(CLOSE_SIGNED_OUT);
	});

	test("a reset link used closes the user's sockets", async () => {
		const { user, cookie } = await createUser(t, "mira");
		const client = await connect(cookie);
		const admin = t.db.query.users.findFirst({ where: (u, { eq }) => eq(u.isAdmin, true) }).sync();
		const { token } = t.users.createResetLink(user.id, admin?.id ?? "");
		await t.users.useResetLink(token, "a-new-password-1");
		expect(await client.closed).toBe(CLOSE_SIGNED_OUT);
	});

	test("closeAll closes everyone (used after a restore)", async () => {
		const { cookie } = await createUser(t, "mira");
		const client = await connect(cookie);
		t.realtime.closeAll(CLOSE_SIGNED_OUT);
		expect(await client.closed).toBe(CLOSE_SIGNED_OUT);
		expect(t.realtime.connectionCount).toBe(0);
	});
});

describe("commands", () => {
	const command = (id: string, type: string, payload: unknown) => ({
		v: PROTOCOL_VERSION,
		kind: "command",
		id,
		type,
		payload,
	});

	beforeEach(() => {
		let calls = 0;
		t.realtime.registerCommand({
			type: "test.rename",
			payload: z.object({ campaignId: z.string(), name: z.string() }),
			handle: ({ viewer }, payload) => {
				calls += 1;
				if (payload.name === "boom") throw new Error("boom");
				if (payload.name === "") throw new AppError("common.validation_failed");
				t.campaigns.updateSettings(payload.campaignId, viewer.userId, { name: payload.name });
				return { calls };
			},
		});
	});

	test("a command is applied once, even when sent again", async () => {
		const dm = await createUser(t, "mira");
		const id = await campaignWith(dm.cookie);
		const client = await connect(dm.cookie);
		subscribe(client, `campaign:${id}`);
		await client.next("snapshot");
		const commandId = crypto.randomUUID();
		client.send(command(commandId, "test.rename", { campaignId: id, name: "Renamed" }));
		expect(await client.next("ack")).toMatchObject({
			id: commandId,
			ok: true,
			result: { calls: 1 },
		});
		expect(await client.next("event")).toMatchObject({ type: CAMPAIGN_UPDATED });

		client.send(command(commandId, "test.rename", { campaignId: id, name: "Renamed" }));
		expect(await client.next("ack")).toMatchObject({
			id: commandId,
			ok: true,
			result: { calls: 1 },
		});
		expect(
			t.out.lines.some((l) => l["event"] === "ws.command" && l["outcome"] === "duplicate"),
		).toBe(true);
	});

	test("unknown, invalid and failing commands are acknowledged with an error code", async () => {
		const dm = await createUser(t, "mira");
		const id = await campaignWith(dm.cookie);
		const client = await connect(dm.cookie);

		client.send(command(crypto.randomUUID(), "test.nope", {}));
		expect(await client.next("ack")).toMatchObject({ ok: false, code: "protocol.unknown_command" });
		client.send(command(crypto.randomUUID(), "test.rename", { name: 3 }));
		expect(await client.next("ack")).toMatchObject({ ok: false, code: "common.validation_failed" });

		const refused = crypto.randomUUID();
		client.send(command(refused, "test.rename", { campaignId: id, name: "" }));
		expect(await client.next("ack")).toMatchObject({
			id: refused,
			ok: false,
			code: "common.validation_failed",
		});
		client.send(command(refused, "test.rename", { campaignId: id, name: "" }));
		expect(await client.next("ack")).toMatchObject({
			id: refused,
			ok: false,
			code: "common.validation_failed",
		});

		client.send(command(crypto.randomUUID(), "test.rename", { campaignId: id, name: "boom" }));
		expect(await client.next("ack")).toMatchObject({ ok: false, code: "common.internal" });
		expect(t.out.lines.some((l) => l["event"] === "ws.command_failed")).toBe(true);
	});

	test("a failed command changes nothing and publishes nothing", async () => {
		const dm = await createUser(t, "mira");
		const id = await campaignWith(dm.cookie);
		t.realtime.registerCommand({
			type: "test.half",
			payload: z.object({}),
			handle: ({ viewer }) => {
				t.campaigns.updateSettings(id, viewer.userId, { name: "Half done" });
				throw new AppError("common.conflict");
			},
		});
		const client = await connect(dm.cookie);
		subscribe(client, `campaign:${id}`);
		await client.next("snapshot");
		client.send(command(crypto.randomUUID(), "test.half", {}));
		expect(await client.next("ack")).toMatchObject({ ok: false, code: "common.conflict" });
		expect(t.campaigns.summaryFor(id, dm.user.id).name).toBe("Ashfall");
		expect(client.messages.some((m) => m.kind === "event")).toBe(false);
	});

	test("old remembered commands are purged after a day", async () => {
		const dm = await createUser(t, "mira");
		const id = await campaignWith(dm.cookie);
		const client = await connect(dm.cookie);
		client.send(command(crypto.randomUUID(), "test.rename", { campaignId: id, name: "X" }));
		await client.next("ack");
		expect(t.realtime.purgeCommands()).toBe(0);
		t.clock.now += 25 * 60 * 60 * 1000;
		expect(t.realtime.purgeCommands()).toBe(1);
	});
});

test("logs record socket events without content", async () => {
	const dm = await createUser(t, "mira");
	const id = await campaignWith(dm.cookie, "Very secret campaign");
	const client = await connect(dm.cookie);
	subscribe(client, `campaign:${id}`);
	await client.next("snapshot");
	client.socket.close();
	await client.closed;
	await Bun.sleep(20);
	const wsLines = t.out.lines.filter((l) => String(l["event"]).startsWith("ws."));
	expect(wsLines.map((l) => l["event"])).toEqual(
		expect.arrayContaining(["ws.connected", "ws.subscribed", "ws.disconnected"]),
	);
	expect(JSON.stringify(wsLines)).not.toContain("Very secret");
	expect(wsLines.every((l) => l["userId"] === dm.user.id)).toBe(true);
});
