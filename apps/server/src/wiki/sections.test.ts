import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { PageView } from "@arathos/shared";
import { eq } from "drizzle-orm";
import { pages } from "../db/schema.ts";
import { createTestApp, type TestApp } from "../test-utils.ts";
import { titleKey } from "./pages.ts";
import { createWorld, type World } from "./test-world.ts";

let t: TestApp;
let w: World;
type Person = Parameters<World["api"]>[0];

beforeEach(async () => {
	t = createTestApp();
	w = await createWorld(t);
});
afterEach(() => t.cleanup());

const view = async (who: Person, pageId: string, campaignId = w.campaigns.a) => {
	const response = await w.api(who).get(`/campaigns/${campaignId}/pages/${pageId}`);
	expect(response.status).toBe(200);
	return (await response.json()) as PageView;
};
const addSection = async (
	who: Person,
	pageId: string,
	body: { title: string; markdown: string; visibility: "revealed" | "hidden" },
	campaignId = w.campaigns.a,
) => {
	const response = await w
		.api(who)
		.send("POST", `/campaigns/${campaignId}/pages/${pageId}/sections`, body);
	return { status: response.status, id: ((await response.json()) as { id: string }).id };
};
const save = (
	who: Person,
	sectionId: string,
	body: { title: string; markdown: string; version: number },
) => w.api(who).send("PUT", `/campaigns/${w.campaigns.a}/sections/${sectionId}`, body);

describe("adding and editing sections (E5.4, E5.5)", () => {
	test("any reader adds their own section, hidden from the start if they want", async () => {
		const page = await w.createPage("dmA", w.campaigns.a, "Mill");
		const added = await addSection("playerA", page, {
			title: " Gossip ",
			markdown: "**Loud**",
			visibility: "hidden",
		});
		expect(added.status).toBe(201);
		expect((await view("playerA2", page)).sections).toHaveLength(1);
		const mine = (await view("playerA", page)).sections[1];
		expect(mine).toMatchObject({ title: "Gossip", markdown: "**Loud**", version: 1 });
		expect(mine?.rights).toEqual({
			manage: true,
			moveHome: true,
			edit: true,
			reorder: true,
			forceUnlock: false,
			delete: true,
		});
		expect(JSON.stringify(t.out.lines)).not.toContain("Loud");
	});

	test("authors and DMs of the home campaign edit; others can't; old versions are refused", async () => {
		const page = await w.createPage("dmA", w.campaigns.a, "Mill");
		const { id } = await addSection("playerA", page, {
			title: "Notes",
			markdown: "one",
			visibility: "revealed",
		});
		expect((await save("playerA2", id, { title: "x", markdown: "x", version: 1 })).status).toBe(
			403,
		);
		expect((await save("dmB", id, { title: "x", markdown: "x", version: 1 })).status).toBe(403);
		expect(
			(await save("playerA", id, { title: "Notes", markdown: "two", version: 1 })).status,
		).toBe(204);
		const stale = await save("dmA", id, { title: "Notes", markdown: "three", version: 1 });
		expect(stale.status).toBe(409);
		expect(await stale.json()).toMatchObject({ error: { code: "common.conflict" } });
		expect((await save("dmA", id, { title: "Notes", markdown: "three", version: 2 })).status).toBe(
			204,
		);
		const section = (await view("playerA2", page)).sections[1];
		expect(section).toMatchObject({ markdown: "three", version: 3 });
		expect(section?.rights.edit).toBe(false);
	});

	test("the page owner edits the header; its title stays empty", async () => {
		const page = await w.createPage("playerA", w.campaigns.a, "Diary");
		const header = (await view("playerA", page)).sections[0];
		expect(header?.rights).toEqual({
			manage: false,
			moveHome: false,
			edit: true,
			reorder: false,
			forceUnlock: false,
			delete: false,
		});
		expect(
			(await save("playerA", header?.id ?? "", { title: "Ignored", markdown: "Intro", version: 1 }))
				.status,
		).toBe(204);
		expect((await view("playerA2", page)).sections[0]).toMatchObject({
			title: "",
			markdown: "Intro",
		});
		expect((await view("playerA2", page)).sections[0]?.rights.edit).toBe(false);
	});

	test("limits: titles to 120 characters, Markdown to 100,000, request bodies to 1 MB", async () => {
		const page = await w.createPage("dmA", w.campaigns.a, "Mill");
		expect(
			(
				await addSection("dmA", page, {
					title: "x".repeat(121),
					markdown: "",
					visibility: "revealed",
				})
			).status,
		).toBe(400);
		expect(
			(
				await addSection("dmA", page, {
					title: "",
					markdown: "x".repeat(100_001),
					visibility: "revealed",
				})
			).status,
		).toBe(400);
		const huge = await w
			.api("dmA")
			.send("POST", `/campaigns/${w.campaigns.a}/pages/${page}/sections`, {
				title: "",
				markdown: "\u0001".repeat(200_000),
				visibility: "revealed",
			});
		expect(huge.status).toBe(413);
	});
});

