import { resolve } from "node:path";
import { z } from "zod";

/**
 * Server configuration, read from environment variables only (story E11.1).
 * Every variable is optional; the defaults suit local development.
 */
const envSchema = z.object({
	HOST: z.string().min(1).default("0.0.0.0"),
	PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
	DATA_DIR: z.string().min(1).default("./data"),
	WEB_DIST_DIR: z.string().min(1).optional(),
	LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
	APP_VERSION: z.string().min(1).default("dev"),
});

export interface Config {
	host: string;
	port: number;
	/** Absolute path of the data volume: the SQLite database and, later, the assets folder. */
	dataDir: string;
	databasePath: string;
	/** Absolute path of the built web app, served for every non-API route. */
	webDistDir: string;
	logLevel: "debug" | "info" | "warn" | "error";
	version: string;
}

export class ConfigError extends Error {
	override name = "ConfigError";
	constructor(readonly variables: string[]) {
		super(`Invalid environment variables: ${variables.join(", ")}`);
	}
}

const DEFAULT_WEB_DIST_DIR = resolve(import.meta.dir, "../../web/dist");

export function loadConfig(env: Record<string, string | undefined>): Config {
	const parsed = envSchema.safeParse(env);
	if (!parsed.success) {
		throw new ConfigError([...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))]);
	}
	const values = parsed.data;
	const dataDir = resolve(values.DATA_DIR);
	return {
		host: values.HOST,
		port: values.PORT,
		dataDir,
		databasePath: resolve(dataDir, "arathos.db"),
		webDistDir: resolve(values.WEB_DIST_DIR ?? DEFAULT_WEB_DIST_DIR),
		logLevel: values.LOG_LEVEL,
		version: values.APP_VERSION,
	};
}
