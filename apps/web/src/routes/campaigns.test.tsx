import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { apiError, fakeApi, json, player, signedInAs } from "../test/fake-api.ts";
import { renderApp } from "../test/render-app.tsx";

afterEach(() => vi.unstubAllGlobals());

const campaign = (id: string, name: string, role: "dm" | "player", live = false) => ({
	id,
	name,
	role,
	live,
});

describe("home page campaigns", () => {
	test("lists my campaigns with my role; only DMs get a settings link", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns": () =>
				json({
					campaigns: [
						campaign("c1", "Sunken Crown", "dm"),
						campaign("c2", "Ashfall", "player", true),
					],
				}),
		});
		renderApp("/");
		const items = (await screen.findAllByRole("listitem")).map((li) => li.textContent ?? "");
		expect(items[0]).toContain("Sunken Crown (DM)");
		expect(items[1]).toContain("Ashfall (Player)");
		expect(items[1]).toContain("Live session");
		expect(
			screen.getByRole("link", { name: "Settings for Sunken Crown" }).getAttribute("href"),
		).toBe("/campaigns/c1/settings");
		expect(screen.queryByRole("link", { name: "Settings for Ashfall" })).toBeNull();
	});

	test("says when I'm in no campaign", async () => {
		fakeApi(signedInAs(player));
		renderApp("/");
		expect(await screen.findByText(/not in any campaign yet/)).toBeTruthy();
	});

	test("creates a campaign and shows it", async () => {
		const list = vi
			.fn()
			.mockResolvedValueOnce(json({ campaigns: [] }))
			.mockResolvedValue(json({ campaigns: [campaign("c1", "Sunken Crown", "dm")] }));
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns": list,
			"POST /api/campaigns": () => json(campaign("c1", "Sunken Crown", "dm"), 201),
		});
		const { logger } = renderApp("/");
		await userEvent.type(await screen.findByLabelText("Campaign name"), "Sunken Crown");
		await userEvent.click(screen.getByRole("button", { name: "Create campaign" }));
		expect(await screen.findByRole("link", { name: "Sunken Crown" })).toBeTruthy();
		expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({ name: "Sunken Crown" });
		expect((screen.getByLabelText("Campaign name") as HTMLInputElement).value).toBe("");
		expect(logger.entries.some((e) => e.event === "campaign.create_submitted")).toBe(true);
	});

	test("asks for a name and shows server errors", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"POST /api/campaigns": () => apiError("common.internal", 500),
		});
		renderApp("/");
		await userEvent.click(await screen.findByRole("button", { name: "Create campaign" }));
		expect(await screen.findByText("This field is required.")).toBeTruthy();
		expect(api.calls.some((c) => c.method === "POST")).toBe(false);
		await userEvent.type(screen.getByLabelText("Campaign name"), "x");
		await userEvent.click(screen.getByRole("button", { name: "Create campaign" }));
		expect((await screen.findByRole("alert")).textContent).toContain("ran into a problem");
	});

	test("a failed list can be retried", async () => {
		const list = vi
			.fn()
			.mockResolvedValueOnce(apiError("common.internal", 500))
			.mockResolvedValue(json({ campaigns: [campaign("c1", "Sunken Crown", "dm")] }));
		fakeApi({ ...signedInAs(player), "GET /api/campaigns": list });
		renderApp("/");
		await userEvent.click(
			(await screen.findAllByRole("button", { name: "Try again" }))[0] as HTMLElement,
		);
		expect(await screen.findByRole("link", { name: "Sunken Crown" })).toBeTruthy();
	});
});

describe("campaign settings", () => {
	test("a DM renames the campaign and chooses where new pages start", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/settings": () => json({ name: "Old", newPageVisibility: "revealed" }),
			"PATCH /api/campaigns/c1/settings": () => json({ name: "New", newPageVisibility: "hidden" }),
		});
		renderApp("/campaigns/c1/settings");
		const name = await screen.findByLabelText("Campaign name");
		expect(screen.getByRole("heading", { name: "Settings: Old" })).toBeTruthy();
		expect(
			(screen.getByRole("radio", { name: "Revealed to all members" }) as HTMLInputElement).checked,
		).toBe(true);

		await userEvent.clear(name);
		await userEvent.type(name, "New");
		await userEvent.click(screen.getByRole("radio", { name: "Hidden" }));
		await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
		expect((await screen.findByRole("status")).textContent).toBe("Settings saved.");
		expect(api.calls.find((c) => c.method === "PATCH")?.body).toEqual({
			name: "New",
			newPageVisibility: "hidden",
		});
	});

	test("is the 404 page for players and strangers", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/settings": () => apiError("common.not_found", 404),
		});
		renderApp("/campaigns/c1/settings");
		expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
	});

	test("other failures can be retried, and save errors are shown", async () => {
		const get = vi
			.fn()
			.mockResolvedValueOnce(apiError("common.internal", 500))
			.mockResolvedValue(json({ name: "Old", newPageVisibility: "revealed" }));
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/settings": get,
			"PATCH /api/campaigns/c1/settings": () => apiError("common.validation_failed", 400),
		});
		renderApp("/campaigns/c1/settings");
		await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
		await userEvent.click(await screen.findByRole("button", { name: "Save settings" }));
		await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("not valid"));
	});
});

