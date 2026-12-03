import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type DashboardView, PROTOCOL_VERSION, type ServerMessage } from "@arathos/shared";
import { WIKI_WIDGET_CLEAR, WIKI_WIDGET_PIN, WIKI_WIDGET_SEND } from "@arathos/widget-wiki";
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
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

async function addWiki(options: { forPlayers?: boolean } = {}) {
	const { id } = t.widgets.add(A(), w.id("dmA"), "wiki");
	if (options.forPlayers) t.widgets.update(A(), w.id("dmA"), id, { showOnPlayer: true });
	return id;
}
async function sectionOf(
	who: Person,
	visibility: "revealed" | "hidden" = "revealed",
	title = "Keep",
) {
	const pageId = await w.createPage(who, A(), title);
	const sectionId = t.pages.addSection(A(), pageId, w.id(who), {
		title: "Gate",
		markdown: "MARK-gate",
		visibility,
	});
	return { pageId, sectionId };
}
const dashboard = async (who: Person) =>
	(await (await w.api(who).get(`/campaigns/${A()}/dashboard`)).json()) as DashboardView;
const viewOf = async (who: Person, widgetId: string) =>
	(await dashboard(who)).widgets.find((widget) => widget.id === widgetId)?.view;
const display = (widgetId: string) =>
	t.widgets.displayView(A()).widgets.find((widget) => widget.id === widgetId)?.view;
const atTable = (...who: Person[]) => {
	const { code } = t.sessions.start(A(), w.id("dmA"));
	for (const person of who) t.sessions.join(w.id(person), code);
	return code;
};
const code = (error: unknown) => (error as { code?: string }).code;
const fails = (run: () => void) => {
	try {
		run();
	} catch (error) {
		return code(error);
	}
	return "ok";
};

