import type { PageView } from "@arathos/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { admin, apiError, fakeApi, json, noContent, player, signedInAs } from "../test/fake-api.ts";
import { renderApp } from "../test/render-app.tsx";

afterEach(() => vi.unstubAllGlobals());

const summary = { id: "c1", name: "Ashfall", role: "player", live: false };
const rights = { manage: false, moveHome: false, addToCampaign: false };
type Loose = Record<string, unknown>;
const sectionDefaults = (o: Loose) => ({
	version: 1,
	links: {},
	lockedBy: null,
	hidden: null,
	title: "",
	markdown: "",
	kind: "section",
	...o,
	rights: {
		manage: false,
		moveHome: false,
		edit: false,
		reorder: false,
		forceUnlock: false,
		...(o["rights"] as Loose),
	},
});
const page = (overrides: Loose = {}): PageView =>
	({
		id: "p1",
		title: "The Old Mill",
		campaigns: [{ id: "c1", name: "Ashfall" }],
		hidden: null,
		rights,
		backlinks: [],
		...overrides,
		sections: (
			(overrides["sections"] as Loose[] | undefined) ?? [
				{ id: "s0", kind: "header", markdown: "A ruined mill." },
			]
		).map(sectionDefaults),
	}) as unknown as PageView;

describe("campaign pages list (E5.1)", () => {
	test("lists readable pages with hidden marks, and creating one opens it", async () => {
		const list = vi
			.fn()
			.mockResolvedValueOnce(json({ pages: [{ id: "p0", title: "Map", hidden: true }] }))
			.mockResolvedValue(json({ pages: [] }));
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json(summary),
			"GET /api/campaigns/c1/members": () => json({ members: [] }),
			"GET /api/campaigns/c1/pages": list,
			"POST /api/campaigns/c1/pages": () =>
				json({ id: "p1", title: "The Old Mill", hidden: false }, 201),
			"GET /api/campaigns/c1/pages/p1": () => json(page()),
		});
		const { router, logger } = renderApp("/campaigns/c1");
		const pages = await screen.findByRole("list", { name: "Pages" });
		expect(within(pages).getByRole("link", { name: "Map" }).getAttribute("href")).toBe(
			"/campaigns/c1/pages/p0",
		);
		expect(within(pages).getByText("Hidden")).toBeTruthy();

		await userEvent.type(screen.getByLabelText("Page title"), "The Old Mill");
		await userEvent.click(screen.getByRole("button", { name: "Create page" }));
		expect(await screen.findByRole("heading", { name: "The Old Mill", level: 1 })).toBeTruthy();
		expect(router.state.location.pathname).toBe("/campaigns/c1/pages/p1");
		expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({ title: "The Old Mill" });
		expect(logger.entries.some((e) => e.event === "wiki.page_create_submitted")).toBe(true);
	});

	test("a taken title is explained", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json(summary),
			"GET /api/campaigns/c1/members": () => json({ members: [] }),
			"GET /api/campaigns/c1/pages": () => json({ pages: [] }),
			"POST /api/campaigns/c1/pages": () => apiError("page.title_taken", 409),
		});
		renderApp("/campaigns/c1");
		expect(await screen.findByText("No pages yet.")).toBeTruthy();
		await userEvent.type(screen.getByLabelText("Page title"), "Tavern");
		await userEvent.click(screen.getByRole("button", { name: "Create page" }));
		expect((await screen.findByRole("alert")).textContent).toContain("already has that title");
	});
});

