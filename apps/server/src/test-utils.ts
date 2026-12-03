import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Hono } from "hono";
import { websocket } from "hono/bun";
import type { DestinationStream } from "pino";
import { UserAdmin } from "./admin/users.ts";
import { createRateLimiters, type RateLimiters } from "./auth/rate-limit.ts";
import { AuthService } from "./auth/service.ts";
import { MemberService } from "./campaigns/members.ts";
import { CampaignService } from "./campaigns/service.ts";
import { type Db, openDatabase } from "./db/client.ts";
import { runMigrations } from "./db/migrate.ts";
import { createApp } from "./http/app.ts";
import { type AppEnv, SESSION_COOKIE_PREFIX, sessionCookieName } from "./http/session.ts";
import { createLogger } from "./logging/logger.ts";
import { sqliteLogStream } from "./logging/sqlite-stream.ts";
import { RealtimeHub } from "./realtime/hub.ts";
import { registerCoreTopics } from "./realtime/topics.ts";
import { SessionService } from "./sessions/service.ts";
import { registerWidgetCommands } from "./widgets/commands.ts";
import { WidgetService } from "./widgets/service.ts";
import { registerWikiCommands } from "./wiki/commands.ts";
import { WikiImages } from "./wiki/images.ts";
import { SectionLocks } from "./wiki/locks.ts";
import { PageService } from "./wiki/pages.ts";

export const MIGRATIONS_FOLDER = resolve(import.meta.dir, "../drizzle");

/** A fresh temporary directory, removed (best effort) by the returned cleanup function. */
export function tempDir(prefix = "arathos-test-"): { path: string; cleanup: () => void } {
	const path = mkdtempSync(join(tmpdir(), prefix));
	return {
		path,
		cleanup: () => {
			// Bun closes a SQLite file only once its cached statements are garbage collected,
			// and Windows refuses to delete a file that is still open.
			Bun.gc(true);
			try {
				rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
			} catch {
				// Still locked on Windows: the folder is in the OS temp directory, which is cleaned.
			}
		},
	};
}

/** A pino destination that keeps every line, parsed, for assertions. */
export function memoryStream(): DestinationStream & { lines: Record<string, unknown>[] } {
	const lines: Record<string, unknown>[] = [];
	return {
		lines,
		write(line: string) {
			lines.push(JSON.parse(line) as Record<string, unknown>);
		},
	};
}

export interface TestApp {
	app: Hono<AppEnv>;
	db: Db;
	auth: AuthService;
	limiters: RateLimiters;
	users: UserAdmin;
	campaigns: CampaignService;
	members: MemberService;
	realtime: RealtimeHub;
	pages: PageService;
	locks: SectionLocks;
	images: WikiImages;
	sessions: SessionService;
	widgets: WidgetService;
	/** Fires the lock-release timers a test scheduled (they never fire on their own). */
	timers: { pending: Map<number, () => void>; runAll(): void };
	/** The data folder (database and assets). */
	dataDir: string;
	/** Set to true to simulate a live session. */
	live: { running: boolean };
	/** Every log line, parsed. */
	out: ReturnType<typeof memoryStream>;
	/** The clock the app reads; move it forward to expire things. */
	clock: { now: number };
	cleanup(): void;
}

