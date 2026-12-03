import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "vitest";
import { completeLayout, inReadingOrder } from "../components/DashboardGrid.tsx";
import { fakeApi, json, noContent, player, signedInAs } from "../test/fake-api.ts";
import { renderApp } from "../test/render-app.tsx";
import { clamp } from "./DisplayEditor.tsx";

const campaign = { id: "c1", name: "Ashfall", role: "dm", live: false };
const notLive = { role: "dm", live: false, code: null, members: [], displays: [] };
const widget = (id: string, type: string, extra: object = {}) => ({
	id,
	type,
	number: 1,
	enabled: true,
	showOnPlayer: false,
	...extra,
});
const place = (i: string, y = 0, x = 0) => ({ i, x, y, w: 6, h: 4 });
const width = window.innerWidth;
afterEach(() => {
	window.innerWidth = width;
});

function dmApi(
	dashboard: object,
	extra: Record<string, Parameters<typeof fakeApi>[0][string]> = {},
) {
	return fakeApi({
		...signedInAs(player),
		"GET /api/campaigns/c1": () => json(campaign),
		"GET /api/campaigns/c1/session": () => json(notLive),
		"GET /api/campaigns/c1/dashboard": () => json({ role: "dm", ...dashboard }),
		...extra,
	});
}
const empty = { widgets: [], layouts: { dm: [], player: [], display: [] } };

describe("the DM's widgets (E8.2–E8.4)", () => {
	test("a DM adds widgets from the MVP list", async () => {
		const api = dmApi(empty, {
			"POST /api/campaigns/c1/widgets": () => json({ id: "w1" }, 201),
		});
		renderApp("/campaigns/c1/game");
		expect(await screen.findByText("No widgets yet. Add the ones your table needs.")).toBeTruthy();
		await userEvent.click(screen.getByRole("button", { name: "Add widget" }));
		const menu = await screen.findByRole("menu");
		expect(
			within(menu)
				.getAllByRole("menuitem")
				.map((item) => item.textContent),
		).toEqual(["Room code", "Wiki", "Party", "Combat tracker"]);
		await userEvent.click(within(menu).getByRole("menuitem", { name: "Combat tracker" }));
		await waitFor(() =>
			expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({
				type: "combat-tracker",
			}),
		);
	});

	test("each panel turns its widget on and off, picks the player dashboard, and removes it", async () => {
		const api = dmApi(
			{
				widgets: [
					widget("w1", "party"),
					widget("w2", "party", { number: 2 }),
					widget("w3", "room-code"),
				],
				layouts: { dm: [place("w1"), place("w2", 4)], player: [], display: [] },
			},
			{
				"PATCH /api/campaigns/c1/widgets/w2": () => noContent(),
				"DELETE /api/campaigns/c1/widgets/w2": () => noContent(),
			},
		);
		renderApp("/campaigns/c1/game");
		const grid = await screen.findByRole("region", { name: "Your dashboard" });
		expect(
			within(grid)
				.getAllByRole("heading")
				.map((h) => h.textContent),
		).toEqual(["Party", "Party 2", "Room code"]);
		const second = within(grid).getByRole("heading", { name: "Party 2" })
			.parentElement as HTMLElement;
		await userEvent.click(within(second).getByRole("checkbox", { name: "On" }));
		await userEvent.click(
			within(second).getByRole("checkbox", { name: "Show on player dashboard" }),
		);
		// The room code has nothing for players.
		const roomCode = within(grid).getByRole("heading", { name: "Room code" })
			.parentElement as HTMLElement;
		expect(
			(
				within(roomCode).getByRole("checkbox", {
					name: "Show on player dashboard",
				}) as HTMLInputElement
			).disabled,
		).toBe(true);

		await userEvent.click(within(second).getByRole("button", { name: "Remove Party 2" }));
		const dialog = await screen.findByRole("alertdialog");
		expect(dialog.textContent).toContain("everything saved in it are deleted");
		await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
		await waitFor(() =>
			expect(api.calls.filter((c) => c.method !== "GET").map((c) => [c.method, c.body])).toEqual([
				["PATCH", { enabled: false }],
				["PATCH", { showOnPlayer: true }],
				["DELETE", undefined],
			]),
		);
	});

	test("the player dashboard tab shows only widgets put on it, noting those turned off", async () => {
		dmApi({
			widgets: [
				widget("w1", "party", { showOnPlayer: true }),
				widget("w2", "wiki"),
				widget("w3", "combat-tracker", { showOnPlayer: true, enabled: false }),
			],
			layouts: { dm: [], player: [], display: [] },
		});
		renderApp("/campaigns/c1/game");
		await userEvent.click(await screen.findByRole("tab", { name: "Player dashboard" }));
		const grid = await screen.findByRole("region", { name: "Player dashboard" });
		expect(
			within(grid)
				.getAllByRole("heading")
				.map((h) => h.textContent),
		).toEqual(["Party", "Combat trackeroff"]);
		expect(grid.textContent).toContain("players don't see it until you turn it on");
	});

	test("an arranged grid is saved shortly after it changes (E8.5)", async () => {
		const api = dmApi(
			{
				widgets: [widget("w1", "party")],
				layouts: { dm: [place("w1", 10)], player: [], display: [] },
			},
			{ "PUT /api/campaigns/c1/dashboard/layouts/dm": () => noContent() },
		);
		renderApp("/campaigns/c1/game");
		await screen.findByRole("region", { name: "Your dashboard" });
		// The grid packs the panel to the top, which is a change worth saving.
		await waitFor(() =>
			expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ layout: [place("w1")] }),
		);
	});
});

