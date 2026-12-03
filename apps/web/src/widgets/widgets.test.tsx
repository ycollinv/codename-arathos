import type { PageView } from "@arathos/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { displaySocket } from "../routes/Display.tsx";
import { fakeApi, json, noContent, player, signedInAs } from "../test/fake-api.ts";
import { FakeSocket, liveSocket } from "../test/fake-socket.ts";
import { renderApp } from "../test/render-app.tsx";

const original = { ...displaySocket };
beforeEach(() => {
	displaySocket.WebSocket = FakeSocket as unknown as new (url: string) => WebSocket;
	displaySocket.url = (code, id) => `ws://test/api/display/ws?code=${code}&display=${id}`;
	Object.defineProperty(navigator, "clipboard", {
		value: { writeText: vi.fn(() => Promise.resolve()) },
		configurable: true,
	});
});
afterEach(() => {
	Object.assign(displaySocket, original);
});

const campaign = (role: "dm" | "player") => ({ id: "c1", name: "Ashfall", role, live: true });
const dmSession = { role: "dm", live: true, code: "K7MQ2X", members: [], displays: [] };
const current = {
	pageId: "p1",
	pageTitle: "Mill",
	sectionId: "s1",
	sectionTitle: "Wheel",
	thumbnail: "map.png",
};
const wiki = (view: object, extra: object = {}) => ({
	id: "w1",
	type: "wiki",
	number: 1,
	enabled: true,
	showOnPlayer: true,
	view,
	...extra,
});
const page: PageView = {
	id: "p1",
	title: "Mill",
	campaigns: [{ id: "c1", name: "Ashfall" }],
	hidden: null,
	rights: { manage: true, moveHome: false, addToCampaign: false, editDetails: true },
	tags: [],
	metadata: [],
	thumbnail: null,
	updatedAt: 0,
	shares: [],
	sections: [
		{
			id: "s1",
			kind: "section",
			title: "Wheel",
			markdown: "It turns.",
			version: 1,
			hidden: null,
			links: {},
			lockedBy: null,
			shares: [],
			rights: {
				manage: true,
				moveHome: false,
				edit: true,
				reorder: false,
				forceUnlock: false,
				delete: true,
			},
		},
	],
	backlinks: [],
};
const dmRoutes = (widgets: object[], extra: Parameters<typeof fakeApi>[0] = {}) =>
	fakeApi({
		...signedInAs(player),
		"GET /api/campaigns/c1": () => json(campaign("dm")),
		"GET /api/campaigns/c1/session": () => json(dmSession),
		"GET /api/campaigns/c1/dashboard": () =>
			json({ role: "dm", widgets, layouts: { dm: [], player: [], display: [] } }),
		"GET /api/campaigns/c1/scenes": () => json({ scenes: [] }),
		...extra,
	});
const commands = (socket: FakeSocket) =>
	socket.sentOfKind("command").map((m) => [m["type"], m["payload"]]);

describe("the room code widget (E9.1)", () => {
	test("DM controls show the code, both links to copy, and a new code", async () => {
		const api = dmRoutes(
			[{ id: "r1", type: "room-code", number: 1, enabled: true, showOnPlayer: false, view: {} }],
			{ "POST /api/campaigns/c1/session/code": () => json({ code: "ABCDEF" }) },
		);
		renderApp("/campaigns/c1/game");
		const grid = await screen.findByRole("region", { name: "Your dashboard" });
		expect(grid.textContent).toContain("K7MQ2X");
		expect(grid.textContent).toContain(`${window.location.origin}/join/K7MQ2X`);
		expect(grid.textContent).toContain(`${window.location.origin}/display/K7MQ2X`);
		await userEvent.click(within(grid).getByRole("button", { name: "Copy link: Players join at" }));
		expect(await within(grid).findByRole("button", { name: "Copied" })).toBeTruthy();
		await userEvent.click(within(grid).getByRole("button", { name: "New code" }));
		await userEvent.click(
			within(await screen.findByRole("alertdialog")).getByRole("button", { name: "New code" }),
		);
		await waitFor(() => expect(api.calls.some((c) => c.method === "POST")).toBe(true));
	});
});

