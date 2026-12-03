import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	CLOSE_CODE_CHANGED,
	CLOSE_DISPLAY_REMOVED,
	CLOSE_SESSION_ENDED,
	type DmSession,
	ROOM_CODE_ALPHABET,
} from "@arathos/shared";
import {
	adminCookie,
	createTestApp,
	jsonRequest,
	serveTestApp,
	type TestApp,
} from "../test-utils.ts";
import { createWorld, type World } from "../wiki/test-world.ts";
import { uniformRandomInt } from "./service.ts";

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

const A = () => w.campaigns.a;
const session = async (who: Person, campaignId = A()) =>
	(await (await w.api(who).get(`/campaigns/${campaignId}/session`)).json()) as DmSession & {
		joined?: boolean;
	};
const start = async (who: Person = "dmA") => {
	const r = await w.api(who).send("POST", `/campaigns/${A()}/session`);
	return { status: r.status, code: ((await r.json()) as { code?: string }).code ?? "" };
};
const join = (who: Person, code: string, ip = "10.0.0.1") =>
	t.app.request(
		"/api/sessions/join",
		jsonRequest("POST", { code }, w.people[who].cookie, { "x-forwarded-for": ip }),
	);

/** A display: no cookie, just the code and its own id. */
async function display(code: string, id: string = crypto.randomUUID()) {
	const url = new URL(`/api/display/ws?code=${code}&display=${id}`, server.url);
	url.protocol = "ws:";
	const socket = new WebSocket(url.toString(), {
		headers: { origin: server.url.origin },
	} as unknown as string[]);
	sockets.push(socket);
	const messages: unknown[] = [];
	socket.addEventListener("message", (e) => messages.push(JSON.parse(String(e.data))));
	const closed = new Promise<number>((resolve) =>
		socket.addEventListener("close", (e) => resolve(e.code)),
	);
	await new Promise((resolve) => socket.addEventListener("open", resolve));
	await Bun.sleep(30);
	return { socket, messages, closed, id };
}

/** A member's live connection (it decides "connected" or "away"). */
async function connectMember(who: Person) {
	const url = new URL(`/api/ws?as=${w.id(who)}`, server.url);
	url.protocol = "ws:";
	const socket = new WebSocket(url.toString(), {
		headers: { cookie: w.people[who].cookie, origin: server.url.origin },
	} as unknown as string[]);
	sockets.push(socket);
	await new Promise((resolve) => socket.addEventListener("open", resolve));
	await Bun.sleep(30);
	return socket;
}

describe("starting (E7.1)", () => {
	test("a DM starts one session per campaign with a 6-character code without look-alikes", async () => {
		expect((await start("playerA")).status).toBe(404);
		const { status, code } = await start();
		expect(status).toBe(201);
		expect(code).toMatch(new RegExp(`^[${ROOM_CODE_ALPHABET}]{6}$`));
		expect(ROOM_CODE_ALPHABET).not.toMatch(/[IL01O]/);
		expect((await start()).status).toBe(409);
		// Any DM of the campaign can run it; the campaign list shows it live.
		const list = (await (await w.api("playerA").get("/campaigns")).json()) as {
			campaigns: { id: string; live: boolean }[];
		};
		expect(list.campaigns.find((c) => c.id === A())?.live).toBe(true);
	});

	test("players see whether it is live and if they joined, never the code", async () => {
		const { code } = await start();
		const view: unknown = await session("playerA");
		expect(view).toEqual({ role: "player", live: true, joined: false });
		expect(JSON.stringify(view)).not.toContain(code);
		expect((await w.api("playerB").get(`/campaigns/${A()}/session`)).status).toBe(404);
	});

	test("a restore is refused while a session is live (E1.6)", async () => {
		await start();
		const admin = await adminCookie(t);
		const r = await t.app.request("/api/admin/restore", {
			method: "POST",
			body: new Uint8Array([1]),
			headers: { cookie: admin },
		});
		expect(await r.json()).toMatchObject({ error: { code: "backup.session_live" } });
	});
});