describe("reordering (E5.4)", () => {
	test("authors move their own sections, DMs of the page's home move any; the header stays first", async () => {
		const page = await w.createPage("dmA", w.campaigns.a, "Mill");
		const first = (
			await addSection("playerA", page, { title: "One", markdown: "", visibility: "revealed" })
		).id;
		const second = (
			await addSection("playerA2", page, { title: "Two", markdown: "", visibility: "revealed" })
		).id;
		const move = (who: Person, id: string, direction: "up" | "down") =>
			w.api(who).send("PUT", `/campaigns/${w.campaigns.a}/sections/${id}/position`, { direction });
		const titles = async () => (await view("dmA", page)).sections.map((s) => s.title);

		expect((await move("playerA", second, "up")).status).toBe(403);
		expect((await move("playerA2", second, "up")).status).toBe(204);
		expect(await titles()).toEqual(["", "Two", "One"]);
		expect((await move("playerA2", second, "up")).status).toBe(204);
		expect(await titles()).toEqual(["", "Two", "One"]);
		expect((await move("dmA", first, "up")).status).toBe(204);
		expect(await titles()).toEqual(["", "One", "Two"]);
		const header = (await view("dmA", page)).sections[0]?.id ?? "";
		expect((await move("dmA", header, "down")).status).toBe(403);
	});

	test("hidden sections are skipped: moving never reveals where a secret sits", async () => {
		const page = await w.createPage("dmA", w.campaigns.a, "Mill");
		const mine = (
			await addSection("playerA", page, { title: "Mine", markdown: "", visibility: "revealed" })
		).id;
		await addSection("dmA", page, { title: "Secret", markdown: "", visibility: "hidden" });
		await addSection("playerA", page, { title: "Last", markdown: "", visibility: "revealed" });
		await w
			.api("playerA")
			.send("PUT", `/campaigns/${w.campaigns.a}/sections/${mine}/position`, { direction: "down" });
		expect((await view("playerA", page)).sections.map((s) => s.title)).toEqual([
			"",
			"Last",
			"Mine",
		]);
		expect((await view("dmA", page)).sections.map((s) => s.title)).toEqual([
			"",
			"Last",
			"Secret",
			"Mine",
		]);
	});
});

