import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
	createResetLinkResponseSchema,
	errorResponseSchema,
	listUsersResponseSchema,
	logPageSchema,
	PASSWORD_RESET_TTL_MS,
	resetCheckResponseSchema,
} from "@arathos/shared";
import { eq } from "drizzle-orm";
import { schemaVersion } from "../admin/backup.ts";
import { openDatabase } from "../db/client.ts";
import { runMigrations } from "../db/migrate.ts";
import { authSessions, logs, users } from "../db/schema.ts";
import {
	adminCookie,
	createTestApp,
	createUser,
	jsonRequest,
	MIGRATIONS_FOLDER,
	signIn,
	type TestApp,
	tempDir,
} from "../test-utils.ts";

let t: TestApp;
let admin: string;
beforeEach(async () => {
	t = createTestApp();
	admin = await adminCookie(t);
});
afterEach(() => t.cleanup());

const request = (path: string, init?: RequestInit) => t.app.request(path, init);
const asAdmin = (method: string, path: string, body?: unknown) =>
	request(path, jsonRequest(method, body, admin));

async function expectError(response: Response, status: number, code: string) {
	expect(response.status).toBe(status);
	expect(errorResponseSchema.parse(await response.json()).error.code).toBe(code as never);
}

describe("admin pages are for the admin only", () => {
	test.each([
		["GET", "/api/admin/users"],
		["POST", "/api/admin/users/x/disable"],
		["POST", "/api/admin/users/x/enable"],
		["POST", "/api/admin/users/x/reset-link"],
		["GET", "/api/admin/logs"],
		["GET", "/api/admin/backup"],
		["POST", "/api/admin/restore"],
	])("%s %s", async (method, path) => {
		const { cookie } = await createUser(t, "player");
		await expectError(
			await request(path, jsonRequest(method, undefined, cookie)),
			403,
			"common.forbidden",
		);
		await expectError(await request(path, { method }), 401, "auth.unauthenticated");
	});
});

describe("users", () => {
	test("are listed with created date, last sign-in and status", async () => {
		await createUser(t, "mira");
		const response = await asAdmin("GET", "/api/admin/users");
		const { users: listed } = listUsersResponseSchema.parse(await response.json());
		expect(listed.map((u) => [u.username, u.isAdmin, u.disabledAt])).toEqual([
			["admin", true, null],
			["mira", false, null],
		]);
		expect(listed[0]?.lastSignInAt).toBeNumber();
	});

	test("disabling ends every session and refuses sign-in; re-enabling restores it", async () => {
		const { user, cookie } = await createUser(t, "mira");
		expect((await asAdmin("POST", `/api/admin/users/${user.id}/disable`)).status).toBe(204);

		expect((await request("/api/auth/me", jsonRequest("GET", undefined, cookie))).status).toBe(401);
		expect(
			t.db.select().from(authSessions).where(eq(authSessions.userId, user.id)).all(),
		).toHaveLength(0);
		await expectError(
			await request(
				"/api/auth/sign-in",
				jsonRequest("POST", { username: "mira", password: "player-password" }),
			),
			401,
			"auth.invalid_credentials",
		);
		const listed = listUsersResponseSchema.parse(
			await (await asAdmin("GET", "/api/admin/users")).json(),
		);
		expect(listed.users.find((u) => u.id === user.id)?.disabledAt).toBeNumber();

		expect((await asAdmin("POST", `/api/admin/users/${user.id}/disable`)).status).toBe(204);
		expect((await asAdmin("POST", `/api/admin/users/${user.id}/enable`)).status).toBe(204);
		await signIn(t, "mira", "player-password");
	});

	test("disabling keeps the account and its data", async () => {
		const { user } = await createUser(t, "mira");
		await asAdmin("POST", `/api/admin/users/${user.id}/disable`);
		expect(t.db.select().from(users).where(eq(users.id, user.id)).get()?.username).toBe("mira");
	});

	test("an admin account can't be disabled", async () => {
		const self = t.db.select().from(users).where(eq(users.isAdmin, true)).get();
		await expectError(
			await asAdmin("POST", `/api/admin/users/${self?.id}/disable`),
			409,
			"admin.cannot_disable_admin",
		);
	});

	test("unknown users are 404s", async () => {
		await expectError(
			await asAdmin("POST", "/api/admin/users/nobody/disable"),
			404,
			"common.not_found",
		);
		await expectError(
			await asAdmin("POST", "/api/admin/users/nobody/enable"),
			404,
			"common.not_found",
		);
		await expectError(
			await asAdmin("POST", "/api/admin/users/nobody/reset-link"),
			404,
			"common.not_found",
		);
	});
});

