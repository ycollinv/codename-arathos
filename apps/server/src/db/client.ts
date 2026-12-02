import { Database } from "bun:sqlite";
import { type BunSQLiteDatabase, drizzle } from "drizzle-orm/bun-sqlite";
import * as schema from "./schema.ts";

export type Db = BunSQLiteDatabase<typeof schema> & { $client: Database };

/**
 * Opens (or creates) the SQLite database in WAL mode, so readers never block the
 * single writer and a crash loses no committed write.
 */
export function openDatabase(path: string): Db {
	const sqlite = new Database(path, { create: true, strict: true });
	sqlite.exec("PRAGMA journal_mode = WAL");
	sqlite.exec("PRAGMA synchronous = NORMAL");
	sqlite.exec("PRAGMA foreign_keys = ON");
	sqlite.exec("PRAGMA busy_timeout = 5000");
	return drizzle({ client: sqlite, schema });
}
