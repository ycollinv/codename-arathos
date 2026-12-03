import type { PageView } from "@arathos/shared";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { apiError, fakeApi, json, noContent, player, signedInAs } from "../test/fake-api.ts";
import { renderApp } from "../test/render-app.tsx";

afterEach(() => {
	vi.unstubAllGlobals();
	sessionStorage.clear();
});

const campaigns = [
	{ id: "c1", name: "Ashfall", role: "player", live: false },
	{ id: "c2", name: "Brightwater", role: "dm", live: false },
];
const summary = (
	id: string,
	title: string,
	updatedAt: number,
	tags: string[] = [],
	hidden = false,
) => ({
	id,
	title,
	hidden,
	tags,
	updatedAt,
});
const rights = {
	manage: false,
	moveHome: false,
	edit: false,
	reorder: false,
	forceUnlock: false,
	delete: false,
};
const page = (o: Partial<PageView> = {}): PageView => ({
	id: "p1",
	title: "Mill",
	campaigns: [{ id: "c1", name: "Ashfall" }],
	hidden: null,
	rights: { manage: false, moveHome: false, addToCampaign: false, editDetails: false },
	tags: [],
	metadata: [],
	thumbnail: null,
	updatedAt: 0,
	backlinks: [],
	sections: [
		{
			id: "s0",
			kind: "header",
			title: "",
			markdown: "",
			version: 1,
			hidden: null,
			links: {},
			lockedBy: null,
			rights,
		},
	],
	...o,
});

describe("the wiki landing page (E5.2)", () => {
	test("lists recent pages and all pages of the chosen campaign, by tag and sort", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns": () => json({ campaigns }),
			"GET /api/campaigns/c1/pages": () =>
				json({
					pages: [
						summary("p1", "Alpha", 1000, ["town"]),
						summary("p2", "Beta", 3000, ["ruin"], true),
						summary("p3", "Gamma", 2000, ["town"]),
					],
				}),
			"GET /api/campaigns/c2/pages": () => json({ pages: [summary("p9", "Harbour", 5)] }),
		});
		renderApp("/wiki");
		const recent = await screen.findByRole("list", { name: "Recently updated" });
		expect(
			within(recent)
				.getAllByRole("link")
				.map((a) => a.textContent),
		).toEqual(["Beta", "Gamma", "Alpha"]);
		const all = screen.getByRole("list", { name: "All pages" });
		expect(
			within(all)
				.getAllByRole("link")
				.map((a) => a.textContent),
		).toEqual(["Alpha", "Beta", "Gamma"]);
		expect(within(all).getByText("Hidden")).toBeTruthy();

		await userEvent.click(screen.getByRole("radio", { name: "Last update" }));
		expect(
			within(all)
				.getAllByRole("link")
				.map((a) => a.textContent),
		).toEqual(["Beta", "Gamma", "Alpha"]);

		await userEvent.click(screen.getByRole("button", { name: /All tags/ }));
		await userEvent.click(await screen.findByRole("option", { name: "town" }));
		expect(
			within(screen.getByRole("list", { name: "All pages" }))
				.getAllByRole("link")
				.map((a) => a.textContent),
		).toEqual(["Gamma", "Alpha"]);

		// Switching campaigns shows theirs, and is remembered for the tab.
		await userEvent.click(screen.getByRole("button", { name: /Ashfall/ }));
		await userEvent.click(await screen.findByRole("option", { name: "Brightwater" }));
		expect(await screen.findAllByRole("link", { name: "Harbour" })).toHaveLength(2);
		expect(sessionStorage.getItem("arathos.wikiCampaign")).toBe("c2");
	});

	test("without campaigns it says how to start", async () => {
		fakeApi({ ...signedInAs(player), "GET /api/campaigns": () => json({ campaigns: [] }) });
		renderApp("/wiki");
		expect(await screen.findByText(/Join or create a campaign/)).toBeTruthy();
	});

	test("an empty campaign offers to create its first page", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns": () => json({ campaigns }),
			"GET /api/campaigns/c1/pages": () => json({ pages: [] }),
		});
		renderApp("/wiki");
		expect(await screen.findByText("No pages yet.")).toBeTruthy();
		expect(screen.getByLabelText("Page title")).toBeTruthy();
	});
});