describe("password-reset links", () => {
	async function resetLink(userId: string) {
		const response = await asAdmin("POST", `/api/admin/users/${userId}/reset-link`);
		expect(response.status).toBe(201);
		return createResetLinkResponseSchema.parse(await response.json());
	}
	const use = (token: string, password: string) =>
		request(`/api/password-resets/${token}`, jsonRequest("POST", { password }));

	test("set a new password once and end every session; valid 24 hours", async () => {
		const { user, cookie } = await createUser(t, "mira");
		const { token, expiresAt } = await resetLink(user.id);
		expect(expiresAt - t.clock.now).toBe(PASSWORD_RESET_TTL_MS);

		const check = resetCheckResponseSchema.parse(
			await (await request(`/api/password-resets/${token}`)).json(),
		);
		expect(check).toEqual({ username: "mira", expiresAt });

		expect((await use(token, "brand-new-password")).status).toBe(204);
		expect((await request("/api/auth/me", jsonRequest("GET", undefined, cookie))).status).toBe(401);
		await signIn(t, "mira", "brand-new-password");
		await expectError(
			await request(
				"/api/auth/sign-in",
				jsonRequest("POST", { username: "mira", password: "player-password" }),
			),
			401,
			"auth.invalid_credentials",
		);

		await expectError(await use(token, "another-password"), 410, "reset.used");
		await expectError(await request(`/api/password-resets/${token}`), 410, "reset.used");
	});

	test("expire after 24 hours", async () => {
		const { user } = await createUser(t, "mira");
		const { token } = await resetLink(user.id);
		t.clock.now += PASSWORD_RESET_TTL_MS;
		await expectError(await use(token, "brand-new-password"), 410, "reset.expired");
	});

	test("a new link cancels the user's older one", async () => {
		const { user } = await createUser(t, "mira");
		const first = await resetLink(user.id);
		await resetLink(user.id);
		await expectError(await use(first.token, "brand-new-password"), 404, "reset.not_found");
	});

	test("enforce the password rules", async () => {
		const { user } = await createUser(t, "mira");
		const { token } = await resetLink(user.id);
		await expectError(await use(token, "short"), 400, "common.validation_failed");
	});

	test("guessing tokens is rate-limited per IP, and tokens never reach the logs", async () => {
		const ip = { "x-forwarded-for": "203.0.113.5" };
		for (let i = 0; i < 20; i++) {
			await expectError(
				await request(`/api/password-resets/guess-${i}`, { headers: ip }),
				404,
				"reset.not_found",
			);
		}
		await expectError(
			await request("/api/password-resets/guess-x", { headers: ip }),
			429,
			"common.rate_limited",
		);
		expect(JSON.stringify(t.out.lines)).not.toContain("guess-1");
		expect(t.out.lines.some((l) => l["path"] === "/api/password-resets/:token")).toBe(true);
	});

	test("a link used meanwhile can't be used twice", async () => {
		const { user } = await createUser(t, "mira");
		const { token } = await resetLink(user.id);
		const results = await Promise.all([
			use(token, "first-new-password"),
			use(token, "second-new-password"),
		]);
		expect(results.map((r) => r.status).sort()).toEqual([204, 410]);
	});
});