describe("campaign page", () => {
	const members = [
		{ userId: player.id, username: "mira", role: "dm" },
		{ userId: "u2", username: "rook", role: "player" },
		{ userId: "u3", username: "sable", role: "dm" },
	];

	test("a player sees the members and their roles, without DM controls", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json(campaign("c1", "Sunken Crown", "player")),
			"GET /api/campaigns/c1/members": () => json({ members }),
		});
		renderApp("/campaigns/c1");
		expect(await screen.findByRole("heading", { name: "Sunken Crown" })).toBeTruthy();
		expect(screen.getByText("You are: Player")).toBeTruthy();
		const items = (await screen.findAllByRole("listitem")).map((li) => li.textContent);
		expect(items).toEqual(["mira (DM)", "rook (Player)", "sable (DM)"]);
		expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
		expect(screen.queryByText("Add a member")).toBeNull();
		expect(screen.queryByRole("link", { name: "Campaign settings" })).toBeNull();
	});

	test("is the 404 page for non-members", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => apiError("common.not_found", 404),
		});
		renderApp("/campaigns/c1");
		expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
	});

	test("other failures can be retried", async () => {
		const get = vi
			.fn()
			.mockResolvedValueOnce(apiError("common.internal", 500))
			.mockResolvedValue(json(campaign("c1", "Sunken Crown", "player")));
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": get,
			"GET /api/campaigns/c1/members": () => json({ members }),
		});
		renderApp("/campaigns/c1");
		await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
		expect(await screen.findByRole("heading", { name: "Sunken Crown" })).toBeTruthy();
	});

	function dmApi(extra = {}) {
		return fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json(campaign("c1", "Sunken Crown", "dm")),
			"GET /api/campaigns/c1/members": () => json({ members }),
			...extra,
		});
	}

	test("a DM promotes at once, but confirms before demoting or removing; never themselves", async () => {
		const api = dmApi({
			"PATCH /api/campaigns/c1/members/u2": () => new Response(null, { status: 204 }),
			"PATCH /api/campaigns/c1/members/u3": () => new Response(null, { status: 204 }),
			"DELETE /api/campaigns/c1/members/u2": () => new Response(null, { status: 204 }),
		});
		renderApp("/campaigns/c1");
		expect(await screen.findByRole("link", { name: "Campaign settings" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Remove mira" })).toBeNull();

		await userEvent.click(await screen.findByRole("button", { name: "Make rook a DM" }));
		await waitFor(() =>
			expect(
				api.calls.find((c) => c.path.endsWith("/members/u2") && c.method === "PATCH")?.body,
			).toEqual({ role: "dm" }),
		);

		await userEvent.click(screen.getByRole("button", { name: "Make sable a player" }));
		const demote = await screen.findByRole("alertdialog");
		expect(demote.textContent).toContain("sable will lose DM access");
		await userEvent.click(within(demote).getByRole("button", { name: "Make player" }));
		await waitFor(() =>
			expect(api.calls.find((c) => c.path.endsWith("/members/u3"))?.body).toEqual({
				role: "player",
			}),
		);

		await userEvent.click(screen.getByRole("button", { name: "Remove rook" }));
		await userEvent.click(
			within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }),
		);
		expect(api.calls.some((c) => c.method === "DELETE")).toBe(false);
		await userEvent.click(screen.getByRole("button", { name: "Remove rook" }));
		await userEvent.click(
			within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }),
		);
		await waitFor(() => expect(api.calls.some((c) => c.method === "DELETE")).toBe(true));
	});

	test("a DM finds an account and adds it", async () => {
		const api = dmApi({
			"GET /api/campaigns/c1/account-search?q=ta": () =>
				json({ accounts: [{ userId: "u9", username: "tamsin" }] }),
			"GET /api/campaigns/c1/account-search?q=tx": () => json({ accounts: [] }),
			"POST /api/campaigns/c1/members": () =>
				json({ userId: "u9", username: "tamsin", role: "player" }, 201),
		});
		renderApp("/campaigns/c1");
		const find = await screen.findByLabelText("Find an account by username");
		await userEvent.type(find, "tx");
		expect(await screen.findByText("No matching accounts.")).toBeTruthy();
		await userEvent.clear(find);
		await userEvent.type(find, "ta");
		await userEvent.click(await screen.findByRole("button", { name: "Add tamsin" }));
		await waitFor(() =>
			expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({ userId: "u9" }),
		);
		await waitFor(() => expect((find as HTMLInputElement).value).toBe(""));
	});

	test("errors from changes are shown", async () => {
		dmApi({
			"PATCH /api/campaigns/c1/members/u2": () => apiError("campaign.last_dm", 409),
			"DELETE /api/campaigns/c1/members/u2": () => apiError("common.internal", 500),
			"GET /api/campaigns/c1/account-search?q=r": () =>
				json({ accounts: [{ userId: "u2", username: "rook" }] }),
			"POST /api/campaigns/c1/members": () => apiError("campaign.already_member", 409),
		});
		renderApp("/campaigns/c1");
		await userEvent.click(await screen.findByRole("button", { name: "Make rook a DM" }));
		expect(await screen.findByText("A campaign needs at least one DM.")).toBeTruthy();
		await userEvent.click(screen.getByRole("button", { name: "Remove rook" }));
		await userEvent.click(
			within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }),
		);
		await userEvent.type(screen.getByLabelText("Find an account by username"), "r");
		await userEvent.click(await screen.findByRole("button", { name: "Add rook" }));
		expect(await screen.findByText("That account is already a member.")).toBeTruthy();
	});
});
