import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../apps/server/src/config.ts";
import { type StartedServer, startServer } from "../apps/server/src/server.ts";
import { PEOPLE, placeholderPng, SEEDED, seed } from "./seed.ts";

const MIGRATIONS = join(import.meta.dir, "..", "apps", "server", "drizzle");

let dir: string;
let server: StartedServer;
let stdout: ReturnType<typeof spyOn>;

beforeAll(async () => {
	stdout = spyOn(process.stdout, "write").mockImplementation(() => true);
	dir = mkdtempSync(join(tmpdir(), "arathos-seed-"));
	const config = loadConfig({
		DATA_DIR: join(dir, "data"),
		ADMIN_USERNAME: PEOPLE.admin.username,
		ADMIN_PASSWORD: PEOPLE.admin.password,
	});
	server = await startServer({ ...config, port: 0, host: "127.0.0.1" }, MIGRATIONS);
	await seed(server.url.origin);
});

afterAll(async () => {
	await server.stop();
	stdout.mockRestore();
	Bun.gc(true);
	try {
		rmSync(dir, { recursive: true, force: true });
	} catch {
		// Windows may still hold the database open; the folder is in the temp directory.
	}
});

/** Signs someone in and returns a GET for the API as them. */
async function as(who: keyof typeof PEOPLE) {
	const response = await fetch(new URL("/api/auth/sign-in", server.url), {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(PEOPLE[who]),
	});
	expect(response.status).toBe(200);
	const cookie = (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
	const { user } = (await response.json()) as { user: { id: string } };
	return async <T>(path: string) => {
		const got = await fetch(new URL(`/api${path}`, server.url), {
			headers: { cookie, "x-arathos-account": user.id },
		});
		return (await got.json()) as T;
	};
}

type Campaigns = { campaigns: { id: string; name: string; role: string }[] };
type Pages = { pages: { id: string; title: string }[] };
type PageView = {
	tags: string[];
	thumbnail: string | null;
	sections: { title: string; kind: string; links: Record<string, unknown> }[];
};
type Get = Awaited<ReturnType<typeof as>>;

async function campaignOf(get: Get, name: string) {
	return (await get<Campaigns>("/campaigns")).campaigns.find((c) => c.name === name);
}
async function titles(get: Get, campaign: string) {
	const id = (await campaignOf(get, campaign))?.id ?? "";
	return (await get<Pages>(`/campaigns/${id}/pages`)).pages.map((p) => p.title).sort();
}
/** A page as someone reads it through a campaign: its section titles, or null if a 404. */
async function sectionsOf(get: Get, campaign: string, title: string) {
	const id = (await campaignOf(get, campaign))?.id ?? "";
	const page = (await get<Pages>(`/campaigns/${id}/pages`)).pages.find((p) => p.title === title);
	if (page === undefined) return null;
	const view = await get<PageView>(`/campaigns/${id}/pages/${page.id}`);
	return view.sections.filter((s) => s.kind !== "header").map((s) => s.title);
}

describe("the seeded table (ADR 0034)", () => {
	test("everyone can sign in; roles differ per campaign; Ashfall has two DMs", async () => {
		const mira = await as("mira");
		const roles = (await mira<Campaigns>("/campaigns")).campaigns.map((c) => `${c.name}:${c.role}`);
		expect(roles.sort()).toEqual([`${SEEDED.campaign}:player`, `${SEEDED.otherCampaign}:player`]);
		expect((await campaignOf(await as("tor"), SEEDED.otherCampaign))?.role).toBe("dm");
		expect((await campaignOf(await as("tor"), SEEDED.campaign))?.role).toBe("player");
		expect((await campaignOf(await as("sol"), SEEDED.campaign))?.role).toBe("dm");
		await as("admin");
	});

	test("hidden pages reach their readers only (E6.1, E6.3, E6.5)", async () => {
		const shared = ["Mill", "Mira Ashwood", "Session log", "The Ferryman", "Torvin"];
		expect(await titles(await as("dm"), SEEDED.campaign)).toEqual([...shared, "Vault"].sort());
		expect(await titles(await as("mira"), SEEDED.campaign)).toEqual(shared);
		// A revealed section on a hidden page stays out of reach (E6.5).
		expect(await sectionsOf(await as("tor"), SEEDED.campaign, "Vault")).toBeNull();
		expect(await sectionsOf(await as("dm"), SEEDED.campaign, "Vault")).toEqual(["Door", "Hoard"]);
		// A hidden section shared with one player (E6.3); the owner's secret reaches the DMs.
		expect(await sectionsOf(await as("mira"), SEEDED.campaign, "Mill")).toContain("Miller's debt");
		expect(await sectionsOf(await as("tor"), SEEDED.campaign, "Mill")).not.toContain(
			"Miller's debt",
		);
		expect(await sectionsOf(await as("sol"), SEEDED.campaign, "Mira Ashwood")).toContain("Secret");
		expect(await sectionsOf(await as("tor"), SEEDED.campaign, "Mira Ashwood")).not.toContain(
			"Secret",
		);
	});

	test("one page in two campaigns keeps each campaign's secrets (E5.12, E5.13, E6.7)", async () => {
		const page = SEEDED.sharedPage;
		expect(await sectionsOf(await as("dm"), SEEDED.campaign, page)).toEqual([
			"Appearance",
			"True name",
		]);
		expect(await sectionsOf(await as("tor"), SEEDED.otherCampaign, page)).toEqual([
			"Appearance",
			"Toll",
		]);
		expect(await sectionsOf(await as("wren"), SEEDED.otherCampaign, page)).toEqual(["Appearance"]);
		// Brightwater starts pages hidden (E3.2); one is shared with mira, one is mira's own.
		expect(await titles(await as("wren"), SEEDED.otherCampaign)).toEqual(["Harbour", page]);
		expect(await titles(await as("mira"), SEEDED.otherCampaign)).toEqual([
			"Harbour",
			"Mira's letters",
			"Smugglers' Cove",
			page,
		]);
	});

	test("details, links, images and search (E5.3, E5.8, E5.9, E5.10)", async () => {
		const mira = await as("mira");
		const dm = await as("dm");
		const ashfall = (await campaignOf(dm, SEEDED.campaign))?.id ?? "";
		const millId = (await dm<Pages>(`/campaigns/${ashfall}/pages`)).pages.find(
			(p) => p.title === "Mill",
		)?.id;
		const asDm = await dm<PageView>(`/campaigns/${ashfall}/pages/${millId}`);
		const asMira = await mira<PageView>(`/campaigns/${ashfall}/pages/${millId}`);
		expect(asDm.tags).toEqual(["location", "village"]);
		expect(asDm.thumbnail).not.toBeNull();
		// Links reach only readable pages: the Vault link exists for the DM, not for mira.
		expect(Object.keys(asDm.sections[0]?.links ?? {}).sort()).toEqual(["mira ashwood", "vault"]);
		expect(Object.keys(asMira.sections[0]?.links ?? {})).toEqual(["mira ashwood"]);
		const search = await mira<{ results: { pageTitle: string }[] }>(
			`/campaigns/${ashfall}/search?q=millstones`,
		);
		expect(search.results.map((r) => r.pageTitle)).toEqual(["Session log"]);
	});

	test("placeholder images are valid PNGs", () => {
		const png = placeholderPng([1, 2, 3]);
		expect([...png.slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
	});

	test("widgets are ready on the dashboards", async () => {
		const dm = await as("dm");
		const id = (await campaignOf(dm, SEEDED.campaign))?.id ?? "";
		const dashboard = await dm<{ widgets: { type: string }[] }>(`/campaigns/${id}/dashboard`);
		expect(dashboard.widgets.map((w) => w.type)).toEqual([
			"room-code",
			"wiki",
			"party",
			"combat-tracker",
		]);
	});
});
