import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../apps/server/src/config.ts";
import { type StartedServer, startServer } from "../apps/server/src/server.ts";
import { PEOPLE, SEEDED, seed } from "./seed.ts";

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
type Pages = { pages: { title: string }[] };

describe("the seeded table (ADR 0034)", () => {
	test("everyone can sign in; roles differ per campaign", async () => {
		const mira = await as("mira");
		const { campaigns } = await mira<Campaigns>("/campaigns");
		expect(campaigns.map(({ name, role }) => `${name}:${role}`).sort()).toEqual([
			`${SEEDED.campaign}:player`,
			`${SEEDED.otherCampaign}:player`,
		]);
		const tor = await as("tor");
		const own = (await tor<Campaigns>("/campaigns")).campaigns;
		expect(own.find((c) => c.name === SEEDED.otherCampaign)?.role).toBe("dm");
		await as("admin");
	});

	test("players see the revealed pages, the DM sees the hidden one too", async () => {
		const dm = await as("dm");
		const mira = await as("mira");
		const id = (await dm<Campaigns>("/campaigns")).campaigns[0]?.id ?? "";
		const titles = async (get: typeof dm) =>
			(await get<Pages>(`/campaigns/${id}/pages`)).pages.map((p) => p.title).sort();
		expect(await titles(dm)).toEqual(["Mill", "Mira Ashwood", "Vault"]);
		expect(await titles(mira)).toEqual(["Mill", "Mira Ashwood"]);
		const dashboard = await dm<{ widgets: { type: string }[] }>(`/campaigns/${id}/dashboard`);
		expect(dashboard.widgets.map((w) => w.type)).toEqual([
			"room-code",
			"wiki",
			"party",
			"combat-tracker",
		]);
	});
});