describe("joining (E7.3)", () => {
	test("members join with the code (any case or spacing) and land in attendance", async () => {
		const { code } = await start();
		const r = await join("playerA", ` ${code.toLowerCase().slice(0, 3)} ${code.slice(3)} `);
		expect(r.status).toBe(200);
		expect(await r.json()).toEqual({ campaignId: A() });
		expect((await session("playerA")).joined).toBe(true);
		expect((await session("dmA")).members.map((m) => m.username)).toEqual(["player-a"]);
	});

	test("non-members are refused and never added; wrong codes are refused", async () => {
		const { code } = await start();
		const outsider = await join("playerB", code);
		expect(outsider.status).toBe(403);
		expect(await outsider.json()).toMatchObject({ error: { code: "session.not_member" } });
		expect((await w.api("playerB").get(`/campaigns/${A()}`)).status).toBe(404);
		const wrong = await join("playerA", "ZZZZZZ");
		expect(wrong.status).toBe(404);
		expect(await wrong.json()).toMatchObject({ error: { code: "session.invalid_code" } });
	});

	test("10 wrong codes per account, 20 per address, in 15 minutes", async () => {
		await start();
		for (let i = 0; i < 10; i++)
			expect((await join("playerA", "ZZZZZZ", `10.0.0.${i}`)).status).toBe(404);
		expect((await join("playerA", "ZZZZZZ", "10.0.1.1")).status).toBe(429);
		for (let i = 0; i < 10; i++) await join("playerA2", "ZZZZZZ", "10.9.9.9");
		for (let i = 0; i < 10; i++) await join("dmB", "ZZZZZZ", "10.9.9.9");
		expect((await join("playerB", "ZZZZZZ", "10.9.9.9")).status).toBe(429);
		t.clock.now += 15 * 60 * 1000;
		expect((await join("playerA", "ZZZZZZ", "10.0.1.1")).status).toBe(404);
	});
});

describe("who is at the table (E7.4, E7.5)", () => {
	test("members show connected or away, live", async () => {
		const { code } = await start();
		await join("playerA", code);
		expect((await session("dmA")).members[0]?.presence).toBe("away");
		const socket = await connectMember("playerA");
		expect((await session("dmA")).members[0]?.presence).toBe("connected");
		socket.close();
		await Bun.sleep(50);
		expect((await session("dmA")).members[0]?.presence).toBe("away");
	});

	test("removing a member takes them out of the session, not the campaign", async () => {
		const { code } = await start();
		await join("playerA", code);
		expect(
			(
				await w
					.api("playerA2")
					.send("DELETE", `/campaigns/${A()}/session/members/${w.id("playerA")}`)
			).status,
		).toBe(404);
		await w.api("dmA").send("DELETE", `/campaigns/${A()}/session/members/${w.id("playerA")}`);
		expect((await session("playerA")).joined).toBe(false);
		expect((await w.api("playerA").get(`/campaigns/${A()}`)).status).toBe(200);
	});

	test("displays connect with the code, number themselves, go away and come back", async () => {
		const { code } = await start();
		const first = await display(code, "screen-one-1234");
		expect(first.messages).toContainEqual({ type: "display.ready" });
		await display(code, "screen-two-1234");
		expect((await session("dmA")).displays).toEqual([
			{ id: "screen-one-1234", number: 1, presence: "connected" },
			{ id: "screen-two-1234", number: 2, presence: "connected" },
		]);
		first.socket.close();
		await Bun.sleep(50);
		expect((await session("dmA")).displays[0]?.presence).toBe("away");
		// A reload reconnects as the same display.
		await display(code, "screen-one-1234");
		expect((await session("dmA")).displays[0]).toEqual({
			id: "screen-one-1234",
			number: 1,
			presence: "connected",
		});
	});

	test("removing a display disconnects it", async () => {
		const { code } = await start();
		const screen = await display(code);
		await w.api("dmA").send("DELETE", `/campaigns/${A()}/session/displays/${screen.id}`);
		expect(await screen.closed).toBe(CLOSE_DISPLAY_REMOVED);
		expect((await session("dmA")).displays).toEqual([]);
		expect(
			(await w.api("dmA").send("DELETE", `/campaigns/${A()}/session/displays/nope`)).status,
		).toBe(404);
	});

	test("displays need a valid code, from this site; they hear nothing about the campaign", async () => {
		const { code } = await start();
		const check = (c: string) =>
			t.app.request(`/api/display/check/${c}`, { headers: { "x-forwarded-for": "10.1.1.1" } });
		expect((await check(code)).status).toBe(204);
		expect((await check("ZZZZZZ")).status).toBe(404);
		const bad = await fetch(new URL(`/api/display/ws?code=${code}&display=x`, server.url));
		expect(bad.status).toBe(400);
		const foreign = await fetch(
			new URL(`/api/display/ws?code=${code}&display=screen-123456`, server.url),
			{
				headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
			},
		);
		expect(foreign.status).toBe(403);
		const screen = await display(code);
		expect(JSON.stringify(screen.messages)).not.toContain("Ashfall");
		screen.socket.send(JSON.stringify({ type: "ping" }));
		await Bun.sleep(30);
		expect(screen.messages).toContainEqual({ type: "pong" });
	});

	test("20 wrong display codes per address in 15 minutes", async () => {
		await start();
		const check = (c: string) =>
			t.app.request(`/api/display/check/${c}`, { headers: { "x-forwarded-for": "10.2.2.2" } });
		for (let i = 0; i < 20; i++) expect((await check("ZZZZZZ")).status).toBe(404);
		expect((await check("ZZZZZZ")).status).toBe(429);
	});
});