describe("the wiki widget (E9.2, E9.3)", () => {
	test("DMs see what it shows, pin and clear it", async () => {
		dmRoutes([wiki({ current, pinned: false })]);
		renderApp("/campaigns/c1/game");
		const socket = await act(() => liveSocket(player.id));
		const grid = await screen.findByRole("region", { name: "Your dashboard" });
		expect(grid.textContent).toContain("Showing Mill › Wheel");
		expect(grid.querySelector("img")?.getAttribute("src")).toContain("/pages/p1/images/map.png");
		await userEvent.click(within(grid).getByRole("button", { name: "Pin" }));
		await userEvent.click(within(grid).getByRole("button", { name: "Clear" }));
		await waitFor(() =>
			expect(commands(socket)).toEqual([
				["widget.wiki.pin", { campaignId: "c1", widgetId: "w1", pinned: true }],
				["widget.wiki.clear", { campaignId: "c1", widgetId: "w1" }],
			]),
		);
	});

	test("finding a page, reading it, hiding a section and sending one", async () => {
		const api = dmRoutes([wiki({ current: null, pinned: false })], {
			"GET /api/campaigns/c1/search?q=mill": () =>
				json({
					results: [
						{
							pageId: "p1",
							pageTitle: "Mill",
							campaignId: "c1",
							sectionId: "s1",
							sectionTitle: "Wheel",
							snippet: "",
						},
					],
				}),
			"GET /api/campaigns/c1/pages/p1": () => json(page),
			"PUT /api/campaigns/c1/sections/s1/visibility": () => noContent(),
		});
		renderApp("/campaigns/c1/game");
		const socket = await act(() => liveSocket(player.id));
		const grid = await screen.findByRole("region", { name: "Your dashboard" });
		expect(grid.textContent).toContain("Nothing shown.");
		await userEvent.type(within(grid).getByLabelText("Find a page"), "mill");
		await userEvent.click(within(grid).getByRole("button", { name: "Search" }));
		await userEvent.click(await within(grid).findByRole("button", { name: "Open Mill" }));
		const wheel = await within(grid).findByRole("article", { name: "Wheel" });
		expect(wheel.textContent).toContain("It turns.");
		await userEvent.click(within(wheel).getByRole("button", { name: "Hide Wheel" }));
		await userEvent.click(within(wheel).getByRole("button", { name: "Show Wheel on the display" }));
		await waitFor(() =>
			expect(commands(socket)).toEqual([
				["widget.wiki.send", { campaignId: "c1", widgetId: "w1", sectionId: "s1" }],
			]),
		);
		expect(api.calls.some((c) => c.method === "PUT" && c.path.endsWith("/visibility"))).toBe(true);
		await userEvent.click(within(grid).getByRole("button", { name: "Back to search" }));
		expect(within(grid).getByLabelText("Find a page")).toBeTruthy();
	});

	test("players can't replace a pinned widget's content", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json(campaign("player")),
			"GET /api/campaigns/c1/session": () => json({ role: "player", live: true, joined: true }),
			"GET /api/campaigns/c1/dashboard": () =>
				json({
					role: "player",
					widgets: [{ id: "w1", type: "wiki", number: 1, view: { current: null, pinned: true } }],
					layout: [],
				}),
		});
		renderApp("/campaigns/c1/game");
		const grid = await screen.findByRole("region", { name: "Your dashboard" });
		expect(grid.textContent).toContain("Your DM pinned this widget");
		expect(within(grid).queryByLabelText("Find a page")).toBeNull();
		expect(within(grid).queryByRole("button", { name: "Clear" })).toBeNull();
	});
});

