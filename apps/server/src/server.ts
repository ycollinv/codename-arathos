import { mkdirSync } from "node:fs";
import { IDLE_TIMEOUT_SECONDS, LOG_RETENTION_DAYS } from "@arathos/shared";
import { websocket } from "hono/bun";
import { UserAdmin } from "./admin/users.ts";
import { createRateLimiters } from "./auth/rate-limit.ts";
import { AuthService } from "./auth/service.ts";
import { MemberService } from "./campaigns/members.ts";
import { CampaignService } from "./campaigns/service.ts";
import type { Config } from "./config.ts";
import { type Db, openDatabase } from "./db/client.ts";
import { runMigrations } from "./db/migrate.ts";
import { createApp } from "./http/app.ts";
import { createLogger, errorFields, type Logger } from "./logging/logger.ts";
import { purgeOldLogs, sqliteLogStream } from "./logging/sqlite-stream.ts";
import { RealtimeHub } from "./realtime/hub.ts";
import { registerCoreTopics } from "./realtime/topics.ts";
import { SessionService } from "./sessions/service.ts";
import { registerWidgetCommands } from "./widgets/commands.ts";
import { WidgetService } from "./widgets/service.ts";
import { registerWikiCommands } from "./wiki/commands.ts";
import { WikiImages } from "./wiki/images.ts";
import { SectionLocks } from "./wiki/locks.ts";
import { PageService } from "./wiki/pages.ts";

const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface StartedServer {
	url: URL;
	db: Db;
	auth: AuthService;
	logger: Logger;
	stop(): Promise<void>;
}

/**
 * Starts the server: opens the database, applies migrations (a failure stops
 * start-up with the data untouched), creates the first admin if asked to, then serves HTTP.
 */
export async function startServer(
	config: Config,
	migrationsFolder: string,
): Promise<StartedServer> {
	const bootLogger = createLogger({ level: config.logLevel, destinations: [process.stdout] });

	mkdirSync(config.dataDir, { recursive: true });
	const db = openDatabase(config.databasePath);
	try {
		runMigrations(db, migrationsFolder);
	} catch (error) {
		bootLogger.fatal(errorFields(error), "db.migration_failed");
		db.$client.close();
		throw error;
	}

	const logger = createLogger({
		level: config.logLevel,
		destinations: [process.stdout, sqliteLogStream(db)],
	});
	const realtime = new RealtimeHub({ db, logger });
	const auth = new AuthService({ db, logger, realtime });
	if (config.bootstrapAdmin !== undefined) {
		const { username, password } = config.bootstrapAdmin;
		if ((await auth.bootstrapAdmin(username, password)) === "exists") {
			logger.info("admin.bootstrap_ignored");
		}
	}
	const limiters = createRateLimiters();
	// Sessions need campaigns, and campaigns ask sessions whether they are live.
	let sessions: SessionService | undefined;
	const campaigns = new CampaignService({
		db,
		logger,
		realtime,
		isLive: (id) => sessions?.isLive(id) ?? false,
	});
	const members = new MemberService({ db, logger, campaigns, realtime });
	registerCoreTopics(realtime, { campaigns, members });
	const pages = new PageService({ db, logger, campaigns, realtime });
	const locks = new SectionLocks({ db, logger, pages });
	registerWikiCommands(realtime, locks);
	const liveSessions = new SessionService({ db, logger, campaigns, realtime });
	sessions = liveSessions;
	const widgets = new WidgetService({
		db,
		logger,
		campaigns,
		realtime,
		isAtTable: liveSessions.isAtTable.bind(liveSessions),
		onDisplayChange: liveSessions.refreshDisplays.bind(liveSessions),
		pages,
		liveCode: liveSessions.codeOf.bind(liveSessions),
	});
	liveSessions.setDisplayContent(widgets.displayView.bind(widgets));
	pages.setPageWatcher(widgets.pageChanged.bind(widgets));
	registerWidgetCommands(realtime, widgets);

	const purge = () => {
		const removed = purgeOldLogs(db, Date.now(), LOG_RETENTION_DAYS);
		limiters.ip.prune();
		limiters.signInAccount.prune();
		logger.info({ removed, commands: realtime.purgeCommands() }, "logs.purged");
	};
	purge();
	const retention = setInterval(purge, RETENTION_INTERVAL_MS);
	retention.unref();

	const app = createApp({
		logger,
		version: config.version,
		webDistDir: config.webDistDir,
		auth,
		limiters,
		trustProxy: config.trustProxy,
		db,
		users: new UserAdmin({ db, logger, realtime }),
		campaigns,
		members,
		realtime,
		pages,
		locks,
		images: new WikiImages({ db, logger, pages, dataDir: config.dataDir }),
		sessions: liveSessions,
		widgets,
		dataDir: config.dataDir,
		migrationsFolder,
		isAnySessionLive: () => sessions?.isAnyLive() ?? false,
	});
	const server = Bun.serve({
		hostname: config.host,
		port: config.port,
		fetch: app.fetch,
		// Clients ping every 15 s; a socket silent for 45 s is dead (story E10.2).
		websocket: { ...websocket, idleTimeout: IDLE_TIMEOUT_SECONDS },
	});
	logger.info({ port: server.port, version: config.version }, "server.started");

	return {
		url: server.url,
		db,
		auth,
		logger,
		async stop() {
			clearInterval(retention);
			realtime.closeAll(1001);
			// Close keep-alive connections too (the browser and the Vite proxy hold some open).
			await server.stop(true);
			logger.info("server.stopped");
			logger.flush();
			db.$client.close();
		},
	};
}
