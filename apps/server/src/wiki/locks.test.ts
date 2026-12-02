import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	type PageView,
	PROTOCOL_VERSION,
	type ServerMessage,
	WIKI_DRAFT,
	WIKI_FORCE_UNLOCK,
	WIKI_LOCK,
	WIKI_UNLOCK,
} from "@arathos/shared";
import { createTestApp, serveTestApp, signIn, type TestApp } from "../test-utils.ts";
import { createWorld, type World } from "./test-world.ts";

type Person = Parameters<World["api"]>[0];

let t: TestApp;
let w: World;
let server: { url: URL; stop(): Promise<void> };
const sockets: WebSocket[] = [];

beforeEach(async () => {
	t = createTestApp();
	server = serveTestApp(t);
	w = await createWorld(t);
});
afterEach(async () => {
	for (const socket of sockets.splice(0)) socket.close();
	await server.stop();
	t.cleanup();
});

/** A live connection as someone: send commands, read acks and events. */
async function connect(who: Person, cookie = w.people[who].cookie) {
	const url = new URL(`/api/ws?as=${w.id(who)}`, server.url);
	url.protocol = "ws:";
	const socket = new WebSocket(url.toString(), {
		headers: { cookie, origin: server.url.origin },
	} as unknown as string[]);
	sockets.push(socket);
	const messages: ServerMessage[] = [];
	socket.addEventListener("message", (e) => messages.push(JSON.parse(String(e.data))));
	await new Promise((resolve) => socket.addEventListener("open", resolve));
	const command = async (type: string, payload: unknown) => {
		const id = crypto.randomUUID();
		socket.send(JSON.stringify({ v: PROTOCOL_VERSION, kind: "command", id, type, payload }));
		for (let i = 0; i < 100; i++) {
			const ack = messages.find((m) => m.kind === "ack" && m.id === id);
			if (ack !== undefined) return ack as Extract<ServerMessage, { kind: "ack" }>;
			await Bun.sleep(10);
		}
		throw new Error("no ack");
	};
	return { socket, messages, command };
}

const view = async (who: Person, pageId: string) =>
	(await (await w.api(who).get(`/campaigns/${w.campaigns.a}/pages/${pageId}`)).json()) as PageView;

async function sectionOf(who: Person, visibility: "revealed" | "hidden" = "revealed") {
	const page = await w.createPage(who, w.campaigns.a, `Page of ${who}`);
	const id = t.pages.addSection(w.campaigns.a, page, w.id(who), {
		title: "Notes",
		markdown: "original",
		visibility,
	});
	return { page, id, ref: { campaignId: w.campaigns.a, sectionId: id } };
}

const save = (who: Person, sectionId: string, markdown: string, version = 1) =>
	w.api(who).send("PUT", `/campaigns/${w.campaigns.a}/sections/${sectionId}`, {
		title: "Notes",
		markdown,
		version,
	});