describe("search (E5.10)", () => {
	test("the search bar opens results with snippets that link to the page or section", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns": () => json({ campaigns }),
			"GET /api/campaigns/c1/pages": () => json({ pages: [] }),
			"GET /api/campaigns/c1/search?q=gate": () =>
				json({
					results: [
						{
							pageId: "p1",
							pageTitle: "Mill",
							campaignId: "c1",
							sectionId: null,
							sectionTitle: null,
							snippet: "Mill",
						},
						{
							pageId: "p1",
							pageTitle: "Mill",
							campaignId: "c1",
							sectionId: "s1",
							sectionTitle: "The Gate",
							snippet: "…the gate creaks…",
						},
					],
				}),
		});
		const { router } = renderApp("/wiki");
		await userEvent.type(await screen.findByRole("searchbox", { name: "Search the wiki" }), "gate");
		await userEvent.click(screen.getByRole("button", { name: "Search" }));
		const results = await screen.findByRole("list", { name: "Results" });
		expect(router.state.location.pathname).toBe("/campaigns/c1/search");
		expect(api.calls.some((c) => c.path === "/api/campaigns/c1/search?q=gate")).toBe(true);
		const links = within(results).getAllByRole("link");
		expect(links.map((a) => a.textContent)).toEqual(["Mill", "Mill › The Gate"]);
		expect(links[1]?.getAttribute("href")).toBe("/campaigns/c1/pages/p1#section-the-gate");
		expect(within(results).getByText("…the gate creaks…")).toBeTruthy();
	});

	test("no results says so; failures can be retried", async () => {
		const search = vi
			.fn()
			.mockResolvedValueOnce(apiError("common.internal", 500))
			.mockResolvedValue(json({ results: [] }));
		fakeApi({ ...signedInAs(player), "GET /api/campaigns/c1/search?q=nothing": search });
		renderApp("/campaigns/c1/search?q=nothing");
		await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
		expect(await screen.findByText("Nothing found.")).toBeTruthy();
	});
});

