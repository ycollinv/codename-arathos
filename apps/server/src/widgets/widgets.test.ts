import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	type DashboardView,
	DISPLAY_VIEW,
	type DisplayView,
	type DmDashboard,
	MAX_WIDGETS_PER_CAMPAIGN,
	WIDGETS_CHANGED,
} from "@arathos/shared";
import { createTestApp, serveTestApp, type TestApp } from "../test-utils.ts";
import { createWorld, type World } from "../wiki/test-world.ts";

type Person = Parameters<World["api"]>[0];

let t: TestApp;
let w: World;
let events: { topic: string; type: string; payload: unknown }[];

beforeEach(async () => {
	t = createTestApp();
	w = await createWorld(t);
	events = [];
	const publish = t.realtime.publish.bind(t.realtime);
	t.realtime.publish = (topic, type, payload, correlationId) => {
		events.push({ topic, type, payload });
		publish(topic, type, payload, correlationId);
	};
});
afterEach(() => t.cleanup());

const A = () => w.campaigns.a;
const dashboard = async (who: Person, campaignId = A()) => {
	const response = await w.api(who).get(`/campaigns/${campaignId}/dashboard`);
	return { status: response.status, view: (await response.json()) as DashboardView };
};
const dm = async () => (await dashboard("dmA")).view as DmDashboard;
const add = async (type: string, who: Person = "dmA") => {
	const response = await w.api(who).send("POST", `/campaigns/${A()}/widgets`, { type });
	return { status: response.status, id: ((await response.json()) as { id?: string }).id ?? "" };
};
const patch = (id: string, body: unknown, who: Person = "dmA") =>
	w.api(who).send("PATCH", `/campaigns/${A()}/widgets/${id}`, body);
const saveLayout = (kind: string, layout: unknown, who: Person = "dmA") =>
	w.api(who).send("PUT", `/campaigns/${A()}/dashboard/layouts/${kind}`, { layout });
const place = (i: string, y = 0) => ({ i, x: 0, y, w: 6, h: 4 });
/** playerA joins the live session (E7.3). */
const atTable = (who: Person = "playerA") => {
	const { code } = t.sessions.start(A(), w.id("dmA"));
	t.sessions.join(w.id(who), code);
};

describe("adding and removing widgets (E8.2)", () => {
	test("DMs add any MVP widget, several times, each numbered and with its own state", async () => {
		for (const type of ["room-code", "wiki", "party", "combat-tracker", "party"]) {
			expect((await add(type)).status).toBe(201);
		}
		const view = await dm();
		expect(view.widgets.map(({ type, number }) => `${type} ${number}`)).toEqual([
			"room-code 1",
			"wiki 1",
			"party 1",
			"combat-tracker 1",
			"party 2",
		]);
		expect(view.widgets.every((widget) => widget.enabled && !widget.showOnPlayer)).toBe(true);
		expect(new Set(view.widgets.map((widget) => widget.id)).size).toBe(5);
		expect(events.filter((event) => event.type === WIDGETS_CHANGED)).toHaveLength(5);
		expect(events.at(-1)).toEqual({ topic: `campaign:${A()}`, type: WIDGETS_CHANGED, payload: {} });
	});

	test("unknown types are refused, and there is a limit per campaign", async () => {
		expect((await add("dice-roller")).status).toBe(400);
		for (let n = 0; n < MAX_WIDGETS_PER_CAMPAIGN; n++) await add("party");
		expect((await add("party")).status).toBe(409);
	});

	test("removing deletes the instance and its places on both dashboards", async () => {
		const { id } = await add("party");
		const other = await add("party");
		await patch(id, { showOnPlayer: true });
		await saveLayout("dm", [place(id), place(other.id, 4)]);
		await saveLayout("player", [place(id)]);
		const response = await w.api("dmA").send("DELETE", `/campaigns/${A()}/widgets/${id}`);
		expect(response.status).toBe(204);
		const view = await dm();
		expect(view.widgets.map((widget) => widget.id)).toEqual([other.id]);
		expect(view.layouts.dm).toEqual([place(other.id, 4)]);
		expect(view.layouts.player).toEqual([]);
		expect(view.layouts.display.map((item) => item.i)).toEqual([other.id]);
		// A new one gets the next number (the highest is still 2).
		await add("party");
		expect((await dm()).widgets.map((widget) => widget.number)).toEqual([2, 3]);
		expect((await w.api("dmA").send("DELETE", `/campaigns/${A()}/widgets/${id}`)).status).toBe(404);
	});

	test("only the campaign's DMs change widgets; others get 404", async () => {
		const { id } = await add("party");
		for (const who of ["playerA", "dmB", "outsider"] as const) {
			expect((await add("party", who)).status).toBe(404);
			expect((await patch(id, { enabled: false }, who)).status).toBe(404);
			expect((await saveLayout("dm", [], who)).status).toBe(404);
			expect((await w.api(who).send("DELETE", `/campaigns/${A()}/widgets/${id}`)).status).toBe(404);
		}
		// A widget of another campaign is not found through this one.
		const elsewhere = await w
			.api("dmB")
			.send("POST", `/campaigns/${w.campaigns.b}/widgets`, { type: "party" });
		const foreign = ((await elsewhere.json()) as { id: string }).id;
		expect((await patch(foreign, { enabled: false })).status).toBe(404);
		expect((await dashboard("outsider")).status).toBe(404);
	});
});