describe("locking (E5.6)", () => {
	test("opening a section locks it: others see who edits, can't edit or save over it", async () => {
		const { page, id, ref } = await sectionOf("playerA");
		const editor = await connect("playerA");
		expect(await editor.command(WIKI_LOCK, ref)).toMatchObject({
			ok: true,
			result: { draft: null },
		});

		const seen = (await view("playerA2", page)).sections[1];
		expect(seen?.lockedBy).toEqual({ userId: w.id("playerA"), username: "player-a" });

		const dm = await connect("dmA");
		expect(await dm.command(WIKI_LOCK, ref)).toMatchObject({ ok: false, code: "section.locked" });
		const refused = await save("dmA", id, "overwrite");
		expect(refused.status).toBe(409);
		expect(await refused.json()).toMatchObject({ error: { code: "section.locked" } });

		expect((await save("playerA", id, "mine")).status).toBe(204);
		expect((await view("playerA2", page)).sections[1]?.lockedBy).toBeNull();
		expect(await dm.command(WIKI_LOCK, ref)).toMatchObject({ ok: true });
	});

	test("only editors can lock; readers who can't edit are refused", async () => {
		const { ref } = await sectionOf("playerA");
		const other = await connect("playerA2");
		expect(await other.command(WIKI_LOCK, ref)).toMatchObject({
			ok: false,
			code: "common.forbidden",
		});
		const outsider = await connect("playerB");
		expect(await outsider.command(WIKI_LOCK, ref)).toMatchObject({
			ok: false,
			code: "common.not_found",
		});
	});

	test("a dropped connection keeps the lock 60 seconds, then lets it go; coming back keeps it", async () => {
		const { page, ref } = await sectionOf("playerA");
		const first = await connect("playerA");
		await first.command(WIKI_LOCK, ref);
		first.socket.close();
		await Bun.sleep(50);
		expect(t.timers.pending.size).toBe(1);
		expect((await view("playerA2", page)).sections[1]?.lockedBy).not.toBeNull();

		// Reconnecting within the minute takes the lock back.
		const again = await connect("playerA");
		await again.command(WIKI_LOCK, ref);
		expect(t.timers.pending.size).toBe(0);
		again.socket.close();
		await Bun.sleep(50);
		t.timers.runAll();
		expect((await view("playerA2", page)).sections[1]?.lockedBy).toBeNull();
		expect(t.out.lines.some((l) => l["event"] === "wiki.lock_expired")).toBe(true);
	});

	test("a DM of the home campaign can force-release; the editor's draft stays theirs", async () => {
		const { page, ref } = await sectionOf("playerA");
		const editor = await connect("playerA");
		await editor.command(WIKI_LOCK, ref);
		await editor.command(WIKI_DRAFT, { ...ref, title: "Notes", markdown: "half-written secret" });

		const forDm = (await view("dmA", page)).sections[1];
		expect(forDm?.rights.forceUnlock).toBe(true);
		expect((await view("playerA2", page)).sections[1]?.rights.forceUnlock).toBe(false);
		const player = await connect("playerA2");
		expect(await player.command(WIKI_FORCE_UNLOCK, ref)).toMatchObject({
			ok: false,
			code: "common.forbidden",
		});

		const dm = await connect("dmA");
		expect(await dm.command(WIKI_FORCE_UNLOCK, ref)).toMatchObject({ ok: true });
		expect((await view("dmA", page)).sections[1]?.lockedBy).toBeNull();
		expect(JSON.stringify(await view("dmA", page))).not.toContain("half-written");
		// The editor gets the draft back when they open the section again.
		expect(await editor.command(WIKI_LOCK, ref)).toMatchObject({
			ok: true,
			result: { draft: { markdown: "half-written secret", baseVersion: 1 } },
		});
	});

	test("lock notices reach only those who can read the section", async () => {
		const page = await w.createPage("dmA", w.campaigns.a, "Keep");
		const secret = t.pages.addSection(w.campaigns.a, page, w.id("dmA"), {
			title: "Trap",
			markdown: "",
			visibility: "hidden",
		});
		const player = await connect("playerA");
		player.socket.send(
			JSON.stringify({
				v: PROTOCOL_VERSION,
				kind: "subscribe",
				topics: [`campaign:${w.campaigns.a}`],
			}),
		);
		await Bun.sleep(50);
		const dm = await connect("dmA");
		await dm.command(WIKI_LOCK, { campaignId: w.campaigns.a, sectionId: secret });
		await dm.command(WIKI_UNLOCK, { campaignId: w.campaigns.a, sectionId: secret, discard: true });
		await Bun.sleep(50);
		expect(
			player.messages.some((m) => m.kind === "event" && JSON.stringify(m).includes(page)),
		).toBe(false);
		expect(JSON.stringify(await view("playerA", page))).not.toContain('lockedBy":{');
	});
});

describe("drafts (E5.7)", () => {
	test("autosaved drafts resume on another device; cancel keeps them, discard removes them", async () => {
		const { ref } = await sectionOf("playerA");
		const laptop = await connect("playerA");
		expect(await laptop.command(WIKI_DRAFT, { ...ref, title: "x", markdown: "x" })).toMatchObject({
			ok: false,
			code: "section.not_locked",
		});
		await laptop.command(WIKI_LOCK, ref);
		await laptop.command(WIKI_DRAFT, { ...ref, title: "Notes", markdown: "draft one" });
		await laptop.command(WIKI_DRAFT, { ...ref, title: "Notes", markdown: "draft two" });

		// Another device signs in as the same person: the lock moves, the draft comes along.
		const phone = await connect("playerA", await signIn(t, "player-a", "player-password"));
		expect(await phone.command(WIKI_LOCK, ref)).toMatchObject({
			ok: true,
			result: { draft: { title: "Notes", markdown: "draft two" } },
		});
		await phone.command(WIKI_UNLOCK, { ...ref, discard: false });
		expect(await phone.command(WIKI_LOCK, ref)).toMatchObject({
			result: { draft: { markdown: "draft two" } },
		});
		await phone.command(WIKI_UNLOCK, { ...ref, discard: true });
		expect(await phone.command(WIKI_LOCK, ref)).toMatchObject({ result: { draft: null } });
	});

	test("saving removes the draft; logs hold no draft text", async () => {
		const { id, ref } = await sectionOf("playerA");
		const editor = await connect("playerA");
		await editor.command(WIKI_LOCK, ref);
		await editor.command(WIKI_DRAFT, { ...ref, title: "Notes", markdown: "secret words" });
		await save("playerA", id, "final");
		expect(await editor.command(WIKI_LOCK, ref)).toMatchObject({ result: { draft: null } });
		expect(JSON.stringify(t.out.lines)).not.toContain("secret words");
	});
});
