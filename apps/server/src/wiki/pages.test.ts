import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { AdminPagesResponse, PageView } from "@arathos/shared";
import { adminCookie, createTestApp, jsonRequest, type TestApp } from "../test-utils.ts";
import { createWorld, type World } from "./test-world.ts";

let t: TestApp;
let w: World;

beforeEach(async () => {
	t = createTestApp();
	w = await createWorld(t);
});
afterEach(() => t.cleanup());

const view = async (
	w: World,
	who: Parameters<World["api"]>[0],
	campaignId: string,
	pageId: string,
) => {
	const response = await w.api(who).get(`/campaigns/${campaignId}/pages/${pageId}`);
	return { status: response.status, body: (await response.json()) as PageView };
};

describe("creating pages (E5.1)", () => {
	test("a member creates a page with a header section; it is owned, homed and listed", async () => {
		const id = await w.createPage("playerA", w.campaigns.a, "  The Old Mill ");
		const { body } = await view(w, "playerA", w.campaigns.a, id);
		expect(body.title).toBe("The Old Mill");
		expect(body.sections.map((s) => s.kind)).toEqual(["header"]);
		expect(body.campaigns).toEqual([{ id: w.campaigns.a, name: "Ashfall" }]);
		expect(body.hidden).toBeNull();
		expect(body.rights).toEqual({
			manage: true,
			moveHome: false,
			addToCampaign: true,
			editDetails: true,
		});

		const list = await (await w.api("playerA2").get(`/campaigns/${w.campaigns.a}/pages`)).json();
		expect(list).toMatchObject({ pages: [{ id, title: "The Old Mill", hidden: false, tags: [] }] });
		expect(t.out.lines.some((l) => l["event"] === "wiki.page_created")).toBe(true);
		expect(JSON.stringify(t.out.lines)).not.toContain("Old Mill");
	});

	test("DMs' pages start as the campaign setting says; players' pages start revealed", async () => {
		t.campaigns.updateSettings(w.campaigns.a, w.id("dmA"), { newPageVisibility: "hidden" });
		const dmPage = await w.createPage("dmA", w.campaigns.a, "Plot");
		const playerPage = await w.createPage("playerA", w.campaigns.a, "Notes");
		expect((await view(w, "dmA", w.campaigns.a, dmPage)).body.hidden).not.toBeNull();
		expect((await view(w, "playerA", w.campaigns.a, playerPage)).body.hidden).toBeNull();
	});

	test("titles are unique per campaign among pages you can read, ignoring case", async () => {
		await w.createPage("dmA", w.campaigns.a, "Tavern");
		const clash = await w.api("playerA").send("POST", `/campaigns/${w.campaigns.a}/pages`, {
			title: "TAVERN",
		});
		expect(clash.status).toBe(409);
		expect(await clash.json()).toMatchObject({ error: { code: "page.title_taken" } });
		await w.createPage("dmB", w.campaigns.b, "Tavern");
	});

	test("a hidden page never blocks a title for someone who can't see it (ADR 0023)", async () => {
		t.campaigns.updateSettings(w.campaigns.a, w.id("dmA"), { newPageVisibility: "hidden" });
		const secret = await w.createPage("dmA", w.campaigns.a, "Waterdeep");
		t.clock.now += 1000;
		const own = await w.createPage("playerA", w.campaigns.a, "waterdeep");
		expect(own).not.toBe(secret);
		// The DM sees both and can't add a third.
		const titles = await (await w.api("dmA").get(`/campaigns/${w.campaigns.a}/pages`)).json();
		expect((titles as { pages: { title: string }[] }).pages.map((p) => p.title).sort()).toEqual([
			"Waterdeep",
			"waterdeep",
		]);
		const third = await w.api("dmA").send("POST", `/campaigns/${w.campaigns.a}/pages`, {
			title: "WATERDEEP",
		});
		expect(third.status).toBe(409);
		// The player's links lead to their own page; the DM's saved link keeps the hidden one.
		const journal = await w.createPage("playerA", w.campaigns.a, "Journal");
		t.pages.addSection(w.campaigns.a, journal, w.id("dmA"), {
			title: "",
			markdown: "[[Waterdeep]]",
			visibility: "revealed",
		});
		const forPlayer = (await (
			await w.api("playerA").get(`/campaigns/${w.campaigns.a}/pages/${journal}`)
		).json()) as PageView;
		expect(forPlayer.sections[1]?.links["waterdeep"]?.pageId).toBe(own);
		const forDm = (await (
			await w.api("dmA").get(`/campaigns/${w.campaigns.a}/pages/${journal}`)
		).json()) as PageView;
		expect(forDm.sections[1]?.links["waterdeep"]?.pageId).toBe(secret);
	});

	test("titles must be 1 to 120 characters; non-members get 404", async () => {
		for (const title of ["", " ", "x".repeat(121)]) {
			const r = await w.api("playerA").send("POST", `/campaigns/${w.campaigns.a}/pages`, { title });
			expect(r.status).toBe(400);
		}
		const outside = await w.api("playerB").send("POST", `/campaigns/${w.campaigns.a}/pages`, {
			title: "Mine",
		});
		expect(outside.status).toBe(404);
		expect((await w.api("playerB").get(`/campaigns/${w.campaigns.a}/pages`)).status).toBe(404);
	});
});