describe("toggling and the player dashboard (E8.3, E8.4)", () => {
	test("players at the table see only widgets that are on and put on their dashboard", async () => {
		const shown = await add("party");
		const off = await add("combat-tracker");
		const dmOnly = await add("wiki");
		await add("room-code");
		await patch(shown.id, { showOnPlayer: true });
		await patch(off.id, { showOnPlayer: true });
		await patch(off.id, { enabled: false });
		await saveLayout("player", [place(shown.id), place(off.id, 4), place(dmOnly.id, 8)]);

		// Not at the table: nothing.
		expect((await dashboard("playerA")).view).toEqual({ role: "player", widgets: [], layout: [] });
		atTable();
		const { view } = await dashboard("playerA");
		expect(view).toEqual({
			role: "player",
			widgets: [{ id: shown.id, type: "party", number: 1, version: 1, view: { entries: [] } }],
			layout: [place(shown.id)],
		});
		// Someone who didn't join sees nothing either.
		expect((await dashboard("playerA2")).view).toEqual({
			role: "player",
			widgets: [],
			layout: [],
		});

		// Turning it back on restores it, with its place.
		await patch(off.id, { enabled: true });
		const after = (await dashboard("playerA")).view;
		expect(after.role === "player" && after.layout).toEqual([place(shown.id), place(off.id, 4)]);
	});

	test("widgets without player controls never go on the player dashboard", async () => {
		const { id } = await add("room-code");
		const response = await patch(id, { showOnPlayer: true });
		expect(response.status).toBe(400);
		expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
			"widget.no_player_controls",
		);
		expect((await patch(id, { enabled: false })).status).toBe(204);
		expect((await patch(id, {})).status).toBe(400);
	});
});

describe("arranging dashboards (E8.5)", () => {
	test("DMs save both grids; unknown and repeated widgets are dropped", async () => {
		const { id } = await add("party");
		expect((await saveLayout("dm", [place(id), place(id, 4), place("nope")])).status).toBe(204);
		expect((await saveLayout("player", [{ ...place(id), w: 8 }])).status).toBe(204);
		const { layouts } = await dm();
		expect(layouts.dm).toEqual([place(id)]);
		expect(layouts.player).toEqual([{ ...place(id), w: 8 }]);
		// Saving again replaces the grid.
		await saveLayout("dm", [{ ...place(id), x: 6 }]);
		expect((await dm()).layouts.dm).toEqual([{ ...place(id), x: 6 }]);
	});

	test("grids outside the 12 columns and unknown dashboards are refused", async () => {
		const { id } = await add("party");
		expect((await saveLayout("dm", [{ ...place(id), x: 8 }])).status).toBe(400);
		expect((await saveLayout("display", [])).status).toBe(404);
	});
});