describe("log viewer", () => {
	const page = async (query = "") =>
		logPageSchema.parse(await (await asAdmin("GET", `/api/admin/logs${query}`)).json());

	test("shows the newest entries first, with usernames", async () => {
		const { user, cookie } = await createUser(t, "mira");
		await request(
			"/api/auth/me",
			jsonRequest("GET", undefined, cookie, { "x-correlation-id": "mira-corr-01" }),
		);
		const { entries } = await page();
		expect(entries[0]?.event).toBe("http.request");
		expect(entries.find((e) => e.correlationId === "mira-corr-01")).toMatchObject({
			userId: user.id,
			username: "mira",
		});
		expect(entries.map((e) => e.id)).toEqual([...entries.map((e) => e.id)].sort((a, b) => b - a));
	});

	test("filters by user, session, correlation ID, level and time", async () => {
		const { user, cookie } = await createUser(t, "mira");
		await request(
			"/api/auth/me",
			jsonRequest("GET", undefined, cookie, { "x-correlation-id": "mira-corr-02" }),
		);
		const byUser = await page(`?userId=${user.id}`);
		expect(byUser.entries.length).toBeGreaterThan(0);
		expect(byUser.entries.every((e) => e.userId === user.id)).toBe(true);

		const sessionId = byUser.entries.find((e) => e.sessionId !== null)?.sessionId ?? "";
		const bySession = await page(`?sessionId=${sessionId.slice(0, 8)}`);
		expect(bySession.entries.every((e) => e.sessionId?.startsWith(sessionId.slice(0, 8)))).toBe(
			true,
		);

		const byCorrelation = await page("?correlationId=mira-corr-02");
		expect(byCorrelation.entries.map((e) => e.event)).toEqual(["http.request"]);

		t.db.insert(logs).values({ ts: 5, level: "error", source: "client", event: "app.boom" }).run();
		expect((await page("?level=error")).entries.map((e) => e.event)).toEqual(["app.boom"]);
		expect((await page("?from=1&to=10")).entries.map((e) => e.event)).toEqual(["app.boom"]);
	});

	test("pages through older entries", async () => {
		for (let i = 0; i < 5; i++) {
			t.db
				.insert(logs)
				.values({ ts: i, level: "info", source: "server", event: `e.n${i}` })
				.run();
		}
		const first = await page("?limit=2&level=info&to=10");
		expect(first.entries.map((e) => e.event)).toEqual(["e.n4", "e.n3"]);
		const second = await page(`?limit=2&level=info&to=10&before=${first.nextBefore}`);
		expect(second.entries.map((e) => e.event)).toEqual(["e.n2", "e.n1"]);
		const last = await page(`?limit=2&level=info&to=10&before=${second.nextBefore}`);
		expect(last).toMatchObject({ nextBefore: null });
		expect(last.entries.map((e) => e.event)).toEqual(["e.n0"]);
	});

	test("rejects bad filters", async () => {
		await expectError(
			await asAdmin("GET", "/api/admin/logs?limit=1000"),
			400,
			"common.validation_failed",
		);
	});
});