describe("hiding, revealing and sharing (E6.1–E6.4)", () => {
	test("hiding removes a page for players; reveal brings it back, any number of times", async () => {
		const id = await w.createPage("dmA", w.campaigns.a, "Villain");
		for (let i = 0; i < 2; i++) {
			const hide = await w
				.api("dmA")
				.send("PUT", `/campaigns/${w.campaigns.a}/pages/${id}/visibility`, {
					visibility: "hidden",
				});
			expect(hide.status).toBe(204);
			expect((await view(w, "playerA", w.campaigns.a, id)).status).toBe(404);
			const list = await (await w.api("playerA").get(`/campaigns/${w.campaigns.a}/pages`)).json();
			expect(list).toEqual({ pages: [] });
			await w.api("dmA").send("PUT", `/campaigns/${w.campaigns.a}/pages/${id}/visibility`, {
				visibility: "revealed",
			});
			expect((await view(w, "playerA", w.campaigns.a, id)).status).toBe(200);
		}
	});

	test("only the owner or a DM of the home campaign manages; the header can't be hidden", async () => {
		const id = await w.createPage("playerA", w.campaigns.a, "Diary");
		const other = await w
			.api("playerA2")
			.send("PUT", `/campaigns/${w.campaigns.a}/pages/${id}/visibility`, { visibility: "hidden" });
		expect(other.status).toBe(403);
		const dm = await w
			.api("dmA")
			.send("PUT", `/campaigns/${w.campaigns.a}/pages/${id}/visibility`, { visibility: "hidden" });
		expect(dm.status).toBe(204);
		const header = (await view(w, "playerA", w.campaigns.a, id)).body.sections[0];
		const r = await w
			.api("playerA")
			.send("PUT", `/campaigns/${w.campaigns.a}/sections/${header?.id}/visibility`, {
				visibility: "hidden",
			});
		expect(r.status).toBe(400);
		expect(await r.json()).toMatchObject({ error: { code: "page.header_follows_page" } });
	});

	test("hidden content is marked: home campaign for readers, owner for DMs, 'mine' for the owner", async () => {
		const id = await w.createPage("playerA", w.campaigns.a, "Secret plan");
		await w
			.api("playerA")
			.send("PUT", `/campaigns/${w.campaigns.a}/pages/${id}/visibility`, { visibility: "hidden" });
		const own = (await view(w, "playerA", w.campaigns.a, id)).body;
		expect(own.hidden).toEqual({
			homeCampaign: { id: w.campaigns.a, name: "Ashfall" },
			mine: true,
		});
		const dm = (await view(w, "dmA", w.campaigns.a, id)).body;
		expect(dm.hidden).toEqual({
			homeCampaign: { id: w.campaigns.a, name: "Ashfall" },
			owner: { userId: w.id("playerA"), username: "player-a" },
			mine: false,
		});
		expect(dm.shares).toEqual([]);
		expect(own.rights.moveHome).toBe(true);
	});

	test("sharing: only with members of the page's campaigns; shared readers can't manage; survives toggles", async () => {
		const id = await w.createPage("dmA", w.campaigns.a, "Letter");
		const base = `/campaigns/${w.campaigns.a}/pages/${id}`;
		await w.api("dmA").send("PUT", `${base}/visibility`, { visibility: "hidden" });

		const candidates = await (await w.api("dmA").get(`${base}/share-candidates`)).json();
		expect(
			(candidates as { people: { username: string }[] }).people.map((p) => p.username),
		).toEqual(["dm-b", "player-a", "player-a2"]);
		const refused = await w.api("dmA").send("POST", `${base}/shares`, { userId: w.id("playerB") });
		expect(refused.status).toBe(400);

		expect(
			(await w.api("dmA").send("POST", `${base}/shares`, { userId: w.id("playerA") })).status,
		).toBe(204);
		const shared = await view(w, "playerA", w.campaigns.a, id);
		expect(shared.status).toBe(200);
		expect(shared.body.rights.manage).toBe(false);
		expect(shared.body.shares).toBeUndefined();
		expect(
			(await w.api("playerA").send("POST", `${base}/shares`, { userId: w.id("playerA2") })).status,
		).toBe(403);
		expect((await w.api("playerA").get(`${base}/share-candidates`)).status).toBe(403);
		expect((await view(w, "playerA2", w.campaigns.a, id)).status).toBe(404);

		await w.api("dmA").send("PUT", `${base}/visibility`, { visibility: "revealed" });
		await w.api("dmA").send("PUT", `${base}/visibility`, { visibility: "hidden" });
		expect((await view(w, "playerA", w.campaigns.a, id)).status).toBe(200);

		await w.api("dmA").send("DELETE", `${base}/shares/${w.id("playerA")}`);
		expect((await view(w, "playerA", w.campaigns.a, id)).status).toBe(404);
	});

	test("sections are hidden, shared and limited by their page (E6.5)", async () => {
		const id = await w.createPage("dmA", w.campaigns.a, "Keep");
		const secret = t.pages.addSection(w.campaigns.a, id, w.id("dmA"), {
			title: "Trap",
			markdown: "pit",
			visibility: "hidden",
		});
		const open = t.pages.addSection(w.campaigns.a, id, w.id("playerA"), {
			title: "Gate",
			markdown: "wooden",
			visibility: "revealed",
		});
		const titles = async (who: "playerA" | "dmA") =>
			(await view(w, who, w.campaigns.a, id)).body.sections.map((s) => s.title);
		expect(await titles("playerA")).toEqual(["", "Gate"]);
		expect(await titles("dmA")).toEqual(["", "Trap", "Gate"]);

		await w.api("dmA").send("POST", `/campaigns/${w.campaigns.a}/sections/${secret}/shares`, {
			userId: w.id("playerA"),
		});
		expect(await titles("playerA")).toEqual(["", "Trap", "Gate"]);

		// A revealed section on a hidden page is readable only by the page's readers.
		await w.api("dmA").send("PUT", `/campaigns/${w.campaigns.a}/pages/${id}/visibility`, {
			visibility: "hidden",
		});
		expect((await view(w, "playerA", w.campaigns.a, id)).status).toBe(404);
		const r = await w
			.api("playerA")
			.send("PUT", `/campaigns/${w.campaigns.a}/sections/${open}/visibility`, {
				visibility: "hidden",
			});
		expect(r.status).toBe(404);
	});
});