describe("the display view editor (E8.6)", () => {
	const spot = (i: string, x: number, y = 0) => ({ i, x, y, w: 0.3, h: 0.3 });

	test("the DM layers and nudges widgets; every change is saved as fractions", async () => {
		const state = {
			widgets: [widget("w1", "party"), widget("w2", "wiki", { enabled: false })],
			layouts: { dm: [], player: [], display: [spot("w1", 0), spot("w2", 0.3)] as object[] },
		};
		const api = dmApi(state, {
			"GET /api/campaigns/c1/dashboard": () => json({ role: "dm", ...state }),
			"PUT /api/campaigns/c1/display/layout": (call) => {
				state.layouts.display = (call.body as { layout: object[] }).layout;
				return noContent();
			},
		});
		renderApp("/campaigns/c1/game");
		await userEvent.click(await screen.findByRole("tab", { name: "Display view" }));
		const preview = await screen.findByRole("region", { name: "Display view preview" });
		const party = within(preview).getByRole("button", { name: "Party" });
		expect(within(preview).getByRole("button", { name: /^Wiki\s*off$/ })).toBeTruthy();
		expect(party.style.left).toBe("0%");
		expect((screen.getByRole("button", { name: "Send back" }) as HTMLButtonElement).disabled).toBe(
			true,
		);

		await userEvent.click(party);
		expect(party.getAttribute("aria-pressed")).toBe("true");
		await userEvent.click(screen.getByRole("button", { name: "Bring forward" }));
		await waitFor(() =>
			expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({
				layout: [spot("w2", 0.3), spot("w1", 0)],
			}),
		);
		// Arrow keys move it; it never leaves the canvas.
		party.focus();
		await userEvent.keyboard("{ArrowRight}{Shift>}{ArrowDown}{/Shift}{ArrowLeft}{ArrowLeft}");
		await waitFor(() =>
			expect(api.calls.filter((c) => c.method === "PUT").at(-1)?.body).toEqual({
				layout: [spot("w2", 0.3), { ...spot("w1", 0), y: 0.05 }],
			}),
		);
	});

	test("widgets added before there were places get one in free space", async () => {
		dmApi({
			widgets: [widget("w1", "party"), widget("w2", "wiki")],
			layouts: { dm: [], player: [], display: [spot("w1", 0)] },
		});
		renderApp("/campaigns/c1/game");
		await userEvent.click(await screen.findByRole("tab", { name: "Display view" }));
		const preview = await screen.findByRole("region", { name: "Display view preview" });
		expect(within(preview).getByRole("button", { name: "Wiki" }).style.left).toBe("30%");
	});
});

describe("the player dashboard (E8.1, E8.4, E11.5)", () => {
	const playerApi = (widgets: object[], layout: object[]) =>
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json({ ...campaign, role: "player" }),
			"GET /api/campaigns/c1/session": () => json({ role: "player", live: true, joined: true }),
			"GET /api/campaigns/c1/dashboard": () => json({ role: "player", widgets, layout }),
		});

	test("shows what the DM gave players; on phones, stacked in layout order", async () => {
		window.innerWidth = 400;
		playerApi(
			[
				{ id: "w1", type: "party", number: 1 },
				{ id: "w2", type: "wiki", number: 2 },
			],
			[place("w1", 4), place("w2", 0)],
		);
		renderApp("/campaigns/c1/game");
		const grid = await screen.findByRole("region", { name: "Your dashboard" });
		expect(
			within(grid)
				.getAllByRole("heading")
				.map((h) => h.textContent),
		).toEqual(["Wiki 2", "Party"]);
		expect(screen.queryByRole("checkbox")).toBeNull();
	});

	test("says when the DM has given players nothing", async () => {
		playerApi([], []);
		renderApp("/campaigns/c1/game");
		expect(await screen.findByText("Nothing here yet. Your DM chooses what appears.")).toBeTruthy();
	});
});

describe("display helpers", () => {
	test("places stay inside the canvas and above the minimum size", () => {
		expect(clamp({ x: -0.2, y: 0.9, w: 0.01, h: 0.5 })).toEqual({ x: 0, y: 0.5, w: 0.05, h: 0.5 });
		expect(clamp({ x: 0.123456, y: 0, w: 2, h: 1 })).toEqual({ x: 0, y: 0, w: 1, h: 1 });
	});
});

describe("grid helpers", () => {
	test("new panels go below the placed ones; reading order is rows, then columns", () => {
		expect(completeLayout(["a", "b", "c"], [place("a", 0), place("gone", 50)])).toEqual([
			place("a", 0),
			{ i: "b", x: 0, y: 4, w: 6, h: 6 },
			{ i: "c", x: 0, y: 10, w: 6, h: 6 },
		]);
		expect(
			inReadingOrder([place("b", 4), place("c", 0, 6), place("a", 0)]).map((p) => p.i),
		).toEqual(["a", "c", "b"]);
	});
});
