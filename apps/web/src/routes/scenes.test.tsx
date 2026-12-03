import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test } from "vitest";
import { apiError, fakeApi, json, noContent, player, signedInAs } from "../test/fake-api.ts";
import { renderApp } from "../test/render-app.tsx";

const campaign = { id: "c1", name: "Ashfall", role: "dm", live: false };
const routes = (scenes: object[], extra: Parameters<typeof fakeApi>[0] = {}) =>
	fakeApi({
		...signedInAs(player),
		"GET /api/campaigns/c1": () => json(campaign),
		"GET /api/campaigns/c1/session": () =>
			json({ role: "dm", live: false, code: null, members: [], displays: [] }),
		"GET /api/campaigns/c1/dashboard": () =>
			json({ role: "dm", widgets: [], layouts: { dm: [], player: [], display: [] } }),
		"GET /api/campaigns/c1/scenes": () => json({ scenes }),
		...extra,
	});
const tavern = { id: "s1", name: "Tavern", widgets: 2, updatedAt: Date.UTC(2026, 11, 1) };
const mutations = (api: ReturnType<typeof fakeApi>) =>
	api.calls.filter((c) => c.method !== "GET").map((c) => [`${c.method} ${c.path}`, c.body]);

describe("scenes (E8.7)", () => {
	test("a DM saves the current setup as a scene", async () => {
		const api = routes([], {
			"POST /api/campaigns/c1/scenes": () => json({ id: "s1" }, 201),
		});
		renderApp("/campaigns/c1/game");
		expect(await screen.findByText(/No scenes yet/)).toBeTruthy();
		await userEvent.type(screen.getByLabelText("Scene name"), "Tavern");
		await userEvent.click(screen.getByRole("button", { name: "Save current setup as a scene" }));
		await waitFor(() =>
			expect(mutations(api)).toEqual([["POST /api/campaigns/c1/scenes", { name: "Tavern" }]]),
		);
	});

	test("activating and updating ask first; renaming and deleting work from the list", async () => {
		const api = routes([tavern], {
			"POST /api/campaigns/c1/scenes/s1/activate": () => noContent(),
			"PUT /api/campaigns/c1/scenes/s1/setup": () => noContent(),
			"PATCH /api/campaigns/c1/scenes/s1": () => noContent(),
			"DELETE /api/campaigns/c1/scenes/s1": () => noContent(),
		});
		renderApp("/campaigns/c1/game");
		const list = await screen.findByRole("list", { name: "Scenes" });
		expect(list.textContent).toContain("2 widgets");

		await userEvent.click(within(list).getByRole("button", { name: "Activate Tavern" }));
		const dialog = await screen.findByRole("alertdialog");
		expect(dialog.textContent).toContain("What the widgets hold now is replaced");
		await userEvent.click(within(dialog).getByRole("button", { name: "Activate" }));

		await userEvent.click(within(list).getByRole("button", { name: "Update Tavern" }));
		await userEvent.click(
			within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Replace" }),
		);

		await userEvent.click(within(list).getByRole("button", { name: "Rename Tavern" }));
		const name = within(list).getByLabelText("New name for Tavern");
		await userEvent.clear(name);
		await userEvent.type(name, "Inn");
		await userEvent.click(within(list).getByRole("button", { name: "Save name" }));
		await waitFor(() =>
			expect(within(list).queryByRole("button", { name: "Save name" })).toBeNull(),
		);

		await userEvent.click(within(list).getByRole("button", { name: "Delete Tavern" }));
		await userEvent.click(
			within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }),
		);
		await waitFor(() =>
			expect(mutations(api)).toEqual([
				["POST /api/campaigns/c1/scenes/s1/activate", undefined],
				["PUT /api/campaigns/c1/scenes/s1/setup", undefined],
				["PATCH /api/campaigns/c1/scenes/s1", { name: "Inn" }],
				["DELETE /api/campaigns/c1/scenes/s1", undefined],
			]),
		);
	});

	test("errors are shown with the scene", async () => {
		routes([tavern], {
			"POST /api/campaigns/c1/scenes": () => apiError("scene.too_many", 409),
		});
		renderApp("/campaigns/c1/game");
		await userEvent.type(await screen.findByLabelText("Scene name"), "One more");
		await userEvent.click(screen.getByRole("button", { name: "Save current setup as a scene" }));
		expect((await screen.findByRole("alert")).textContent).toContain("as many scenes");
	});
});
