import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type DashboardView, PROTOCOL_VERSION, type ServerMessage } from "@arathos/shared";
import {
	PARTY_ADD,
	PARTY_EDIT,
	PARTY_MAX_ENTRIES,
	PARTY_REMOVE,
	type PartyView,
} from "@arathos/widget-party";
import { createTestApp, serveTestApp, type TestApp } from "../test-utils.ts";
import { createWorld, type World } from "../wiki/test-world.ts";

type Person = Parameters<World["api"]>[0];

let t: TestApp;
let w: World;
beforeEach(async () => {
	t = createTestApp();
	w = await createWorld(t);
});
afterEach(() => t.cleanup());

const A = () => w.campaigns.a;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 4, 5]);
const addParty = (forPlayers = true) => {
	const { id } = t.widgets.add(A(), w.id("dmA"), "party");
	if (forPlayers) t.widgets.update(A(), w.id("dmA"), id, { showOnPlayer: true });
	return id;
};
const atTable = (...who: Person[]) => {
	const { code } = t.sessions.start(A(), w.id("dmA"));
	for (const person of who) t.sessions.join(w.id(person), code);
	return code;
};
const partyOf = async (who: Person, widgetId: string) => {
	const view = (await (
		await w.api(who).get(`/campaigns/${A()}/dashboard`)
	).json()) as DashboardView;
	return view.widgets.find((widget) => widget.id === widgetId)?.view as PartyView | undefined;
};
const display = (widgetId: string) =>
	t.widgets.displayView(A()).widgets.find((widget) => widget.id === widgetId)?.view as PartyView;
const fails = (run: () => unknown) => {
	try {
		run();
	} catch (error) {
		return (error as { code?: string }).code;
	}
	return "ok";
};
const hiddenPage = async (title: string) => {
	t.campaigns.updateSettings(A(), w.id("dmA"), { newPageVisibility: "hidden" });
	const id = await w.createPage("dmA", A(), title);
	t.campaigns.updateSettings(A(), w.id("dmA"), { newPageVisibility: "revealed" });
	return id;
};
const setThumbnail = async (pageId: string) => {
	const form = new FormData();
	form.append("file", new File([PNG], "face.png"));
	const uploaded = await t.app.request(`/api/campaigns/${A()}/pages/${pageId}/images`, {
		method: "POST",
		body: form,
		headers: { cookie: w.people.dmA.cookie, "x-arathos-account": w.id("dmA") },
	});
	const { name } = (await uploaded.json()) as { name: string };
	await w.api("dmA").send("PATCH", `/campaigns/${A()}/pages/${pageId}`, { thumbnail: name });
};