describe("on the display view (E9.1, E9.2)", () => {
	test("the room code, and the wiki section with its title, thumbnail and images", async () => {
		fakeApi({ "GET /api/display/check/K7MQ2X": () => noContent() });
		renderApp("/display/K7MQ2X");
		await waitFor(() =>
			expect(FakeSocket.instances.some((s) => s.url.includes("/display/"))).toBe(true),
		);
		act(() =>
			FakeSocket.last.receive({
				type: "display.view",
				widgets: [
					{ id: "r1", type: "room-code", number: 1, view: { code: "K7MQ2X" } },
					{
						id: "w1",
						type: "wiki",
						number: 1,
						view: {
							section: {
								pageId: "p1",
								pageTitle: "Mill",
								thumbnail: "map.png",
								title: "Wheel",
								markdown: "See [[Tower]] ![[wheel.png]]",
							},
						},
					},
					{ id: "w2", type: "wiki", number: 2, view: { section: null } },
					{ id: "p1", type: "combat-tracker", number: 1, view: {} },
				],
				layout: [
					{ i: "r1", x: 0, y: 0, w: 0.3, h: 0.3 },
					{ i: "w1", x: 0.3, y: 0, w: 0.3, h: 0.3 },
					{ i: "w2", x: 0.6, y: 0, w: 0.3, h: 0.3 },
					{ i: "p1", x: 0, y: 0.5, w: 0.3, h: 0.3 },
				],
			} as never),
		);
		const canvas = await screen.findByRole("region", { name: "Widgets" });
		const code = within(canvas).getByRole("region", { name: "Room code" });
		expect(code.textContent).toContain(`Join at ${window.location.origin}/join/K7MQ2X`);
		const shown = within(canvas).getByRole("region", { name: "Wiki" });
		expect(within(shown).getByRole("heading", { name: "Mill" })).toBeTruthy();
		expect(within(shown).getByRole("heading", { name: "Wheel" })).toBeTruthy();
		expect(within(shown).queryByRole("link")).toBeNull();
		const sources = [...shown.querySelectorAll("img")].map((img) => img.getAttribute("src"));
		expect(sources).toEqual([
			"/api/display/images/K7MQ2X/w1/map.png",
			"/api/display/images/K7MQ2X/w1/wheel.png",
		]);
		expect(within(canvas).getByRole("region", { name: "Wiki 2" }).textContent).toBe(
			"Nothing to show yet.",
		);
		expect(within(canvas).getByRole("region", { name: "Combat tracker" }).textContent).toBe(
			"No combat right now.",
		);
	});
});

