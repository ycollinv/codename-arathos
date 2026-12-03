/**
 * MVP closeout checks (ADR 0033): acceptance criteria that span features, each tested
 * where it is decided.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import {
	type DashboardView,
	PROTOCOL_VERSION,
	type ServerMessage,
	WIDGETS_CHANGED,
	WIKI_PAGE_CHANGED,
} from "@arathos/shared";
import { COMBAT_ADD, COMBAT_EDIT, type CombatView } from "@arathos/widget-combat-tracker";
import { loadConfig } from "./config.ts";
import { startServer } from "./server.ts";
import {
	createTestApp,
	MIGRATIONS_FOLDER,
	serveTestApp,
	type TestApp,
	tempDir,
} from "./test-utils.ts";
import { createWorld, type World } from "./wiki/test-world.ts";

type Person = Parameters<World["api"]>[0];

let t: TestApp;
let w: World;
beforeEach(async () => {
	t = createTestApp();
	w = await createWorld(t);
});
afterEach(() => t.cleanup());

const A = () => w.campaigns.a;
const display = <T>(widgetId: string) =>
	t.widgets.displayView(A()).widgets.find((widget) => widget.id === widgetId)?.view as T;

/** A live connection as someone; `command` returns the ack, `messages` collects the rest. */
async function connect(server: { url: URL }, who: Person) {
	const url = new URL(`/api/ws?as=${w.id(who)}`, server.url);
	url.protocol = "ws:";
	const socket = new WebSocket(url.toString(), {
		headers: { cookie: w.people[who].cookie, origin: server.url.origin },
	} as unknown as string[]);
	const messages: ServerMessage[] = [];
	socket.addEventListener("message", (e) => messages.push(JSON.parse(String(e.data))));
	await new Promise((resolve) => socket.addEventListener("open", resolve));
	const send = (message: object) =>
		socket.send(JSON.stringify({ v: PROTOCOL_VERSION, ...message }));
	const command = async (type: string, payload: object, extra: object = {}) => {
		const id = crypto.randomUUID();
		send({ kind: "command", id, type, payload, ...extra });
		for (let i = 0; i < 100; i++) {
			const ack = messages.find((m) => m.kind === "ack" && m.id === id);
			if (ack !== undefined) return ack as { ok: boolean; code?: string; result?: unknown };
			await Bun.sleep(10);
		}
		throw new Error("no ack");
	};
	return { socket, messages, send, command };
}

describe("the admin outside a campaign (E1.7)", () => {
	test("gets 404 on all of its content", async () => {
		const pageId = await w.createPage("dmA", A(), "Mill");
		const { id: widgetId } = t.widgets.add(A(), w.id("dmA"), "party");
		const paths = [
			`/campaigns/${A()}`,
			`/campaigns/${A()}/members`,
			`/campaigns/${A()}/settings`,
			`/campaigns/${A()}/pages`,
			`/campaigns/${A()}/pages/${pageId}`,
			`/campaigns/${A()}/search?q=mill`,
			`/campaigns/${A()}/session`,
			`/campaigns/${A()}/dashboard`,
			`/campaigns/${A()}/scenes`,
			`/campaigns/${A()}/widgets/${widgetId}/images/x`,
		];
		for (const path of paths) {
			expect([path, (await w.api("admin").get(path)).status]).toEqual([path, 404]);
		}
	});
});

describe("a removed member (E3.6)", () => {
	test("loses their own pages of the campaign; its DMs can still edit and delete them", async () => {
		const pageId = await w.createPage("playerA", A(), "Mira");
		t.members.remove(A(), w.id("dmA"), w.id("playerA"));
		expect((await w.api("playerA").get(`/campaigns/${A()}/pages/${pageId}`)).status).toBe(404);
		const renamed = await w
			.api("dmA")
			.send("PATCH", `/campaigns/${A()}/pages/${pageId}`, { title: "Mira (left)" });
		expect(renamed.status).toBe(204);
		expect((await w.api("dmA").send("DELETE", `/campaigns/${A()}/pages/${pageId}`)).status).toBe(
			204,
		);
	});
});

describe("deleting content (E5.11)", () => {
	test("a deleted page leaves the display and its readers are told at once", async () => {
		const pageId = await w.createPage("dmA", A(), "Mill");
		const sectionId = t.pages.addSection(A(), pageId, w.id("dmA"), {
			title: "Wheel",
			markdown: "It turns.",
			visibility: "revealed",
		});
		const { id: wiki } = t.widgets.add(A(), w.id("dmA"), "wiki");
		t.widgets.wikiSend(A(), w.id("dmA"), wiki, sectionId);
		const events: string[] = [];
		const publish = t.realtime.publish.bind(t.realtime);
		t.realtime.publish = (topic, type, payload, correlationId) => {
			events.push(type);
			publish(topic, type, payload, correlationId);
		};
		expect((await w.api("dmA").send("DELETE", `/campaigns/${A()}/pages/${pageId}`)).status).toBe(
			204,
		);
		expect(events).toContain(WIKI_PAGE_CHANGED);
		expect(events).toContain(WIDGETS_CHANGED);
		expect(display(wiki)).toEqual({ section: null });
	});
});

