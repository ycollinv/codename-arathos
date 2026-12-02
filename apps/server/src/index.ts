import { resolve } from "node:path";
import { ConfigError, loadConfig } from "./config.ts";
import { startServer } from "./server.ts";

// Works from src/ in development and from dist/ once built.
const MIGRATIONS_FOLDER = resolve(import.meta.dir, "../drizzle");

let config: ReturnType<typeof loadConfig>;
try {
	config = loadConfig(process.env);
} catch (error) {
	if (error instanceof ConfigError) {
		console.error(
			JSON.stringify({ level: "fatal", event: "config.invalid", variables: error.variables }),
		);
		process.exit(1);
	}
	throw error;
}

let server: Awaited<ReturnType<typeof startServer>>;
try {
	server = await startServer(config, MIGRATIONS_FOLDER);
} catch {
	// Already logged as db.migration_failed; the data is untouched.
	process.exit(1);
}

// Ctrl+C stops cleanly; if that takes over 5 seconds, or Ctrl+C is pressed again, the
// process exits at once.
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.on(signal, () => {
		if (stopping) process.exit(1);
		stopping = true;
		setTimeout(() => process.exit(1), 5000).unref();
		void server.stop().then(() => process.exit(0));
	});
}
