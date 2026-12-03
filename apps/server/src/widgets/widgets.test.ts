import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	type DashboardView,
	type DmDashboard,
	MAX_WIDGETS_PER_CAMPAIGN,
	WIDGETS_CHANGED,
} from "@arathos/shared";
import { createTestApp, type TestApp } from "../test-utils.ts";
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
		expect(view.layouts).toEqual({ dm: [place(other.id, 4)], player: [] });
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
			widgets: [{ id: shown.id, type: "party", number: 1 }],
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
		expect((await dm()).layouts).toEqual({ dm: [place(id)], player: [{ ...place(id), w: 8 }] });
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