describe("backups", () => {
	async function download() {
		const response = await asAdmin("GET", "/api/admin/backup");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/gzip");
		expect(response.headers.get("content-disposition")).toMatch(
			/attachment; filename="arathos-backup-.+\.tar\.gz"/,
		);
		return new Uint8Array(await response.arrayBuffer());
	}
	const restore = (bytes: Uint8Array | string) =>
		request("/api/admin/restore", {
			method: "POST",
			headers: { cookie: admin, "content-type": "application/gzip" },
			body: bytes,
		});

	test("hold a manifest, a consistent database snapshot and the assets", async () => {
		mkdirSync(join(t.dataDir, "assets", "ab"), { recursive: true });
		writeFileSync(join(t.dataDir, "assets", "ab", "abc123.png"), "image bytes");
		const files = await new Bun.Archive(await download()).files();
		const names = [...files.keys()].map((n) => n.replace(/^\.\//, "")).sort();
		expect(names).toEqual(["arathos.db", "assets/ab/abc123.png", "manifest.json"]);

		const manifestFile = files.get("manifest.json") ?? files.get("./manifest.json");
		const manifest = JSON.parse((await manifestFile?.text()) ?? "{}");
		expect(manifest).toMatchObject({
			format: "arathos-backup",
			formatVersion: 1,
			appVersion: "1.2.3",
			schemaVersion: schemaVersion(t.db),
		});
		expect(readdirSync(t.dataDir).some((n) => n.startsWith(".backup-"))).toBe(false);
	});

	test("restore replaces the data, keeps the logs and signs everyone out", async () => {
		mkdirSync(join(t.dataDir, "assets"), { recursive: true });
		writeFileSync(join(t.dataDir, "assets", "kept.png"), "from the backup");
		const backup = await download();

		await createUser(t, "after-backup");
		writeFileSync(join(t.dataDir, "assets", "new.png"), "added later");
		t.db
			.insert(logs)
			.values({ ts: 1, level: "info", source: "server", event: "before.restore" })
			.run();

		expect((await restore(backup)).status).toBe(204);
		const names = t.db
			.select()
			.from(users)
			.all()
			.map((u) => u.username);
		expect(names).toEqual(["admin"]);
		expect(t.db.select().from(authSessions).all()).toHaveLength(0);
		expect((await asAdmin("GET", "/api/auth/me")).status).toBe(401);
		expect(
			t.db
				.select()
				.from(logs)
				.all()
				.some((l) => l.event === "before.restore"),
		).toBe(true);
		expect(readFileSync(join(t.dataDir, "assets", "kept.png"), "utf8")).toBe("from the backup");
		expect(existsSync(join(t.dataDir, "assets", "new.png"))).toBe(false);
		await signIn(t, "admin", "admin-password");
	});

	test("an older backup is migrated forward on restore", async () => {
		const old = tempDir();
		const folder = join(old.path, "migrations");
		cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
		const journalPath = join(folder, "meta", "_journal.json");
		const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: unknown[] };
		journal.entries = journal.entries.slice(0, 2);
		writeFileSync(journalPath, JSON.stringify(journal));

		const oldDb = openDatabase(join(old.path, "old.db"));
		runMigrations(oldDb, folder);
		oldDb.$client.run(
			"INSERT INTO users (id, username, username_key, password_hash, is_admin, created_at) VALUES ('u-old', 'oldadmin', 'oldadmin', ?, 1, 1)",
			[await Bun.password.hash("old-password-1", { algorithm: "argon2id" })],
		);
		oldDb.$client.exec("PRAGMA wal_checkpoint(TRUNCATE)");
		oldDb.$client.close();
		const archive = await new Bun.Archive(
			{
				"manifest.json": JSON.stringify({
					format: "arathos-backup",
					formatVersion: 1,
					appVersion: "0.1.0",
					schemaVersion: 2,
					createdAt: 1,
				}),
				"arathos.db": await Bun.file(join(old.path, "old.db")).bytes(),
			},
			{ compress: "gzip" },
		).bytes();

		expect((await restore(archive)).status).toBe(204);
		expect(
			t.db
				.select()
				.from(users)
				.all()
				.map((u) => u.username),
		).toEqual(["oldadmin"]);
		await signIn(t, "oldadmin", "old-password-1");
		old.cleanup();
	});

	test.each([
		["random bytes", () => new Uint8Array([1, 2, 3, 4])],
		["no manifest", () => new Bun.Archive({ "arathos.db": "x" }, { compress: "gzip" }).bytes()],
		[
			"a broken database",
			() =>
				new Bun.Archive(
					{
						"manifest.json": JSON.stringify({
							format: "arathos-backup",
							formatVersion: 1,
							appVersion: "x",
							schemaVersion: 1,
							createdAt: 1,
						}),
						"arathos.db": "not a database",
					},
					{ compress: "gzip" },
				).bytes(),
		],
		[
			"a file outside the archive's folder",
			() =>
				new Bun.Archive(
					{
						"manifest.json": JSON.stringify({
							format: "arathos-backup",
							formatVersion: 1,
							appVersion: "x",
							schemaVersion: 1,
							createdAt: 1,
						}),
						"arathos.db": "x",
						"../escape.txt": "x",
					},
					{ compress: "gzip" },
				).bytes(),
		],
		[
			"a manifest that isn't JSON",
			() =>
				new Bun.Archive({ "manifest.json": "{", "arathos.db": "x" }, { compress: "gzip" }).bytes(),
		],
	])("an archive with %s is refused and nothing changes", async (_, make) => {
		await createUser(t, "mira");
		await expectError(await restore(await make()), 400, "backup.invalid");
		expect(t.db.select().from(users).all()).toHaveLength(2);
		expect((await asAdmin("GET", "/api/auth/me")).status).toBe(200);
		expect(readdirSync(t.dataDir).some((n) => n.startsWith(".restore-"))).toBe(false);
	});

	test("a backup from a newer version is refused", async () => {
		const archive = await new Bun.Archive(
			{
				"manifest.json": JSON.stringify({
					format: "arathos-backup",
					formatVersion: 1,
					appVersion: "9",
					schemaVersion: 999,
					createdAt: 1,
				}),
				"arathos.db": "x",
			},
			{ compress: "gzip" },
		).bytes();
		await expectError(await restore(archive), 400, "backup.too_new");
	});

	test("restore is refused while a session is live", async () => {
		const backup = await download();
		t.live.running = true;
		await expectError(await restore(backup), 409, "backup.session_live");
	});
});