describe("links and backlinks (E5.8)", () => {
	test("links resolve to readable pages only; unreadable ones look like missing ones", async () => {
		const tower = await w.createPage("dmA", w.campaigns.a, "Black Tower");
		const vault = await w.createPage("dmA", w.campaigns.a, "Vault");
		await w.api("dmA").send("PUT", `/campaigns/${w.campaigns.a}/pages/${vault}/visibility`, {
			visibility: "hidden",
		});
		const page = await w.createPage("playerA", w.campaigns.a, "Journal");
		await addSection("playerA", page, {
			title: "Day 1",
			markdown: "Saw [[black tower]], heard of [[Vault#Door]], dreamt of [[Nowhere]]. `[[Code]]`",
			visibility: "revealed",
		});
		expect((await view("playerA", page)).sections[1]?.links).toEqual({
			"black tower": { pageId: tower, campaignId: w.campaigns.a },
		});
		expect((await view("dmA", page)).sections[1]?.links).toEqual({
			"black tower": { pageId: tower, campaignId: w.campaigns.a },
			vault: { pageId: vault, campaignId: w.campaigns.a },
		});
	});

	test("backlinks list pages whose readable sections link here", async () => {
		const tower = await w.createPage("dmA", w.campaigns.a, "Tower");
		const open = await w.createPage("playerA", w.campaigns.a, "Open notes");
		await addSection("playerA", open, { title: "", markdown: "[[Tower]]", visibility: "revealed" });
		const secret = await w.createPage("dmA", w.campaigns.a, "Secret notes");
		await addSection("dmA", secret, { title: "", markdown: "[[Tower]]", visibility: "hidden" });
		const titles = async (who: Person) => (await view(who, tower)).backlinks.map((b) => b.title);
		expect(await titles("playerA")).toEqual(["Open notes"]);
		expect(await titles("dmA")).toEqual(["Open notes", "Secret notes"]);
	});

	test("links written before the page exists count once it is created", async () => {
		const journal = await w.createPage("playerA", w.campaigns.a, "Journal");
		await addSection("playerA", journal, {
			title: "",
			markdown: "Go to [[Harbour]]",
			visibility: "revealed",
		});
		const harbour = await w.createPage("playerA2", w.campaigns.a, "harbour");
		expect((await view("playerA", harbour)).backlinks).toEqual([
			{ pageId: journal, title: "Journal", campaignId: w.campaigns.a },
		]);
		expect((await view("playerA", journal)).sections[1]?.links).toEqual({
			harbour: { pageId: harbour, campaignId: w.campaigns.a },
		});
	});

	test("saved links keep their page when it is renamed, and drop when removed from the text", async () => {
		const harbour = await w.createPage("dmA", w.campaigns.a, "Harbour");
		const journal = await w.createPage("playerA", w.campaigns.a, "Journal");
		const { id } = await addSection("playerA", journal, {
			title: "",
			markdown: "[[Harbour]]",
			visibility: "revealed",
		});
		t.db
			.update(pages)
			.set({ title: "Old Harbour", titleKey: titleKey("Old Harbour") })
			.where(eq(pages.id, harbour))
			.run();
		expect((await view("playerA", journal)).sections[1]?.links["harbour"]?.pageId).toBe(harbour);
		await save("playerA", id, { title: "", markdown: "nothing", version: 1 });
		expect((await view("playerA", harbour)).backlinks).toEqual([]);
	});

	test("a page shared with another campaign opens links through a campaign the reader is in", async () => {
		const map = await w.createPage("dmB", w.campaigns.b, "Map");
		const shared = await w.createPage("dmB", w.campaigns.b, "Shared");
		await addSection(
			"dmB",
			shared,
			{ title: "", markdown: "[[Map]]", visibility: "revealed" },
			w.campaigns.b,
		);
		await w.api("dmB").send("POST", `/campaigns/${w.campaigns.b}/pages/${shared}/campaigns`, {
			campaignId: w.campaigns.a,
		});
		// playerA reads Shared through A, but can't read Map (only in B).
		expect((await view("playerA", shared)).sections[1]?.links).toEqual({});
		// dmB is in both: Map opens through B.
		expect((await view("dmB", shared)).sections[1]?.links).toEqual({
			map: { pageId: map, campaignId: w.campaigns.b },
		});
		// Map's backlink from Shared opens through B for dmB.
		expect((await view("dmB", map, w.campaigns.b)).backlinks).toEqual([
			{ pageId: shared, title: "Shared", campaignId: w.campaigns.b },
		]);
	});
});