describe("a page", () => {
	test("shows the title, campaigns, header and readable sections; no controls for readers", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page({
						campaigns: [
							{ id: "c1", name: "Ashfall" },
							{ id: "c2", name: "Brightwater" },
						],
						sections: [
							{ id: "s0", kind: "header", markdown: "A ruined mill." },
							{
								id: "s1",
								kind: "section",
								title: "Gate",
								markdown: "Wooden.",
								hidden: null,
								rights: { manage: false, moveHome: false },
							},
							{
								id: "s2",
								kind: "section",
								title: "",
								markdown: "A note.",
								hidden: { homeCampaign: { id: "c1", name: "Ashfall" }, mine: false },
								rights: { manage: false, moveHome: false },
							},
						],
					}),
				),
		});
		renderApp("/campaigns/c1/pages/p1");
		expect(await screen.findByRole("heading", { name: "The Old Mill" })).toBeTruthy();
		expect(screen.getByText("Campaigns: Ashfall, Brightwater")).toBeTruthy();
		expect(screen.getByText("A ruined mill.")).toBeTruthy();
		expect(within(screen.getByRole("region", { name: "Gate" })).getByText("Wooden.")).toBeTruthy();
		const untitled = screen.getByRole("region", { name: "Untitled section" });
		expect(untitled.textContent).toContain("Shared with you · Home campaign: Ashfall");
		expect(screen.queryByRole("button", { name: /Hide|Reveal|Add to/ })).toBeNull();
	});

	test("is the 404 page when it can't be read", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () => apiError("common.not_found", 404),
		});
		renderApp("/campaigns/c1/pages/p1");
		expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
	});

	test("other failures can be retried", async () => {
		const get = vi
			.fn()
			.mockResolvedValueOnce(apiError("common.internal", 500))
			.mockResolvedValue(json(page()));
		fakeApi({ ...signedInAs(player), "GET /api/campaigns/c1/pages/p1": get });
		renderApp("/campaigns/c1/pages/p1");
		await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
		expect(await screen.findByRole("heading", { name: "The Old Mill" })).toBeTruthy();
	});

	test("the owner hides and reveals; DMs see who owns hidden content", async () => {
		let hidden = false;
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page({
						rights: { ...rights, manage: true },
						hidden: hidden
							? {
									homeCampaign: { id: "c1", name: "Ashfall" },
									owner: { userId: "u-x", username: "rook" },
									mine: false,
								}
							: null,
						shares: [],
					}),
				),
			"PUT /api/campaigns/c1/pages/p1/visibility": (call) => {
				hidden = (call.body as { visibility: string }).visibility === "hidden";
				return noContent();
			},
		});
		const { logger } = renderApp("/campaigns/c1/pages/p1");
		await userEvent.click(await screen.findByRole("button", { name: "Hide The Old Mill" }));
		expect(await screen.findByText("Owner: rook · Home campaign: Ashfall")).toBeTruthy();
		await userEvent.click(screen.getByRole("button", { name: "Reveal The Old Mill" }));
		await waitFor(() => expect(screen.queryByText("Hidden")).toBeNull());
		expect(api.calls.filter((c) => c.method === "PUT").map((c) => c.body)).toEqual([
			{ visibility: "hidden" },
			{ visibility: "revealed" },
		]);
		expect(logger.entries.map((e) => e.event)).toEqual(
			expect.arrayContaining(["wiki.hide_pressed", "wiki.reveal_pressed"]),
		);
	});

	test("hidden content is shared and unshared with chosen members", async () => {
		let shares = [{ userId: "u2", username: "sable" }];
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page({
						rights: { ...rights, manage: true },
						hidden: { homeCampaign: { id: "c1", name: "Ashfall" }, mine: true },
						shares,
					}),
				),
			"GET /api/campaigns/c1/pages/p1/share-candidates": () =>
				json({
					people: [
						{ userId: "u2", username: "sable" },
						{ userId: "u3", username: "wren" },
					],
				}),
			"POST /api/campaigns/c1/pages/p1/shares": () => {
				shares = [...shares, { userId: "u3", username: "wren" }];
				return noContent();
			},
			"DELETE /api/campaigns/c1/pages/p1/shares/u2": () => {
				shares = shares.filter((s) => s.userId !== "u2");
				return noContent();
			},
		});
		renderApp("/campaigns/c1/pages/p1");
		expect(await screen.findByText("Visible to you and your DMs in Ashfall.")).toBeTruthy();
		await userEvent.click(screen.getByRole("button", { name: "Share with someone" }));
		const candidates = await screen.findByRole("list", { name: "People you can share with" });
		expect(within(candidates).queryByRole("button", { name: "Share with sable" })).toBeNull();
		await userEvent.click(within(candidates).getByRole("button", { name: "Share with wren" }));
		expect(await screen.findByRole("button", { name: "Stop sharing with wren" })).toBeTruthy();
		await userEvent.click(screen.getByRole("button", { name: "Stop sharing with sable" }));
		await waitFor(() =>
			expect(screen.queryByRole("button", { name: "Stop sharing with sable" })).toBeNull(),
		);
		expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({ userId: "u3" });
	});

	test("the author moves hidden content's home to another campaign they belong to", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns": () =>
				json({
					campaigns: [
						{ ...summary },
						{ id: "c2", name: "Brightwater", role: "player", live: false },
					],
				}),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page({
						campaigns: [
							{ id: "c1", name: "Ashfall" },
							{ id: "c2", name: "Brightwater" },
							{ id: "c3", name: "Cinderhold" },
						],
						rights: { manage: true, moveHome: true, addToCampaign: false },
						hidden: { homeCampaign: { id: "c1", name: "Ashfall" }, mine: true },
						shares: [],
					}),
				),
			"PUT /api/campaigns/c1/pages/p1/home": () => noContent(),
		});
		renderApp("/campaigns/c1/pages/p1");
		await userEvent.click(
			await screen.findByRole("button", { name: "Move The Old Mill to Brightwater" }),
		);
		expect(screen.queryByRole("button", { name: /to Cinderhold/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /to Ashfall/ })).toBeNull();
		await waitFor(() =>
			expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ campaignId: "c2" }),
		);
	});

	test("hidden sections have their own controls; errors show", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page({
						sections: [
							{
								id: "s1",
								kind: "section",
								title: "Trap",
								markdown: "Pit.",
								hidden: { homeCampaign: { id: "c1", name: "Ashfall" }, mine: true },
								rights: { manage: true, moveHome: false },
								shares: [],
							},
						],
					}),
				),
			"PUT /api/campaigns/c1/sections/s1/visibility": () => apiError("common.forbidden", 403),
		});
		renderApp("/campaigns/c1/pages/p1");
		const section = await screen.findByRole("region", { name: "Trap" });
		expect(within(section).getByText("Not shared with anyone.")).toBeTruthy();
		await userEvent.click(within(section).getByRole("button", { name: "Reveal Trap" }));
		expect((await screen.findByRole("alert")).textContent).toContain("access");
	});

	test("adds the page to another campaign after a confirmation naming it (E5.12)", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(page({ rights: { ...rights, addToCampaign: true } })),
			"GET /api/campaigns/c1/pages/p1/campaign-choices": () =>
				json({ campaigns: [{ id: "c2", name: "Brightwater" }] }),
			"POST /api/campaigns/c1/pages/p1/campaigns": () => noContent(),
		});
		renderApp("/campaigns/c1/pages/p1");
		await userEvent.click(await screen.findByRole("button", { name: "Add to another campaign" }));
		await userEvent.click(await screen.findByRole("button", { name: "Add to Brightwater" }));
		const dialog = await screen.findByRole("alertdialog");
		expect(dialog.textContent).toContain("Members of Brightwater will see its revealed content.");
		await userEvent.click(within(dialog).getByRole("button", { name: "Add page" }));
		await waitFor(() =>
			expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({ campaignId: "c2" }),
		);
	});

	test("says when there is no other campaign", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(page({ rights: { ...rights, addToCampaign: true } })),
			"GET /api/campaigns/c1/pages/p1/campaign-choices": () => json({ campaigns: [] }),
		});
		renderApp("/campaigns/c1/pages/p1");
		await userEvent.click(await screen.findByRole("button", { name: "Add to another campaign" }));
		expect(await screen.findByText("There are no other campaigns.")).toBeTruthy();
	});
});