describe("logs (E13)", () => {
	test("record events, never state", async () => {
		const { id } = await add("party");
		await patch(id, { enabled: false });
		await saveLayout("dm", [place(id)]);
		const names = t.out.lines.map((line) => line["event"]);
		expect(names).toContain("widget.added");
		expect(names).toContain("widget.updated");
		expect(names).toContain("dashboard.layout_saved");
		expect(t.out.lines.some((line) => "state" in line || "layout" in line)).toBe(false);
	});
});

describe("the display view (E8.6)", () => {
	const spot = (i: string, x: number, y: number, size = 0.3) => ({ i, x, y, w: size, h: size });
	const saveDisplay = (layout: unknown, who: Person = "dmA") =>
		w.api(who).send("PUT", `/campaigns/${A()}/display/layout`, { layout });

	test("new widgets are placed in free space", async () => {
		const a = await add("party");
		const b = await add("wiki");
		expect((await dm()).layouts.display).toEqual([spot(a.id, 0, 0), spot(b.id, 0.3, 0)]);
	});

	test("DMs save places as fractions and in drawing order; displays get only widgets that are on", async () => {
		const a = await add("party");
		const b = await add("wiki");
		const layout = [spot(b.id, 0.5, 0.5, 0.5), spot(a.id, 0.1, 0.2, 0.25), spot("gone", 0, 0)];
		expect((await saveDisplay(layout)).status).toBe(204);
		expect((await dm()).layouts.display).toEqual(layout.slice(0, 2));
		await patch(b.id, { enabled: false });
		expect(t.widgets.displayView(A())).toEqual({
			widgets: [{ id: a.id, type: "party", number: 1, view: { entries: [] } }],
			layout: [spot(a.id, 0.1, 0.2, 0.25)],
		});
		// Off keeps its place for when it comes back (E8.3).
		await patch(b.id, { enabled: true });
		expect(t.widgets.displayView(A()).layout).toEqual(layout.slice(0, 2));
	});

	test("only DMs save it, and only inside the canvas", async () => {
		const { id } = await add("party");
		expect((await saveDisplay([spot(id, 0.8, 0)])).status).toBe(400);
		expect((await saveDisplay([spot(id, 0, 0)], "playerA")).status).toBe(404);
	});

	test("connected displays receive their view at once and after every change", async () => {
		const server = serveTestApp(t);
		try {
			const { id } = await add("party");
			const { code } = t.sessions.start(A(), w.id("dmA"));
			const url = new URL(`/api/display/ws?code=${code}&display=screen-0001`, server.url);
			url.protocol = "ws:";
			const socket = new WebSocket(url.toString(), {
				headers: { origin: server.url.origin },
			} as unknown as string[]);
			const views: DisplayView[] = [];
			socket.addEventListener("message", (e) => {
				const message = JSON.parse(String(e.data)) as { type: string } & DisplayView;
				if (message.type === DISPLAY_VIEW) views.push(message);
			});
			await new Promise((resolve) => socket.addEventListener("open", resolve));
			await Bun.sleep(30);
			expect(views.at(-1)?.widgets.map((widget) => widget.id)).toEqual([id]);
			await patch(id, { enabled: false });
			await Bun.sleep(30);
			expect(views.at(-1)?.widgets).toEqual([]);
			socket.close();
		} finally {
			await server.stop();
		}
	});
});

