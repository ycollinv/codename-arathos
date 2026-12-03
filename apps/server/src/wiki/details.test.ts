import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { PageView, SearchResult } from "@arathos/shared";
import { createTestApp, type TestApp } from "../test-utils.ts";
import { imageName, sniffImage } from "./images.ts";
import { toMatchExpression } from "./search.ts";
import { createWorld, type World } from "./test-world.ts";

type Person = Parameters<World["api"]>[0];

let t: TestApp;
let w: World;
beforeEach(async () => {
	t = createTestApp();
	w = await createWorld(t);
});
afterEach(() => t.cleanup());

const A = () => w.campaigns.a;
const view = async (who: Person, pageId: string) => {
	const r = await w.api(who).get(`/campaigns/${A()}/pages/${pageId}`);
	return { status: r.status, body: (await r.json()) as PageView };
};
const details = (who: Person, pageId: string, body: unknown) =>
	w.api(who).send("PATCH", `/campaigns/${A()}/pages/${pageId}`, body);

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const upload = (who: Person, pageId: string, bytes: Uint8Array, name = "Map of the Keep.png") => {
	const form = new FormData();
	form.append("file", new File([bytes], name));
	return t.app.request(`/api/campaigns/${A()}/pages/${pageId}/images`, {
		method: "POST",
		body: form,
		headers: { cookie: w.people[who].cookie, "x-arathos-account": w.id(who) },
	});
};
const image = (who: Person, pageId: string, name: string) =>
	t.app.request(`/api/campaigns/${A()}/pages/${pageId}/images/${name}`, {
		headers: { cookie: w.people[who].cookie, "x-arathos-account": w.id(who) },
	});
const search = async (who: Person, q: string, campaignId = A()) =>
	(
		(await (
			await w.api(who).get(`/campaigns/${campaignId}/search?q=${encodeURIComponent(q)}`)
		).json()) as {
			results: SearchResult[];
		}
	).results;

describe("page details (E5.3)", () => {
	test("the owner renames and sets tags and metadata; readers see them, others can't change them", async () => {
		const id = await w.createPage("playerA", A(), "Mill");
		expect((await details("playerA2", id, { tags: ["x"] })).status).toBe(403);
		const r = await details("playerA", id, {
			title: "Old Mill",
			tags: ["ruin", " Ruin ", "north"],
			metadata: [
				{ key: "Owner", value: "Miller Hob" },
				{ key: "Danger", value: "low" },
			],
		});
		expect(r.status).toBe(204);
		const page = (await view("playerA2", id)).body;
		expect(page).toMatchObject({
			title: "Old Mill",
			tags: ["ruin", "north"],
			metadata: [
				{ key: "Owner", value: "Miller Hob" },
				{ key: "Danger", value: "low" },
			],
			thumbnail: null,
		});
		expect(page.rights.editDetails).toBe(false);
		const list = (await (await w.api("playerA2").get(`/campaigns/${A()}/pages`)).json()) as {
			pages: { tags: string[] }[];
		};
		expect(list.pages[0]?.tags).toEqual(["ruin", "north"]);
		expect(JSON.stringify(t.out.lines)).not.toContain("Miller Hob");
	});

	test("limits and renames: tags 40 characters, 20 per page; a new title must be free", async () => {
		const id = await w.createPage("dmA", A(), "Mill");
		await w.createPage("dmA", A(), "Tower");
		expect((await details("dmA", id, { tags: ["x".repeat(41)] })).status).toBe(400);
		expect(
			(await details("dmA", id, { tags: Array.from({ length: 21 }, (_, i) => `t${i}`) })).status,
		).toBe(400);
		expect((await details("dmA", id, {})).status).toBe(400);
		expect((await details("dmA", id, { metadata: [{ key: "", value: "x" }] })).status).toBe(400);
		expect((await details("dmA", id, { title: "TOWER" })).status).toBe(409);
		expect((await details("dmA", id, { title: "MILL" })).status).toBe(204);
		expect((await details("dmA", id, { thumbnail: "nope.png" })).status).toBe(400);
	});

	test("renaming keeps links working (E5.8)", async () => {
		const mill = await w.createPage("dmA", A(), "Mill");
		const journal = await w.createPage("playerA", A(), "Journal");
		t.pages.addSection(A(), journal, w.id("playerA"), {
			title: "",
			markdown: "[[Mill]]",
			visibility: "revealed",
		});
		await details("dmA", mill, { title: "Old Mill" });
		expect((await view("playerA", journal)).body.sections[1]?.links["mill"]?.pageId).toBe(mill);
	});
});