describe("sending a section to the display view (E9.2)", () => {
	test("the display shows the section with its page's title and thumbnail; readers see its name", async () => {
		const widget = await addWiki({ forPlayers: true });
		const { pageId, sectionId } = await sectionOf("dmA");
		t.widgets.wikiSend(A(), w.id("dmA"), widget, sectionId);
		expect(display(widget)).toEqual({
			section: { pageId, pageTitle: "Keep", thumbnail: null, title: "Gate", markdown: "MARK-gate" },
		});
		atTable("playerA");
		expect(await viewOf("playerA", widget)).toEqual({
			pinned: false,
			current: { pageId, pageTitle: "Keep", sectionId, sectionTitle: "Gate", thumbnail: null },
		});
	});

	test("a hidden section reaches the display but not players who can't read it", async () => {
		const widget = await addWiki({ forPlayers: true });
		const { sectionId } = await sectionOf("dmA", "hidden", "Vault");
		t.widgets.wikiSend(A(), w.id("dmA"), widget, sectionId);
		atTable("playerA");
		expect((display(widget) as { section: { markdown: string } }).section.markdown).toBe(
			"MARK-gate",
		);
		const forPlayer = await viewOf("playerA", widget);
		expect(forPlayer).toEqual({ pinned: false, current: null });
		expect(JSON.stringify(await dashboard("playerA"))).not.toContain("Vault");
		// The wiki still hides it.
		const page = await w.api("playerA").get(`/campaigns/${A()}/search?q=MARK`);
		expect(JSON.stringify(await page.json())).not.toContain("MARK-gate");
	});

	test("players send readable sections to wiki widgets on their dashboard, at the table only", async () => {
		const mine = await sectionOf("playerA");
		const hidden = await sectionOf("dmA", "hidden", "Vault");
		const shown = await addWiki({ forPlayers: true });
		const dmOnly = await addWiki();
		const player = w.id("playerA");
		expect(fails(() => t.widgets.wikiSend(A(), player, shown, mine.sectionId))).toBe(
			"common.not_found",
		);
		atTable("playerA");
		expect(fails(() => t.widgets.wikiSend(A(), player, shown, mine.sectionId))).toBe("ok");
		expect(fails(() => t.widgets.wikiSend(A(), player, dmOnly, mine.sectionId))).toBe(
			"common.not_found",
		);
		expect(fails(() => t.widgets.wikiSend(A(), player, shown, hidden.sectionId))).toBe(
			"common.not_found",
		);
		expect(fails(() => t.widgets.wikiSend(A(), w.id("outsider"), shown, mine.sectionId))).toBe(
			"common.not_found",
		);
		// Players neither clear nor pin.
		expect(fails(() => t.widgets.wikiClear(A(), player, shown))).toBe("common.forbidden");
		expect(fails(() => t.widgets.wikiPin(A(), player, shown, true))).toBe("common.forbidden");
	});

	test("DMs pin a widget so players can't replace it, and clear it", async () => {
		const widget = await addWiki({ forPlayers: true });
		const first = await sectionOf("dmA");
		const second = await sectionOf("playerA", "revealed", "Tower");
		atTable("playerA");
		t.widgets.wikiSend(A(), w.id("dmA"), widget, first.sectionId);
		t.widgets.wikiPin(A(), w.id("dmA"), widget, true);
		expect(fails(() => t.widgets.wikiSend(A(), w.id("playerA"), widget, second.sectionId))).toBe(
			"widget.pinned",
		);
		// The DM still can.
		t.widgets.wikiSend(A(), w.id("dmA"), widget, second.sectionId);
		expect(await viewOf("playerA", widget)).toMatchObject({
			pinned: true,
			current: { pageTitle: "Tower" },
		});
		t.widgets.wikiClear(A(), w.id("dmA"), widget);
		expect(display(widget)).toEqual({ section: null });
	});

	test("edits show live; deleting the section clears the widget", async () => {
		const widget = await addWiki();
		const { sectionId } = await sectionOf("dmA");
		t.widgets.wikiSend(A(), w.id("dmA"), widget, sectionId);
		const refreshed: string[] = [];
		const publish = t.realtime.publish.bind(t.realtime);
		t.realtime.publish = (topic, type, payload, correlationId) => {
			refreshed.push(type);
			publish(topic, type, payload, correlationId);
		};
		t.pages.updateSection(A(), sectionId, w.id("dmA"), {
			title: "Gate",
			markdown: "MARK-new",
			version: 1,
		});
		expect(refreshed).toContain("widgets.changed");
		expect((display(widget) as { section: { markdown: string } }).section.markdown).toBe(
			"MARK-new",
		);
		t.pages.deleteSection(A(), sectionId, w.id("dmA"));
		expect(display(widget)).toEqual({ section: null });
	});

	test("the display serves the thumbnail and images of the section on show, nothing else", async () => {
		const widget = await addWiki();
		const { pageId, sectionId } = await sectionOf("dmA", "hidden");
		const upload = async (name: string, extra: number) => {
			const form = new FormData();
			form.append("file", new File([new Uint8Array([...PNG, extra])], name));
			const response = await t.app.request(`/api/campaigns/${A()}/pages/${pageId}/images`, {
				method: "POST",
				body: form,
				headers: { cookie: w.people.dmA.cookie, "x-arathos-account": w.id("dmA") },
			});
			return ((await response.json()) as { name: string }).name;
		};
		const shown = await upload("map.png", 1);
		const other = await upload("secret.png", 2);
		t.pages.updateSection(A(), sectionId, w.id("dmA"), {
			title: "Gate",
			markdown: `![[${shown}]]`,
			version: 1,
		});
		const room = atTable();
		const get = (name: string, at = room, id = widget) =>
			t.app.request(`/api/display/images/${at}/${id}/${name}`);
		// Nothing on show yet.
		expect((await get(shown)).status).toBe(404);
		t.widgets.wikiSend(A(), w.id("dmA"), widget, sectionId);
		const served = await get(shown);
		expect(served.status).toBe(200);
		expect(served.headers.get("cache-control")).toBe("private, no-cache");
		expect((await get(other)).status).toBe(404);
		expect((await get(shown, "ZZZZZZ")).status).toBe(404);
		expect((await get(shown, room, "nope")).status).toBe(404);
		// Turned off, it serves nothing.
		t.widgets.update(A(), w.id("dmA"), widget, { enabled: false });
		expect((await get(shown)).status).toBe(404);
	});
});

describe("room code widget (E9.1)", () => {
	test("the display shows the live session's code", async () => {
		const { id } = t.widgets.add(A(), w.id("dmA"), "room-code");
		expect(display(id)).toEqual({ code: null });
		const room = atTable();
		expect(display(id)).toEqual({ code: room });
	});
});

describe("commands over the live connection (E13.5)", () => {
	test("send and pin are registered, with errors as codes", async () => {
		const server = serveTestApp(t);
		try {
			const widget = await addWiki({ forPlayers: true });
			const { sectionId } = await sectionOf("dmA");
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
					if (ack !== undefined) return ack;
					await Bun.sleep(10);
				}
				throw new Error("no ack");
			};
			expect(
				await command(WIKI_WIDGET_SEND, { campaignId: A(), widgetId: widget, sectionId }),
			).toMatchObject({ ok: true });
			expect(
				await command(WIKI_WIDGET_PIN, { campaignId: A(), widgetId: "nope", pinned: true }),
			).toMatchObject({ ok: false, code: "common.not_found" });
			expect(await command(WIKI_WIDGET_CLEAR, { campaignId: A(), widgetId: widget })).toMatchObject(
				{ ok: true },
			);
			expect(display(widget)).toEqual({ section: null });
			socket.close();
		} finally {
			await server.stop();
		}
	});
});