describe("admin pages (E1.8)", () => {
	test("lists titles with campaigns and removes one after confirming; never the last", async () => {
		let campaigns = [
			{ id: "c1", name: "Ashfall" },
			{ id: "c2", name: "Brightwater" },
		];
		const api = fakeApi({
			...signedInAs(admin),
			"GET /api/admin/pages": () => json({ pages: [{ id: "p1", title: "Atlas", campaigns }] }),
			"DELETE /api/admin/pages/p1/campaigns/c1": () => {
				campaigns = campaigns.filter((c) => c.id !== "c1");
				return noContent();
			},
		});
		renderApp("/admin/pages");
		await userEvent.click(await screen.findByRole("button", { name: "Remove Ashfall from Atlas" }));
		const dialog = await screen.findByRole("alertdialog");
		await userEvent.click(within(dialog).getByRole("button", { name: "Remove campaign" }));
		await waitFor(() =>
			expect(screen.queryByRole("button", { name: /Remove .* from Atlas/ })).toBeNull(),
		);
		expect(api.calls.some((c) => c.method === "DELETE")).toBe(true);
		expect(screen.getByRole("list", { name: "Campaigns of Atlas" }).textContent).toContain(
			"Brightwater",
		);
	});

	test("says when there are no pages", async () => {
		fakeApi({ ...signedInAs(admin), "GET /api/admin/pages": () => json({ pages: [] }) });
		renderApp("/admin/pages");
		expect(await screen.findByText("No pages yet.")).toBeTruthy();
	});
});