describe("home campaigns and several campaigns (E5.12, E5.13, E6.7)", () => {
	test("adding a page to a campaign shares revealed content only, after checking the title", async () => {
		const id = await w.createPage("dmA", w.campaigns.a, "Shared map");
		t.pages.addSection(w.campaigns.a, id, w.id("dmA"), {
			title: "A secret",
			markdown: "only for A",
			visibility: "hidden",
		});
		const base = `/campaigns/${w.campaigns.a}/pages/${id}`;
		const choices = (await (await w.api("dmA").get(`${base}/campaign-choices`)).json()) as {
			campaigns: { name: string }[];
		};
		expect(choices.campaigns.map((c) => c.name)).toEqual(["Brightwater", "Cinderhold"]);

		// dmA can't read Brightwater's pages, so its "SHARED MAP" doesn't block them.
		await w.createPage("dmB", w.campaigns.b, "SHARED MAP");
		expect(
			(await w.api("dmA").send("POST", `${base}/campaigns`, { campaignId: w.campaigns.b })).status,
		).toBe(204);
		// dmB owns a page in Brightwater and reads Ashfall's: adding it there clashes.
		const own = await w.createPage("dmB", w.campaigns.b, "Lore");
		await w.createPage("dmA", w.campaigns.a, "LORE");
		const clash = await w
			.api("dmB")
			.send("POST", `/campaigns/${w.campaigns.b}/pages/${own}/campaigns`, {
				campaignId: w.campaigns.a,
			});
		expect(clash.status).toBe(409);

		expect(
			(await w.api("dmA").send("POST", `${base}/campaigns`, { campaignId: w.campaigns.c })).status,
		).toBe(204);
		const again = await w
			.api("dmA")
			.send("POST", `${base}/campaigns`, { campaignId: w.campaigns.c });
		expect(await again.json()).toMatchObject({ error: { code: "page.already_in_campaign" } });
		const outsider = await view(w, "outsider", w.campaigns.c, id);
		expect(outsider.body.sections.map((s) => s.title)).toEqual([""]);
		expect(outsider.body.campaigns.map((c) => c.name)).toEqual([
			"Ashfall",
			"Brightwater",
			"Cinderhold",
		]);
		// A DM of the page's other campaign is not a DM of the home campaign.
		expect(outsider.body.rights.manage).toBe(false);
		expect(outsider.body.rights.addToCampaign).toBe(true);
		// Brightwater's players see the revealed content only.
		const fromB = await view(w, "playerB", w.campaigns.b, id);
		expect(fromB.body.sections.map((s) => s.title)).toEqual([""]);
	});

	test("players can't add a page they don't own to another campaign", async () => {
		const id = await w.createPage("dmA", w.campaigns.a, "Lore");
		const base = `/campaigns/${w.campaigns.a}/pages/${id}`;
		expect((await w.api("playerA").get(`${base}/campaign-choices`)).status).toBe(403);
		expect(
			(await w.api("playerA").send("POST", `${base}/campaigns`, { campaignId: w.campaigns.b }))
				.status,
		).toBe(403);
		const missing = await w.api("dmA").send("POST", `${base}/campaigns`, { campaignId: "nope" });
		expect(missing.status).toBe(404);
	});

	test("while hidden, the author moves the home to another of the page's campaigns they're in", async () => {
		const id = await w.createPage("dmB", w.campaigns.b, "Crossover");
		const section = t.pages.addSection(w.campaigns.b, id, w.id("dmB"), {
			title: "B's secret",
			markdown: "x",
			visibility: "revealed",
		});
		await w.api("dmB").send("POST", `/campaigns/${w.campaigns.b}/pages/${id}/campaigns`, {
			campaignId: w.campaigns.a,
		});
		const path = `/campaigns/${w.campaigns.b}/sections/${section}/home`;
		const notHidden = await w.api("dmB").send("PUT", path, { campaignId: w.campaigns.a });
		expect(await notHidden.json()).toMatchObject({ error: { code: "page.not_hidden" } });
		await w.api("dmB").send("PUT", `/campaigns/${w.campaigns.b}/sections/${section}/visibility`, {
			visibility: "hidden",
		});
		expect((await view(w, "dmA", w.campaigns.a, id)).body.sections).toHaveLength(1);

		const outside = await w.api("dmB").send("PUT", path, { campaignId: w.campaigns.c });
		expect(await outside.json()).toMatchObject({ error: { code: "page.home_not_allowed" } });
		const notAuthor = await w
			.api("dmA")
			.send("PUT", `/campaigns/${w.campaigns.a}/sections/${section}/home`, {
				campaignId: w.campaigns.a,
			});
		expect(notAuthor.status).toBe(404);

		expect((await w.api("dmB").send("PUT", path, { campaignId: w.campaigns.a })).status).toBe(204);
		const sections = (await view(w, "dmA", w.campaigns.a, id)).body.sections;
		expect(sections[1]?.hidden?.homeCampaign.name).toBe("Ashfall");
		expect(sections[1]?.hidden?.owner?.username).toBe("dm-b");
	});
});