describe("images (E5.9)", () => {
	test("only PNG, JPEG, WebP and GIF, at most 10 MB; names are safe and unique per page", async () => {
		const id = await w.createPage("playerA", A(), "Keep");
		const first = await upload("playerA", id, PNG);
		expect(first.status).toBe(201);
		expect(await first.json()).toEqual({ name: "Map-of-the-Keep.png" });
		// The same file again is the same image.
		expect(await (await upload("playerA", id, PNG)).json()).toEqual({
			name: "Map-of-the-Keep.png",
		});
		const other = new Uint8Array([...PNG, 9]);
		expect(await (await upload("playerA", id, other)).json()).toEqual({
			name: "Map-of-the-Keep-2.png",
		});

		const svg = await upload(
			"playerA",
			id,
			new TextEncoder().encode("<svg onload=alert(1)>"),
			"x.svg",
		);
		expect(svg.status).toBe(415);
		const big = new Uint8Array(10 * 1024 * 1024 + 1);
		big.set(PNG);
		expect((await upload("playerA", id, big)).status).toBe(413);
		expect((await upload("playerB", id, PNG)).status).toBe(404);
	});

	test("an image is served only to those who can read where it is used", async () => {
		const id = await w.createPage("dmA", A(), "Keep");
		const { name } = (await (await upload("dmA", id, PNG, "trap.png")).json()) as { name: string };
		// Not used anywhere yet: nobody sees it, not even its uploader.
		expect((await image("dmA", id, name)).status).toBe(404);
		t.pages.addSection(A(), id, w.id("dmA"), {
			title: "Trap",
			markdown: `![[${name}]]`,
			visibility: "hidden",
		});
		const served = await image("dmA", id, name);
		expect(served.status).toBe(200);
		expect(served.headers.get("content-type")).toBe("image/png");
		expect(served.headers.get("cache-control")).toBe("private, no-cache");
		expect(new Uint8Array(await served.arrayBuffer())).toEqual(PNG);
		expect((await image("playerA", id, name)).status).toBe(404);
		expect((await image("playerB", id, name)).status).toBe(404);
		expect((await image("dmA", id, "missing.png")).status).toBe(404);

		// As the thumbnail, every reader of the page sees it.
		await details("dmA", id, { thumbnail: name });
		expect((await image("playerA", id, name)).status).toBe(200);
		expect((await view("playerA", id)).body.thumbnail).toBe(name);
	});

	test("deleting the page removes files no page uses", async () => {
		const id = await w.createPage("dmA", A(), "Keep");
		await upload("dmA", id, PNG);
		const assets = join(t.dataDir, "assets");
		const files = () =>
			readdirSync(assets, { recursive: true }).filter((f) => String(f).length > 2);
		expect(files()).toHaveLength(1);
		await w.api("dmA").send("DELETE", `/campaigns/${A()}/pages/${id}`);
		expect(files()).toHaveLength(0);
		expect(existsSync(assets)).toBe(true);
	});

	test("type sniffing and names", () => {
		expect(sniffImage(PNG)?.mime).toBe("image/png");
		expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0]))?.ext).toBe("jpg");
		expect(sniffImage(new TextEncoder().encode("GIF89a"))?.mime).toBe("image/gif");
		expect(sniffImage(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))?.mime).toBe("image/webp");
		expect(sniffImage(new TextEncoder().encode("RIFF\0\0\0\0WAVE"))).toBeUndefined();
		expect(imageName("Été à Paris!.jpeg", "jpg")).toBe("Ete-a-Paris.jpg");
		expect(imageName("../../etc/passwd", "png")).toBe("passwd.png");
		expect(imageName("???", "gif")).toBe("image.gif");
	});
});