describe("the combat tracker's highlight (E9.5)", () => {
	test("stays on the same row when rows move or are sorted, and clears when it goes", () => {
		const { id } = t.widgets.add(A(), w.id("dmA"), "combat-tracker");
		const dm = w.id("dmA");
		const goblin = t.widgets.combatAdd(A(), dm, id, { name: "Goblin", value: "3" });
		t.widgets.combatAdd(A(), dm, id, { name: "Ogre", value: "18" });
		t.widgets.combatHighlight(A(), dm, id, goblin);
		t.widgets.combatMove(A(), dm, id, goblin, "down");
		expect(display<CombatView>(id).current).toBe(goblin);
		t.widgets.combatSort(A(), dm, id);
		expect(display<CombatView>(id)).toMatchObject({ current: goblin });
		expect(display<CombatView>(id).entries.map((e) => e.name)).toEqual(["Ogre", "Goblin"]);
		t.widgets.combatRemove(A(), dm, id, goblin);
		expect(display<CombatView>(id).current).toBeNull();
	});
});

describe("live commands", () => {
	test("a resent command conflicting with a newer change is refused, and says so (E10.3)", async () => {
		const server = serveTestApp(t);
		const { id } = t.widgets.add(A(), w.id("dmA"), "combat-tracker");
		const dm = await connect(server, "dmA");
		try {
			const target = { campaignId: A(), widgetId: id };
			const version = () =>
				t.widgets.dashboard(A(), w.id("dmA")).widgets.find((x) => x.id === id)?.version ?? 0;
			const seen = version();
			const added = await dm.command(COMBAT_ADD, {
				...target,
				version: seen,
				name: "A",
				value: "",
			});
			expect(added.ok).toBe(true);
			const entryId = (added.result as { entryId: string }).entryId;
			// Sent again after a drop, but the table changed since its sender saw it.
			expect(
				await dm.command(
					COMBAT_EDIT,
					{ ...target, version: seen, entryId, field: "value", text: "9" },
					{ resent: true },
				),
			).toMatchObject({ ok: false, code: "command.conflict" });
			// Sent live, the same command goes through: the table is shared and edited at once.
			expect(
				await dm.command(COMBAT_EDIT, {
					...target,
					version: seen,
					entryId,
					field: "value",
					text: "9",
				}),
			).toMatchObject({ ok: true });
			// Resent but up to date, it goes through too.
			expect(
				await dm.command(
					COMBAT_EDIT,
					{ ...target, version: version(), entryId, field: "name", text: "B" },
					{ resent: true },
				),
			).toMatchObject({ ok: true });
		} finally {
			dm.socket.close();
			await server.stop();
		}
	});

	test("one correlation ID links the click, its command, its writes and its events (E13.3)", async () => {
		const server = serveTestApp(t);
		const { id } = t.widgets.add(A(), w.id("dmA"), "combat-tracker");
		t.widgets.update(A(), w.id("dmA"), id, { showOnPlayer: true });
		const dm = await connect(server, "dmA");
		const player = await connect(server, "playerA2");
		try {
			player.send({ kind: "subscribe", topics: [`campaign:${A()}`] });
			await Bun.sleep(30);
			const correlationId = crypto.randomUUID();
			await dm.command(
				COMBAT_ADD,
				{ campaignId: A(), widgetId: id, name: "Goblin", value: "" },
				{ correlationId },
			);
			await Bun.sleep(30);
			const lines = t.out.lines.filter((line) => line["correlationId"] === correlationId);
			expect(lines.map((line) => line["event"])).toEqual(
				expect.arrayContaining(["widget.combat_tracker.added", "ws.command"]),
			);
			const event = player.messages.find((m) => m.kind === "event" && m.type === WIDGETS_CHANGED) as
				| { correlationId?: string }
				| undefined;
			expect(event?.correlationId).toBe(correlationId);
		} finally {
			dm.socket.close();
			player.socket.close();
			await server.stop();
		}
	});
});

describe("a server restart (E10.4)", () => {
	test("loses nothing: changes are saved before anyone hears of them", async () => {
		const dir = tempDir();
		const stdout = spyOn(process.stdout, "write").mockImplementation(() => true);
		const config = {
			...loadConfig({
				DATA_DIR: join(dir.path, "data"),
				ADMIN_USERNAME: "admin",
				ADMIN_PASSWORD: "admin-password",
			}),
			port: 0,
			host: "127.0.0.1",
		};
		const signIn = async (url: URL) => {
			const response = await fetch(new URL("/api/auth/sign-in", url), {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ username: "admin", password: "admin-password" }),
			});
			const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
			const { user } = (await response.json()) as { user: { id: string } };
			return (method: string, path: string, body?: unknown) =>
				fetch(new URL(`/api${path}`, url), {
					method,
					headers: { "content-type": "application/json", cookie, "x-arathos-account": user.id },
					...(body === undefined ? {} : { body: JSON.stringify(body) }),
				});
		};
		try {
			const first = await startServer(config, MIGRATIONS_FOLDER);
			const call = await signIn(first.url);
			const { id: campaignId } = (await (
				await call("POST", "/campaigns", { name: "Ashfall" })
			).json()) as { id: string };
			const { id: widgetId } = (await (
				await call("POST", `/campaigns/${campaignId}/widgets`, { type: "combat-tracker" })
			).json()) as { id: string };
			await call("POST", `/campaigns/${campaignId}/session`);
			await first.stop();

			const second = await startServer(config, MIGRATIONS_FOLDER);
			try {
				const again = await signIn(second.url);
				const view = (await (
					await again("GET", `/campaigns/${campaignId}/dashboard`)
				).json()) as DashboardView;
				expect(view.widgets.map((widget) => widget.id)).toEqual([widgetId]);
				const session = (await (await again("GET", `/campaigns/${campaignId}/session`)).json()) as {
					live: boolean;
				};
				expect(session.live).toBe(true);
			} finally {
				await second.stop();
			}
		} finally {
			stdout.mockRestore();
			dir.cleanup();
		}
	});
});