describe("new code and ending (E7.6, E7.7)", () => {
	test("a new code stops the old one, disconnects displays, keeps members", async () => {
		const { code } = await start();
		await join("playerA", code);
		const screen = await display(code);
		const r = await w.api("dmA").send("POST", `/campaigns/${A()}/session/code`);
		const next = ((await r.json()) as { code: string }).code;
		expect(next).not.toBe(code);
		expect(await screen.closed).toBe(CLOSE_CODE_CHANGED);
		expect((await join("playerA2", code)).status).toBe(404);
		expect((await session("playerA")).joined).toBe(true);
		expect((await join("playerA2", next)).status).toBe(200);
	});

	test("ending releases displays and players; another can start later", async () => {
		const { code } = await start();
		await join("playerA", code);
		const screen = await display(code);
		expect((await w.api("playerA").send("DELETE", `/campaigns/${A()}/session`)).status).toBe(404);
		expect((await w.api("dmA").send("DELETE", `/campaigns/${A()}/session`)).status).toBe(204);
		expect(await screen.closed).toBe(CLOSE_SESSION_ENDED);
		expect((await session("playerA")) as unknown).toEqual({
			role: "player",
			live: false,
			joined: false,
		});
		expect((await join("playerA", code)).status).toBe(404);
		expect((await w.api("dmA").send("DELETE", `/campaigns/${A()}/session`)).status).toBe(409);
		expect((await w.api("dmA").send("POST", `/campaigns/${A()}/session/code`)).status).toBe(409);
		expect((await start()).status).toBe(201);
		expect(t.out.lines.map((l) => l["event"])).toEqual(
			expect.arrayContaining(["session.started", "session.joined", "session.ended"]),
		);
		expect(JSON.stringify(t.out.lines)).not.toContain(code);
	});

	test("a display given another campaign's code moves there", async () => {
		const { code } = await start();
		const screen = await display(code, "screen-moving-1");
		const other = (
			(await (await w.api("dmB").send("POST", `/campaigns/${w.campaigns.b}/session`)).json()) as {
				code: string;
			}
		).code;
		await display(other, "screen-moving-1");
		expect(await screen.closed).toBe(CLOSE_SESSION_ENDED);
		expect((await session("dmA")).displays).toEqual([]);
		expect((await session("dmB", w.campaigns.b)).displays).toHaveLength(1);
	});
});

test("room code characters are drawn uniformly", () => {
	const counts = new Array(31).fill(0);
	for (let i = 0; i < 31_000; i++) counts[uniformRandomInt(31)] += 1;
	for (const count of counts) expect(count).toBeGreaterThan(800);
	expect(counts.every((count) => count < 1200)).toBe(true);
});