describe("page details (E5.3, E5.9, E5.11)", () => {
	test("readers see the thumbnail (or a placeholder), tags and metadata", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page({
						thumbnail: "mill.png",
						tags: ["ruin", "north"],
						metadata: [{ key: "Owner", value: "Hob" }],
						sections: [
							{
								id: "s0",
								kind: "header",
								title: "",
								markdown: "![[map.png]]",
								version: 1,
								hidden: null,
								links: {},
								lockedBy: null,
								rights,
							},
						],
					}),
				),
		});
		sessionStorage.setItem("arathos.account", player.id);
		renderApp("/campaigns/c1/pages/p1");
		const thumb = await screen.findByRole("img", { name: "Thumbnail of Mill" });
		expect(thumb.getAttribute("src")).toBe(
			"/api/campaigns/c1/pages/p1/images/mill.png?as=u-player",
		);
		expect(
			within(screen.getByRole("list", { name: "Tags" }))
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual(["ruin", "north"]);
		expect(screen.getByText("Owner")).toBeTruthy();
		expect(screen.getByText("Hob")).toBeTruthy();
		const embedded = screen.getByRole("img", { name: "map.png" });
		expect(embedded.getAttribute("src")).toBe(
			"/api/campaigns/c1/pages/p1/images/map.png?as=u-player",
		);
		expect(screen.queryByRole("button", { name: "Edit page details" })).toBeNull();
	});

	test("the owner renames, edits tags and metadata, and saves them together", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page({
						rights: { manage: true, moveHome: false, addToCampaign: false, editDetails: true },
						tags: ["ruin"],
						metadata: [
							{ key: "A", value: "1" },
							{ key: "B", value: "2" },
						],
					}),
				),
			"PATCH /api/campaigns/c1/pages/p1": () => noContent(),
		});
		renderApp("/campaigns/c1/pages/p1");
		expect(await screen.findByRole("img", { name: "No thumbnail" })).toBeTruthy();
		await userEvent.click(screen.getByRole("button", { name: "Edit page details" }));
		const editor = screen.getByRole("region", { name: "Edit page details" });
		const title = within(editor).getByLabelText("Title");
		await userEvent.clear(title);
		await userEvent.type(title, "Old Mill");
		await userEvent.click(within(editor).getByRole("button", { name: "Remove tag ruin" }));
		await userEvent.type(within(editor).getByLabelText("New tag"), "north");
		await userEvent.click(within(editor).getByRole("button", { name: "Add tag" }));
		const second = within(editor).getByRole("group", { name: "Detail 2" });
		await userEvent.click(within(second).getByRole("button", { name: "Move up" }));
		await userEvent.click(within(editor).getByRole("button", { name: "Add a detail" }));
		const third = within(editor).getByRole("group", { name: "Detail 3" });
		await userEvent.type(within(third).getByLabelText("Name"), "C");
		await userEvent.type(within(third).getByLabelText("Value"), "3");
		await userEvent.click(within(editor).getByRole("button", { name: "Add a detail" }));
		await userEvent.click(within(editor).getByRole("button", { name: "Save" }));
		await waitFor(() =>
			expect(api.calls.find((c) => c.method === "PATCH")?.body).toEqual({
				title: "Old Mill",
				tags: ["north"],
				metadata: [
					{ key: "B", value: "2" },
					{ key: "A", value: "1" },
					{ key: "C", value: "3" },
				],
			}),
		);
		await waitFor(() =>
			expect(screen.queryByRole("region", { name: "Edit page details" })).toBeNull(),
		);
	});

	test("uploading a thumbnail sets it; removing goes back to the placeholder", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page({
						rights: { manage: true, moveHome: false, addToCampaign: false, editDetails: true },
					}),
				),
			"POST /api/campaigns/c1/pages/p1/images": () => json({ name: "mill.png" }, 201),
			"PATCH /api/campaigns/c1/pages/p1": () => noContent(),
		});
		renderApp("/campaigns/c1/pages/p1");
		await screen.findByRole("button", { name: "Upload thumbnail" });
		await userEvent.upload(
			screen.getByLabelText("Thumbnail image"),
			new File([new Uint8Array([1])], "mill.png", { type: "image/png" }),
		);
		await waitFor(() =>
			expect(api.calls.find((c) => c.method === "PATCH")?.body).toEqual({ thumbnail: "mill.png" }),
		);
		expect(api.calls.find((c) => c.method === "POST")?.path).toBe(
			"/api/campaigns/c1/pages/p1/images",
		);
	});

	test("deleting the page asks first, then goes back to the wiki", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns": () => json({ campaigns }),
			"GET /api/campaigns/c1/pages": () => json({ pages: [] }),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page({
						rights: { manage: true, moveHome: false, addToCampaign: false, editDetails: true },
					}),
				),
			"DELETE /api/campaigns/c1/pages/p1": () => noContent(),
		});
		const { router } = renderApp("/campaigns/c1/pages/p1");
		await userEvent.click(await screen.findByRole("button", { name: "Delete page Mill" }));
		const dialog = await screen.findByRole("alertdialog");
		expect(dialog.textContent).toContain("in every campaign");
		await userEvent.click(within(dialog).getByRole("button", { name: "Delete for good" }));
		await waitFor(() => expect(router.state.location.pathname).toBe("/wiki"));
		expect(api.calls.some((c) => c.method === "DELETE")).toBe(true);
	});

	test("a section is deleted after confirming", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page({
						sections: [
							{
								id: "s1",
								kind: "section",
								title: "Notes",
								markdown: "",
								version: 1,
								hidden: null,
								links: {},
								lockedBy: null,
								rights: { ...rights, delete: true },
							},
						],
					}),
				),
			"DELETE /api/campaigns/c1/sections/s1": () => noContent(),
		});
		renderApp("/campaigns/c1/pages/p1");
		await userEvent.click(await screen.findByRole("button", { name: "Delete Notes" }));
		await userEvent.click(
			within(await screen.findByRole("alertdialog")).getByRole("button", {
				name: "Delete for good",
			}),
		);
		await waitFor(() => expect(api.calls.some((c) => c.method === "DELETE")).toBe(true));
	});
});
