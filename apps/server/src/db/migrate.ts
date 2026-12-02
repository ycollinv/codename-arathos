import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import type { Db } from "./client.ts";

/**
 * Applies every pending migration at start-up (story E11.3). Migrations are
 * forward-only and run in one transaction: if any fails, all are rolled back, the
 * error is thrown, and start-up stops with the data untouched.
 */
export function runMigrations(db: Db, migrationsFolder: string): void {
	migrate(db, { migrationsFolder });
}