/** The whole app on a fresh migrated database, with a controllable clock. */
export function createTestApp(
	options: { webDistDir?: string; trustProxy?: boolean } = {},
): TestApp {
	const dir = tempDir();
	const db = openDatabase(join(dir.path, "test.db"));
	runMigrations(db, MIGRATIONS_FOLDER);
	const out = memoryStream();
	const logger = createLogger({ level: "info", destinations: [out, sqliteLogStream(db)] });
	const clock = { now: Date.now() };
	const now = () => clock.now;
	const realtime = new RealtimeHub({ db, logger, now });
	const auth = new AuthService({ db, logger, now, realtime });
	const limiters = createRateLimiters(now);
	const users = new UserAdmin({ db, logger, now, realtime });
	// Sessions need campaigns, and campaigns ask sessions whether they are live.
	let sessions: SessionService | undefined;
	const campaigns = new CampaignService({
		db,
		logger,
		now,
		realtime,
		isLive: (id) => sessions?.isLive(id) ?? false,
	});
	const members = new MemberService({ db, logger, campaigns, now, realtime });
	const pages = new PageService({ db, logger, campaigns, now, realtime });
	registerCoreTopics(realtime, { campaigns, members });
	const pending = new Map<number, () => void>();
	let nextTimer = 0;
	const timers = {
		pending,
		runAll() {
			for (const [id, run] of [...pending]) {
				pending.delete(id);
				run();
			}
		},
	};
	const locks = new SectionLocks({
		db,
		logger,
		pages,
		now,
		setTimer: (run) => {
			nextTimer += 1;
			pending.set(nextTimer, run);
			return nextTimer as unknown as ReturnType<typeof setTimeout>;
		},
		clearTimer: (timer) => void pending.delete(timer as unknown as number),
	});
	registerWikiCommands(realtime, locks);
	const images = new WikiImages({ db, logger, pages, dataDir: dir.path, now });
	let codes = 0;
	sessions = new SessionService({
		db,
		logger,
		campaigns,
		realtime,
		now,
		// Predictable codes: AAAAAA, then BAAAAA, CAAAAA…
		randomInt: (max) => (codes++ % 6 === 0 ? Math.floor(codes / 6) % max : 0),
	});
	const widgets = new WidgetService({
		db,
		logger,
		campaigns,
		realtime,
		now,
		isAtTable: (id, userId) => sessions?.isAtTable(id, userId) ?? false,
		onDisplayChange: (id) => sessions?.refreshDisplays(id),
		pages,
		liveCode: (id) => sessions?.codeOf(id) ?? null,
	});
	sessions.setDisplayContent((id) => widgets.displayView(id));
	pages.setPageWatcher((pageId) => widgets.pageChanged(pageId));
	registerWidgetCommands(realtime, widgets);
	const live = { running: false };
	const app = createApp({
		db,
		users,
		campaigns,
		members,
		realtime,
		pages,
		locks,
		images,
		sessions,
		widgets,
		dataDir: dir.path,
		migrationsFolder: MIGRATIONS_FOLDER,
		isAnySessionLive: () => live.running || (sessions?.isAnyLive() ?? false),
		logger,
		version: "1.2.3",
		auth,
		limiters,
		trustProxy: options.trustProxy ?? true,
		...(options.webDistDir === undefined ? {} : { webDistDir: options.webDistDir }),
	});
	return {
		app,
		db,
		auth,
		limiters,
		users,
		campaigns,
		members,
		realtime,
		pages,
		locks,
		images,
		sessions,
		widgets,
		timers,
		dataDir: dir.path,
		live,
		out,
		clock,
		cleanup() {
			db.$client.close();
			dir.cleanup();
		},
	};
}

/** The `name=value` part of the (first) session cookie a response sets, or undefined. */
export function sessionCookie(response: Response): string | undefined {
	const header = response.headers
		.getSetCookie()
		.find((cookie) => cookie.startsWith(SESSION_COOKIE_PREFIX) && !cookie.includes("Max-Age=0"));
	return header?.split(";")[0];
}

/** Creates the admin (once) and a signed-in cookie for it. */
export async function adminCookie(t: TestApp, password = "admin-password"): Promise<string> {
	await t.auth.bootstrapAdmin("admin", password);
	return signIn(t, "admin", password);
}

/** Creates a regular user through an invite and returns its signed-in cookie. */
export async function createUser(t: TestApp, username: string, password = "player-password") {
	await t.auth.bootstrapAdmin("admin", "admin-password");
	const admin = t.db.query.users.findFirst({ where: (u, { eq }) => eq(u.isAdmin, true) }).sync();
	if (admin === undefined) throw new Error("no admin");
	const { token } = t.auth.createInvite(admin.id);
	const result = await t.auth.acceptInvite(token, username, password);
	return { user: result.user, cookie: `${sessionCookieName(result.user.id)}=${result.token}` };
}

export async function signIn(t: TestApp, username: string, password: string): Promise<string> {
	const response = await t.app.request("/api/auth/sign-in", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ username, password }),
	});
	const cookie = sessionCookie(response);
	if (cookie === undefined) throw new Error(`sign-in failed with ${response.status}`);
	return cookie;
}

/** A JSON request with optional cookie and extra headers. */
export function jsonRequest(
	method: string,
	body?: unknown,
	cookie?: string,
	headers: Record<string, string> = {},
): RequestInit {
	return {
		method,
		headers: {
			...(body === undefined ? {} : { "content-type": "application/json" }),
			...(cookie === undefined ? {} : { cookie }),
			...headers,
		},
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	};
}

/** Serves the test app on a free port, WebSockets included, for tests that need a socket. */
export function serveTestApp(t: TestApp): { url: URL; stop(): Promise<void> } {
	const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: t.app.fetch, websocket });
	return { url: server.url, stop: () => server.stop(true) };
}