describe("party (E9.4)", () => {
	test("anyone at the table adds pages they can read; the title fills the top field", async () => {
		const widget = addParty();
		const mira = await w.createPage("playerA", A(), "Mira");
		const villain = await hiddenPage("Lord Vex");
		atTable("playerA");
		const entry = t.widgets.partyAdd(A(), w.id("playerA"), widget, mira);
		expect(fails(() => t.widgets.partyAdd(A(), w.id("playerA"), widget, villain))).toBe(
			"common.not_found",
		);
		t.widgets.partyAdd(A(), w.id("dmA"), widget, villain);
		// Adding shares the thumbnail and texts with everyone at the table, page ids stay home.
		const view = await partyOf("playerA", widget);
		expect(view?.entries.map((e) => e.top)).toEqual(["Mira", "Lord Vex"]);
		expect(JSON.stringify(view)).not.toContain(villain);
		expect(view?.entries[0]).toEqual({
			id: entry,
			top: "Mira",
			left: "",
			bottomRight: "",
			thumbnail: false,
		});
		expect(display(widget)).toEqual(view as PartyView);
	});

	test("anyone at the table edits any field; the wiki never changes; removing works", async () => {
		const widget = addParty();
		const mira = await w.createPage("playerA", A(), "Mira");
		atTable("playerA", "playerA2");
		const entry = t.widgets.partyAdd(A(), w.id("dmA"), widget, mira);
		t.widgets.partyEdit(A(), w.id("playerA2"), widget, entry, "bottomRight", "HP 12");
		t.widgets.partyEdit(A(), w.id("playerA"), widget, entry, "top", "Mira the Bold");
		expect(display(widget).entries[0]).toMatchObject({
			top: "Mira the Bold",
			bottomRight: "HP 12",
		});
		const page = await (await w.api("playerA").get(`/campaigns/${A()}/pages/${mira}`)).json();
		expect((page as { title: string }).title).toBe("Mira");
		// Renaming the page doesn't change the entry either.
		await w.api("playerA").send("PATCH", `/campaigns/${A()}/pages/${mira}`, { title: "Mira II" });
		expect(display(widget).entries[0]?.top).toBe("Mira the Bold");
		expect(fails(() => t.widgets.partyEdit(A(), w.id("playerA"), widget, "nope", "top", ""))).toBe(
			"common.not_found",
		);
		t.widgets.partyRemove(A(), w.id("playerA"), widget, entry);
		expect(display(widget).entries).toEqual([]);
		expect(fails(() => t.widgets.partyRemove(A(), w.id("playerA"), widget, entry))).toBe(
			"common.not_found",
		);
	});

	test("players away from the table, or without the widget, can't touch it; it has a limit", async () => {
		const widget = addParty(false);
		const mira = await w.createPage("playerA", A(), "Mira");
		expect(fails(() => t.widgets.partyAdd(A(), w.id("playerA"), widget, mira))).toBe(
			"common.not_found",
		);
		atTable("playerA");
		expect(fails(() => t.widgets.partyAdd(A(), w.id("playerA"), widget, mira))).toBe(
			"common.not_found",
		);
		for (let n = 0; n < PARTY_MAX_ENTRIES; n++) t.widgets.partyAdd(A(), w.id("dmA"), widget, mira);
		expect(fails(() => t.widgets.partyAdd(A(), w.id("dmA"), widget, mira))).toBe("widget.full");
	});

	test("thumbnails reach the table, even of pages they can't read, and follow the page", async () => {
		const widget = addParty();
		const villain = await hiddenPage("Lord Vex");
		const room = atTable("playerA");
		const entry = t.widgets.partyAdd(A(), w.id("dmA"), widget, villain);
		const asPlayer = () =>
			t.app.request(`/api/campaigns/${A()}/widgets/${widget}/images/${entry}`, {
				headers: { cookie: w.people.playerA.cookie, "x-arathos-account": w.id("playerA") },
			});
		expect((await asPlayer()).status).toBe(404);
		await setThumbnail(villain);
		expect(display(widget).entries[0]?.thumbnail).toBe(true);
		expect((await asPlayer()).status).toBe(200);
		expect((await t.app.request(`/api/display/images/${room}/${widget}/${entry}`)).status).toBe(
			200,
		);
		// Someone not at the table gets nothing.
		const away = await t.app.request(`/api/campaigns/${A()}/widgets/${widget}/images/${entry}`, {
			headers: { cookie: w.people.playerA2.cookie, "x-arathos-account": w.id("playerA2") },
		});
		expect(away.status).toBe(404);
		expect((await t.app.request(`/api/display/images/${room}/${widget}/nope`)).status).toBe(404);
	});
});

describe("party commands over the live connection (E13.5)", () => {
	test("add, edit and remove", async () => {
		const server = serveTestApp(t);
		try {
			const widget = addParty();
			const mira = await w.createPage("dmA", A(), "Mira");
			const url = new URL(`/api/ws?as=${w.id("dmA")}`, server.url);
			url.protocol = "ws:";
			const socket = new WebSocket(url.toString(), {
				headers: { cookie: w.people.dmA.cookie, origin: server.url.origin },
			} as unknown as string[]);
			const messages: ServerMessage[] = [];
			socket.addEventListener("message", (e) => messages.push(JSON.parse(String(e.data))));
			await new Promise((resolve) => socket.addEventListener("open", resolve));
			const command = async (type: string, payload: unknown) => {
				const id = crypto.randomUUID();
				socket.send(JSON.stringify({ v: PROTOCOL_VERSION, kind: "command", id, type, payload }));
				for (let i = 0; i < 100; i++) {
					const ack = messages.find((m) => m.kind === "ack" && m.id === id);
					if (ack !== undefined) return ack as { ok: boolean; result?: { entryId?: string } };
					await Bun.sleep(10);
				}
				throw new Error("no ack");
			};
			const target = { campaignId: A(), widgetId: widget };
			const added = await command(PARTY_ADD, { ...target, pageId: mira });
			const entryId = added.result?.entryId ?? "";
			expect(entryId).not.toBe("");
			expect(
				await command(PARTY_EDIT, { ...target, entryId, field: "left", text: "Asleep" }),
			).toMatchObject({ ok: true });
			expect(display(widget).entries[0]?.left).toBe("Asleep");
			expect(await command(PARTY_REMOVE, { ...target, entryId })).toMatchObject({ ok: true });
			expect(display(widget).entries).toEqual([]);
			socket.close();
		} finally {
			await server.stop();
		}
	});
});