describe("the admin's page list (E1.8)", () => {
	test("lists titles and campaigns; removes a campaign but never the last; home stays put", async () => {
		const admin = await adminCookie(t);
		const id = await w.createPage("dmA", w.campaigns.a, "Atlas");
		t.pages.addSection(w.campaigns.a, id, w.id("dmA"), {
			title: "Hidden note",
			markdown: "deep secret",
			visibility: "hidden",
		});
		await w.api("dmA").send("POST", `/campaigns/${w.campaigns.a}/pages/${id}/campaigns`, {
			campaignId: w.campaigns.b,
		});
		const list = (await (
			await t.app.request("/api/admin/pages", jsonRequest("GET", undefined, admin))
		).json()) as AdminPagesResponse;
		expect(list.pages).toEqual([
			{
				id,
				title: "Atlas",
				campaigns: [
					{ id: w.campaigns.a, name: "Ashfall" },
					{ id: w.campaigns.b, name: "Brightwater" },
				],
			},
		]);
		expect(JSON.stringify(list)).not.toContain("deep secret");

		const remove = (campaignId: string) =>
			t.app.request(
				`/api/admin/pages/${id}/campaigns/${campaignId}`,
				jsonRequest("DELETE", undefined, admin),
			);
		expect((await remove(w.campaigns.a)).status).toBe(204);
		expect((await remove(w.campaigns.b)).status).toBe(409);
		expect((await remove(w.campaigns.c)).status).toBe(404);

		// Players of A lose the page; dmA too (A's DMs lose the page, secrets stay home in A).
		expect((await view(w, "playerA", w.campaigns.a, id)).status).toBe(404);
		expect((await view(w, "dmA", w.campaigns.a, id)).status).toBe(404);
		const seenFromB = (await view(w, "dmB", w.campaigns.b, id)).body;
		expect(seenFromB.sections).toHaveLength(1);
		expect(seenFromB.hidden).toBeNull();

		const asPlayer = await w.api("playerA").get("/admin/pages");
		expect(asPlayer.status).toBe(403);
	});
});
