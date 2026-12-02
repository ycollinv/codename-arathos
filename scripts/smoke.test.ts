import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../apps/server/src/config.ts";
import { type StartedServer, startServer } from "../apps/server/src/server.ts";
import { smokeTest } from "./smoke.ts";

const MIGRATIONS = join(import.meta.dir, "..", "apps", "server", "drizzle");

let dir: string;
let server: StartedServer;
let stdout: ReturnType<typeof spyOn>;

beforeAll(async () => {
	stdout = spyOn(process.stdout, "write").mockImplementation(() => true);
	dir = mkdtempSync(join(tmpdir(), "arathos-smoke-"));
	mkdirSync(join(dir, "web"));
	writeFileSync(join(dir, "web", "index.html"), '<!doctype html><div id="root"></div>');
	const config = loadConfig({
		DATA_DIR: join(dir, "data"),
		WEB_DIST_DIR: join(dir, "web"),
		ADMIN_USERNAME: "admin",
		ADMIN_PASSWORD: "admin-password",
	});
	server = await startServer({ ...config, port: 0, host: "127.0.0.1" }, MIGRATIONS);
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

describe("smoke test", () => {
	test("passes against a running server", async () => {
		const passed = await smokeTest({
			baseUrl: server.url.href,
			username: "admin",
			password: "admin-password",
		});
		expect(passed).toEqual([
			"health answers ok",
			"the web app is served",
			"the admin can sign in",
			"a signed-in request works",
			"a backup downloads",
		]);
	});

	test("fails on wrong credentials", async () => {
		await expect(
			smokeTest({ baseUrl: server.url.href, username: "admin", password: "wrong-password" }),
		).rejects.toThrow("the admin can sign in");
	});

	test("waits for a server that is still starting, then gives up", async () => {
		let calls = 0;
		const fetch = (async () => {
			calls += 1;
			throw new TypeError("connection refused");
		}) as unknown as typeof globalThis.fetch;
		await expect(
			smokeTest({
				baseUrl: "http://localhost:1",
				username: "a",
				password: "b",
				fetch,
				waitMs: 600,
			}),
		).rejects.toThrow("connection refused");
		expect(calls).toBeGreaterThan(1);
	});
});