describe("deleting (E5.11)", () => {
	test("the owner or a DM of the home campaign deletes a page in every campaign", async () => {
		const id = await w.createPage("playerA", A(), "Notes");
		// The owner adds it to Brightwater too; deleting removes it there as well.
		await w
			.api("playerA")
			.send("POST", `/campaigns/${A()}/pages/${id}/campaigns`, { campaignId: w.campaigns.b });
		expect((await w.api("playerA2").send("DELETE", `/campaigns/${A()}/pages/${id}`)).status).toBe(
			403,
		);
		expect((await w.api("dmA").send("DELETE", `/campaigns/${A()}/pages/${id}`)).status).toBe(204);
		expect((await view("playerA", id)).status).toBe(404);
		expect((await w.api("dmB").get(`/campaigns/${w.campaigns.b}/pages/${id}`)).status).toBe(404);
		expect(await search("playerA", "Notes")).toEqual([]);
		expect(t.out.lines.some((l) => l["event"] === "wiki.page_deleted")).toBe(true);
	});

	test("sections: the author or a DM of their home; never the header", async () => {
		const id = await w.createPage("dmA", A(), "Keep");
		const mine = t.pages.addSection(A(), id, w.id("playerA"), {
			title: "Mine",
			markdown: "",
			visibility: "revealed",
		});
		const del = (who: Person, sectionId: string) =>
			w.api(who).send("DELETE", `/campaigns/${A()}/sections/${sectionId}`);
		expect((await del("playerA2", mine)).status).toBe(403);
		const page = (await view("playerA", id)).body;
		expect(page.sections[1]?.rights.delete).toBe(true);
		expect((await del("playerA", page.sections[0]?.id ?? "")).status).toBe(400);
		expect((await del("playerA", mine)).status).toBe(204);
		expect((await view("playerA", id)).body.sections).toHaveLength(1);
	});
});

describe("search (E5.10)", () => {
	test("covers titles, tags, metadata and section text, as prefixes, ignoring accents", async () => {
		const id = await w.createPage("playerA", A(), "Moulin Noir");
		await details("playerA", id, {
			tags: ["ruine"],
			metadata: [{ key: "Gardien", value: "Hobart" }],
		});
		t.pages.addSection(A(), id, w.id("playerA"), {
			title: "Rumeurs",
			markdown: "Le meunier est un élu.",
			visibility: "revealed",
		});
		expect((await search("playerA2", "moul"))[0]).toMatchObject({
			pageId: id,
			pageTitle: "Moulin Noir",
			sectionId: null,
		});
		expect((await search("playerA2", "ruine")).map((r) => r.pageId)).toEqual([id]);
		expect((await search("playerA2", "hobart")).map((r) => r.pageId)).toEqual([id]);
		const hit = (await search("playerA2", "elu"))[0];
		expect(hit).toMatchObject({ sectionTitle: "Rumeurs" });
		expect(hit?.snippet).toContain("élu");
		expect(await search("playerA2", "  ")).toEqual([]);
		expect(await search("playerA2", '") OR body:*')).toEqual([]);
	});

	test("never returns or hints at anything the searcher can't read", async () => {
		t.campaigns.updateSettings(A(), w.id("dmA"), { newPageVisibility: "hidden" });
		const secret = await w.createPage("dmA", A(), "Lich Lair");
		t.campaigns.updateSettings(A(), w.id("dmA"), { newPageVisibility: "revealed" });
		const open = await w.createPage("dmA", A(), "Village");
		t.pages.addSection(A(), open, w.id("dmA"), {
			title: "",
			markdown: "the lich sleeps",
			visibility: "hidden",
		});
		expect(await search("playerA", "lich")).toEqual([]);
		expect((await search("dmA", "lich")).map((r) => r.pageId).sort()).toEqual(
			[secret, open].sort(),
		);
		// Another campaign's search sees nothing of this one; non-members get 404.
		expect(await search("dmB", "village", w.campaigns.b)).toEqual([]);
		const outside = await w.api("playerB").get(`/campaigns/${A()}/search?q=village`);
		expect(outside.status).toBe(404);
	});

	test("user input is never read as FTS5 syntax", () => {
		expect(toMatchExpression('black "tow*" OR NEAR(')).toBe('"black"* "tow"* "OR"* "NEAR"*');
		expect(toMatchExpression("!!")).toBeUndefined();
	});
});
