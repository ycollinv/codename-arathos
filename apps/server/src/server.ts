import { mkdirSync } from "node:fs";
import { LOG_RETENTION_DAYS } from "@arathos/shared";
import type { Config } from "./config.ts";
import { type Db, openDatabase } from "./db/client.ts";
import { runMigrations } from "./db/migrate.ts";
import { createApp } from "./http/app.ts";
import { createLogger, errorFields, type Logger } from "./logging/logger.ts";
import { purgeOldLogs, sqliteLogStream } from "./logging/sqlite-stream.ts";

const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface StartedServer {
	url: URL;
	db: Db;
	logger: Logger;
	stop(): Promise<void>;
}

/**
 * Starts the server: opens the database, applies migrations (a failure stops
 * start-up with the data untouched), then serves HTTP.
 */
export function startServer(config: Config, migrationsFolder: string): StartedServer {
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
	const purge = () => {
		const removed = purgeOldLogs(db, Date.now(), LOG_RETENTION_DAYS);
		logger.info({ removed }, "logs.purged");
	};
	purge();
	const retention = setInterval(purge, RETENTION_INTERVAL_MS);
	retention.unref();

	const app = createApp({ logger, version: config.version, webDistDir: config.webDistDir });
	const server = Bun.serve({ hostname: config.host, port: config.port, fetch: app.fetch });
	logger.info({ port: server.port, version: config.version }, "server.started");

	return {
		url: server.url,
		db,
		logger,
		async stop() {
			clearInterval(retention);
			await server.stop();
			logger.info("server.stopped");
			logger.flush();
			db.$client.close();
		},
	};
}
