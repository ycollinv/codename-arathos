import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./db/client.ts";
import { logs } from "./db/schema.ts";
import { startServer } from "./server.ts";
import { MIGRATIONS_FOLDER, tempDir } from "./test-utils.ts";

let dir: ReturnType<typeof tempDir>;
let stdout: ReturnType<typeof spyOn>;
beforeEach(() => {
	dir = tempDir();
	stdout = spyOn(process.stdout, "write").mockImplementation(() => true);
});
afterEach(() => {
	stdout.mockRestore();
	dir.cleanup();
});

const configFor = (dataDir: string) =>
	loadConfig({ DATA_DIR: dataDir, PORT: "1", HOST: "127.0.0.1", APP_VERSION: "9.9.9" });

describe("startServer", () => {
	test("creates the data folder, migrates, serves and stops", async () => {
		const config = { ...configFor(join(dir.path, "data")), port: 0 };
		const server = await startServer(config, MIGRATIONS_FOLDER);
		try {
			const response = await fetch(new URL("/api/health", server.url));
			expect(await response.json()).toEqual({ status: "ok", version: "9.9.9" });
			const events = server.db
				.select()
				.from(logs)
				.all()
				.map((row) => row.event);
			expect(events).toEqual(["logs.purged", "server.started", "http.request"]);
			expect(server.auth).toBeDefined();
		} finally {
			await server.stop();
		}
	});

	test("a failed migration stops start-up and leaves the data untouched", async () => {
		const dataDir = join(dir.path, "data");
		const first = await startServer({ ...configFor(dataDir), port: 0 }, MIGRATIONS_FOLDER);
		const before = first.db.select().from(logs).all().length;
		await first.stop();

		const broken = join(dir.path, "broken");
		mkdirSync(join(broken, "meta"), { recursive: true });
		writeFileSync(join(broken, "0000_init.sql"), "THIS IS NOT SQL;");
		writeFileSync(
			join(broken, "meta", "_journal.json"),
			JSON.stringify({
				version: "7",
				dialect: "sqlite",
				entries: [
					{ idx: 0, version: "6", when: Date.now() + 1000, tag: "0000_init", breakpoints: true },
				],
			}),
		);

		await expect(startServer({ ...configFor(dataDir), port: 0 }, broken)).rejects.toThrow();
		const logged = stdout.mock.calls.map((call: unknown[]) => String(call[0])).join("");
		expect(logged).toContain('"event":"db.migration_failed"');

		const db = openDatabase(join(dataDir, "arathos.db"));
		expect(db.select().from(logs).all().length).toBeGreaterThanOrEqual(before);
		db.$client.close();
	});
});

describe("first admin", () => {
	test("is created from environment variables, and ignored once an admin exists", async () => {
		const env = {
			DATA_DIR: join(dir.path, "data"),
			ADMIN_USERNAME: "Yannik",
			ADMIN_PASSWORD: "first-password",
		};
		const first = await startServer({ ...loadConfig(env), port: 0 }, MIGRATIONS_FOLDER);
		const admins = () => first.db.query.users.findMany().sync();
		expect(admins().map((u) => [u.username, u.isAdmin])).toEqual([["Yannik", true]]);
		await first.stop();

		const second = await startServer(
			{ ...loadConfig({ ...env, ADMIN_USERNAME: "someone-else" }), port: 0 },
			MIGRATIONS_FOLDER,
		);
		expect(
			second.db.query.users
				.findMany()
				.sync()
				.map((u) => u.username),
		).toEqual(["Yannik"]);
		const events = second.db
			.select()
			.from(logs)
			.all()
			.map((row) => row.event);
		expect(events).toContain("admin.bootstrap_ignored");
		await second.stop();
	});
});

describe("backups on a running server", () => {
	test("the admin downloads a backup and restores it", async () => {
		const env = {
			DATA_DIR: join(dir.path, "data"),
			ADMIN_USERNAME: "Yannik",
			ADMIN_PASSWORD: "first-password",
		};
		const server = await startServer({ ...loadConfig(env), port: 0 }, MIGRATIONS_FOLDER);
		try {
			const signIn = await fetch(new URL("/api/auth/sign-in", server.url), {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ username: "yannik", password: "first-password" }),
			});
			const cookie = signIn.headers.getSetCookie()[0]?.split(";")[0] ?? "";
			const backup = await fetch(new URL("/api/admin/backup", server.url), { headers: { cookie } });
			expect(backup.status).toBe(200);
			const restore = await fetch(new URL("/api/admin/restore", server.url), {
				method: "POST",
				headers: { cookie, "content-type": "application/gzip" },
				body: await backup.arrayBuffer(),
			});
			expect(restore.status).toBe(204);
		} finally {
			await server.stop();
		}
	});
});