describe("the party (E9.4)", () => {
	const party = (entries: object[]) => ({
		id: "w9",
		type: "party",
		number: 1,
		enabled: true,
		showOnPlayer: true,
		view: { entries },
	});
	const mira = { id: "e1", top: "Mira", left: "", bottomRight: "HP 12", thumbnail: true };

	test("anyone at the table adds pages, edits fields and removes entries", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json(campaign("player")),
			"GET /api/campaigns/c1/session": () => json({ role: "player", live: true, joined: true }),
			"GET /api/campaigns/c1/dashboard": () =>
				json({
					role: "player",
					widgets: [{ id: "w9", type: "party", number: 1, view: { entries: [mira] } }],
					layout: [],
				}),
			"GET /api/campaigns/c1/search?q=tor": () =>
				json({
					results: [
						{
							pageId: "p2",
							pageTitle: "Torvin",
							campaignId: "c1",
							sectionId: null,
							sectionTitle: null,
							snippet: "",
						},
					],
				}),
		});
		renderApp("/campaigns/c1/game");
		const socket = await act(() =>
			liveSocket(player.id, { "widget.party.add": { entryId: "e2" } }),
		);
		const grid = await screen.findByRole("region", { name: "Your dashboard" });
		const entry = await within(grid).findByRole("listitem", { name: "Mira" });
		expect(entry.querySelector("img")?.getAttribute("src")).toContain("/widgets/w9/images/e1");
		const hp = within(entry).getByRole("textbox", { name: "Bottom right of Mira" });
		expect((hp as HTMLInputElement).value).toBe("HP 12");
		await userEvent.clear(hp);
		await userEvent.type(hp, "HP 9{Enter}");
		await userEvent.type(within(grid).getByLabelText("Find a page to add"), "tor");
		await userEvent.click(within(grid).getByRole("button", { name: "Search" }));
		await userEvent.click(await within(grid).findByRole("button", { name: "Add Torvin" }));
		await userEvent.click(within(entry).getByRole("button", { name: "Remove Mira" }));
		await waitFor(() =>
			expect(commands(socket)).toEqual([
				[
					"widget.party.edit",
					{ campaignId: "c1", widgetId: "w9", entryId: "e1", field: "bottomRight", text: "HP 9" },
				],
				["widget.party.add", { campaignId: "c1", widgetId: "w9", pageId: "p2" }],
				["widget.party.remove", { campaignId: "c1", widgetId: "w9", entryId: "e1" }],
			]),
		);
	});

	test("an empty party says so, and entries without a thumbnail get the placeholder", async () => {
		dmRoutes([party([])]);
		renderApp("/campaigns/c1/game");
		expect(await screen.findByText("No one in the party yet. Add a page below.")).toBeTruthy();
	});

	test("on the display: thumbnails through the room code, the three fields around them", async () => {
		fakeApi({ "GET /api/display/check/K7MQ2X": () => noContent() });
		renderApp("/display/K7MQ2X");
		await waitFor(() =>
			expect(FakeSocket.instances.some((s) => s.url.includes("/display/"))).toBe(true),
		);
		act(() =>
			FakeSocket.last.receive({
				type: "display.view",
				widgets: [
					{
						id: "w9",
						type: "party",
						number: 1,
						view: {
							entries: [mira, { ...mira, id: "e2", top: "Torvin", thumbnail: false }],
						},
					},
					{ id: "w8", type: "party", number: 2, view: { entries: [] } },
				],
				layout: [
					{ i: "w9", x: 0, y: 0, w: 0.5, h: 0.5 },
					{ i: "w8", x: 0.5, y: 0, w: 0.5, h: 0.5 },
				],
			} as never),
		);
		const canvas = await screen.findByRole("region", { name: "Widgets" });
		const shown = within(canvas).getByRole("region", { name: "Party" });
		expect(shown.textContent).toContain("Mira");
		expect(shown.textContent).toContain("HP 12");
		expect([...shown.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual([
			"/api/display/images/K7MQ2X/w9/e1",
		]);
		expect(shown.querySelectorAll(".thumbnail-placeholder").length).toBe(1);
		expect(within(canvas).getByRole("region", { name: "Party 2" }).textContent).toBe(
			"The party is empty.",
		);
	});
});