describe("scenes (E8.7)", () => {
	type Listed = { scenes: { id: string; name: string; widgets: number }[] };
	const list = async (who: Person = "dmA") =>
		(await (await w.api(who).get(`/campaigns/${A()}/scenes`)).json()) as Listed;
	const create = async (name: string) => {
		const response = await w.api("dmA").send("POST", `/campaigns/${A()}/scenes`, { name });
		return { status: response.status, id: ((await response.json()) as { id?: string }).id ?? "" };
	};
	const scene = (id: string, method: string, path = "", body?: unknown, who: Person = "dmA") =>
		w.api(who).send(method, `/campaigns/${A()}/scenes/${id}${path}`, body);
	const spot = (i: string, x: number) => ({ i, x, y: 0, w: 0.3, h: 0.3 });

	test("are created, renamed, updated and deleted by DMs, live or not", async () => {
		const party = await add("party");
		await add("wiki");
		const tavern = await create("  Tavern ");
		expect(tavern.status).toBe(201);
		atTable();
		expect((await create("Ambush")).status).toBe(201);
		expect((await list()).scenes.map(({ name, widgets }) => `${name}:${widgets}`)).toEqual([
			"Ambush:2",
			"Tavern:2",
		]);
		expect((await scene(tavern.id, "PATCH", "", { name: "Inn" })).status).toBe(204);
		await patch(party.id, { enabled: false });
		expect((await scene(tavern.id, "PUT", "/setup")).status).toBe(204);
		expect((await list()).scenes.find((s) => s.id === tavern.id)).toMatchObject({
			name: "Inn",
			widgets: 1,
		});
		expect((await scene(tavern.id, "DELETE")).status).toBe(204);
		expect((await list()).scenes.map((s) => s.name)).toEqual(["Ambush"]);
		expect((await create(" ")).status).toBe(400);
		expect(t.out.lines.some((line) => JSON.stringify(line).includes("Ambush"))).toBe(false);
	});

	test("are the DMs' alone; others get 404", async () => {
		const { id } = await create("Tavern");
		for (const who of ["playerA", "dmB", "outsider"] as const) {
			expect((await w.api(who).get(`/campaigns/${A()}/scenes`)).status).toBe(404);
			expect((await scene(id, "POST", "/activate", undefined, who)).status).toBe(404);
			expect((await scene(id, "DELETE", "", undefined, who)).status).toBe(404);
		}
		expect((await scene("nope", "POST", "/activate")).status).toBe(404);
	});

	test("activating applies widgets, state and display layout at once; others turn off", async () => {
		const party = await add("party");
		const wiki = await add("wiki");
		await w.api("dmA").send("PUT", `/campaigns/${A()}/display/layout`, {
			layout: [spot(party.id, 0.7), spot(wiki.id, 0)],
		});
		await patch(wiki.id, { enabled: false });
		const { id } = await create("Tavern");
		// The table moves on: the wiki comes on, the party moves, a new widget arrives.
		await patch(wiki.id, { enabled: true });
		await w.api("dmA").send("PUT", `/campaigns/${A()}/display/layout`, {
			layout: [spot(party.id, 0), spot(wiki.id, 0.4)],
		});
		const later = await add("combat-tracker");
		events.length = 0;

		expect((await scene(id, "POST", "/activate")).status).toBe(204);
		const view = await dm();
		expect(view.widgets.map((widget) => [widget.type, widget.enabled])).toEqual([
			["party", true],
			["wiki", false],
			["combat-tracker", false],
		]);
		expect(t.widgets.displayView(A())).toEqual({
			widgets: [{ id: party.id, type: "party", number: 1, view: { entries: [] } }],
			layout: [spot(party.id, 0.7)],
		});
		// Places of widgets the scene didn't place are kept.
		expect(view.layouts.display.map((item) => item.i)).toEqual([wiki.id, later.id, party.id]);
		expect(events.filter((event) => event.type === WIDGETS_CHANGED)).toHaveLength(1);
	});

	test("there is a limit per campaign", async () => {
		for (let n = 0; n < 50; n++) await create(`Scene ${n}`);
		expect((await create("One more")).status).toBe(409);
	});
});
