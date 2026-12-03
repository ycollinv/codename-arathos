import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type DashboardView, PROTOCOL_VERSION, type ServerMessage } from "@arathos/shared";
import {
	COMBAT_ADD,
	COMBAT_EDIT,
	COMBAT_HIGHLIGHT,
	COMBAT_MAX_ENTRIES,
	COMBAT_MOVE,
	COMBAT_REMOVE,
	COMBAT_SORT,
	COMBAT_STEP,
	type CombatView,
} from "@arathos/widget-combat-tracker";
import { createTestApp, serveTestApp, type TestApp } from "../test-utils.ts";
import { createWorld, type World } from "../wiki/test-world.ts";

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
const addTracker = () => {
	const { id } = t.widgets.add(A(), w.id("dmA"), "combat-tracker");
	t.widgets.update(A(), w.id("dmA"), id, { showOnPlayer: true });
	return id;
};
const atTable = (...who: Person[]) => {
	const { code } = t.sessions.start(A(), w.id("dmA"));
	for (const person of who) t.sessions.join(w.id(person), code);
};
const display = (widgetId: string) =>
	t.widgets.displayView(A()).widgets.find((widget) => widget.id === widgetId)?.view as CombatView;
const names = (widgetId: string) => display(widgetId).entries.map((e) => e.name);

/** A live connection as someone, sending commands and returning their acks. */
async function connect(who: Person) {
	const url = new URL(`/api/ws?as=${w.id(who)}`, server.url);
	url.protocol = "ws:";
	const socket = new WebSocket(url.toString(), {
		headers: { cookie: w.people[who].cookie, origin: server.url.origin },
	} as unknown as string[]);
	sockets.push(socket);
	const messages: ServerMessage[] = [];
	socket.addEventListener("message", (e) => messages.push(JSON.parse(String(e.data))));
	await new Promise((resolve) => socket.addEventListener("open", resolve));
	return async (type: string, payload: object) => {
		const id = crypto.randomUUID();
		socket.send(JSON.stringify({ v: PROTOCOL_VERSION, kind: "command", id, type, payload }));
		for (let i = 0; i < 100; i++) {
			const ack = messages.find((m) => m.kind === "ack" && m.id === id);
			if (ack !== undefined)
				return ack as { ok: boolean; code?: string; result?: { entryId?: string } };
			await Bun.sleep(10);
		}
		throw new Error("no ack");
	};
}

describe("combat tracker (E9.5)", () => {
	test("anyone at the table adds, edits, moves, sorts and removes rows", async () => {
		const widget = addTracker();
		atTable("playerA");
		const command = await connect("playerA");
		const target = { campaignId: A(), widgetId: widget };
		const add = async (name: string, value: string) =>
			(await command(COMBAT_ADD, { ...target, name, value })).result?.entryId ?? "";
		const goblin = await add("Goblin", "12");
		const mira = await add("Mira", "dazed");
		const ogre = await add("Ogre", "18");
		expect(names(widget)).toEqual(["Goblin", "Mira", "Ogre"]);
		await command(COMBAT_EDIT, { ...target, entryId: goblin, field: "value", text: "15" });
		await command(COMBAT_MOVE, { ...target, entryId: ogre, direction: "up" });
		expect(names(widget)).toEqual(["Goblin", "Ogre", "Mira"]);
		// At the top, nothing moves.
		await command(COMBAT_MOVE, { ...target, entryId: goblin, direction: "up" });
		expect(names(widget)).toEqual(["Goblin", "Ogre", "Mira"]);
		await command(COMBAT_SORT, target);
		expect(names(widget)).toEqual(["Ogre", "Goblin", "Mira"]);
		expect(await command(COMBAT_REMOVE, { ...target, entryId: mira })).toMatchObject({ ok: true });
		expect(names(widget)).toEqual(["Ogre", "Goblin"]);
		expect(await command(COMBAT_REMOVE, { ...target, entryId: mira })).toMatchObject({
			ok: false,
			code: "common.not_found",
		});
		// The player's dashboard shows the same table.
		const view = (await (
			await w.api("playerA").get(`/campaigns/${A()}/dashboard`)
		).json()) as DashboardView;
		expect(view.widgets[0]?.view).toEqual(display(widget));
	});

	test("only DMs move the highlight: next and previous wrap, clicking picks a row", async () => {
		const widget = addTracker();
		atTable("playerA");
		const [a, b, c] = ["A", "B", "C"].map((name) =>
			t.widgets.combatAdd(A(), w.id("dmA"), widget, { name, value: "" }),
		);
		const dm = await connect("dmA");
		const target = { campaignId: A(), widgetId: widget };
		await dm(COMBAT_STEP, { ...target, direction: "next" });
		expect(display(widget).current).toBe(a ?? "");
		await dm(COMBAT_STEP, { ...target, direction: "previous" });
		expect(display(widget).current).toBe(c ?? "");
		await dm(COMBAT_STEP, { ...target, direction: "next" });
		expect(display(widget).current).toBe(a ?? "");
		await dm(COMBAT_HIGHLIGHT, { ...target, entryId: b });
		expect(display(widget).current).toBe(b ?? "");
		const player = await connect("playerA");
		expect(await player(COMBAT_STEP, { ...target, direction: "next" })).toMatchObject({
			ok: false,
			code: "common.forbidden",
		});
		expect(await player(COMBAT_HIGHLIGHT, { ...target, entryId: c })).toMatchObject({
			ok: false,
			code: "common.forbidden",
		});
		// Removing the highlighted row clears the highlight; DMs can clear it too.
		t.widgets.combatRemove(A(), w.id("dmA"), widget, b ?? "");
		expect(display(widget).current).toBeNull();
		await dm(COMBAT_HIGHLIGHT, { ...target, entryId: c });
		await dm(COMBAT_HIGHLIGHT, { ...target, entryId: null });
		expect(display(widget).current).toBeNull();
		expect(await dm(COMBAT_HIGHLIGHT, { ...target, entryId: "nope" })).toMatchObject({
			ok: false,
			code: "common.not_found",
		});
	});

	test("the table survives the session ending; it has a limit; outsiders get 404", async () => {
		const widget = addTracker();
		atTable("playerA");
		t.widgets.combatAdd(A(), w.id("playerA"), widget, { name: "Goblin", value: "12" });
		t.sessions.end(A(), w.id("dmA"));
		expect(names(widget)).toEqual(["Goblin"]);
		expect(() =>
			t.widgets.combatAdd(A(), w.id("playerA"), widget, { name: "Late", value: "" }),
		).toThrow();
		for (let n = 1; n < COMBAT_MAX_ENTRIES; n++) {
			t.widgets.combatAdd(A(), w.id("dmA"), widget, { name: `${n}`, value: "" });
		}
		expect(() => t.widgets.combatAdd(A(), w.id("dmA"), widget, { name: "x", value: "" })).toThrow(
			"widget.full",
		);
		expect(() => t.widgets.combatSort(A(), w.id("outsider"), widget)).toThrow("common.not_found");
	});
});