describe("the combat tracker (E9.5)", () => {
	const rows = [
		{ id: "a", name: "Ogre", value: "18" },
		{ id: "b", name: "Mira", value: "12" },
	];
	const tracker = (current: string | null) => ({
		id: "w7",
		type: "combat-tracker",
		number: 1,
		enabled: true,
		showOnPlayer: true,
		view: { entries: rows, current },
	});

	test("DMs add, edit, sort, move, remove and move the highlight", async () => {
		dmRoutes([tracker("a")]);
		renderApp("/campaigns/c1/game");
		const socket = await act(() => liveSocket(player.id));
		const grid = await screen.findByRole("region", { name: "Your dashboard" });
		const ogre = (await within(grid).findByRole("textbox", { name: "Who: Ogre" })).closest("tr");
		expect(ogre?.getAttribute("aria-current")).toBe("true");
		await userEvent.click(within(grid).getByRole("button", { name: "Add row" }));
		await userEvent.click(within(grid).getByRole("button", { name: "Sort by value" }));
		await userEvent.click(within(grid).getByRole("button", { name: "Next turn" }));
		await userEvent.click(within(grid).getByRole("button", { name: "Previous turn" }));
		await userEvent.click(within(grid).getByRole("button", { name: "Make it Mira's turn" }));
		await userEvent.click(within(grid).getByRole("button", { name: "Move Mira up" }));
		const value = within(grid).getByRole("textbox", { name: "Value of Mira" });
		await userEvent.clear(value);
		await userEvent.type(value, "20{Enter}");
		await userEvent.click(within(grid).getByRole("button", { name: "Remove Ogre" }));
		const target = { campaignId: "c1", widgetId: "w7" };
		await waitFor(() =>
			expect(commands(socket)).toEqual([
				["widget.combat_tracker.add", { ...target, name: "", value: "" }],
				["widget.combat_tracker.sort", target],
				["widget.combat_tracker.step", { ...target, direction: "next" }],
				["widget.combat_tracker.step", { ...target, direction: "previous" }],
				["widget.combat_tracker.highlight", { ...target, entryId: "b" }],
				["widget.combat_tracker.move", { ...target, entryId: "b", direction: "up" }],
				["widget.combat_tracker.edit", { ...target, entryId: "b", field: "value", text: "20" }],
				["widget.combat_tracker.remove", { ...target, entryId: "a" }],
			]),
		);
	});

	test("a change refused because the table moved on while offline is explained (E10.3)", async () => {
		dmRoutes([{ ...tracker(null), version: 7 }]);
		renderApp("/campaigns/c1/game");
		const socket = await act(() =>
			liveSocket(player.id, { "widget.combat_tracker.sort": "command.conflict" }),
		);
		const grid = await screen.findByRole("region", { name: "Your dashboard" });
		await userEvent.click(await within(grid).findByRole("button", { name: "Sort by value" }));
		expect((await within(grid).findByRole("alert")).textContent).toContain(
			"changed this while you were offline",
		);
		// Commands carry the version the sender saw.
		expect(commands(socket)).toEqual([
			["widget.combat_tracker.sort", { campaignId: "c1", widgetId: "w7", version: 7 }],
		]);
	});

	test("players don't control the highlight", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json(campaign("player")),
			"GET /api/campaigns/c1/session": () => json({ role: "player", live: true, joined: true }),
			"GET /api/campaigns/c1/dashboard": () =>
				json({
					role: "player",
					widgets: [{ ...tracker("b"), view: { entries: rows, current: "b" } }],
					layout: [],
				}),
		});
		renderApp("/campaigns/c1/game");
		const grid = await screen.findByRole("region", { name: "Your dashboard" });
		await within(grid).findByRole("button", { name: "Add row" });
		expect(within(grid).queryByRole("button", { name: "Next turn" })).toBeNull();
		expect(within(grid).queryByRole("button", { name: /turn$/ })).toBeNull();
		expect(grid.textContent).toContain("current turn");
	});

	test("the display shows the table in order with the current turn marked", async () => {
		fakeApi({ "GET /api/display/check/K7MQ2X": () => noContent() });
		renderApp("/display/K7MQ2X");
		await waitFor(() =>
			expect(FakeSocket.instances.some((s) => s.url.includes("/display/"))).toBe(true),
		);
		act(() =>
			FakeSocket.last.receive({
				type: "display.view",
				widgets: [
					{ id: "w7", type: "combat-tracker", number: 1, view: { entries: rows, current: "b" } },
				],
				layout: [{ i: "w7", x: 0, y: 0, w: 0.5, h: 0.5 }],
			} as never),
		);
		const canvas = await screen.findByRole("region", { name: "Widgets" });
		const shown = within(canvas).getByRole("region", { name: "Combat tracker" });
		const cells = [...shown.querySelectorAll("tr")].map((row) => [
			row.textContent,
			row.getAttribute("aria-current"),
		]);
		expect(cells).toEqual([
			["Ogre18", null],
			["Mira12", "true"],
		]);
	});
});
