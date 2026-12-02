import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MIGRATIONS_FOLDER, tempDir } from "../test-utils.ts";
import { openDatabase } from "./client.ts";
import { runMigrations } from "./migrate.ts";
import { logs } from "./schema.ts";

let dir: ReturnType<typeof tempDir>;
beforeEach(() => {
	dir = tempDir();
});
afterEach(() => dir.cleanup());

function tableNames(db: ReturnType<typeof openDatabase>): string[] {
	return db.$client
		.query<{ name: string }, []>(
			"SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
		)
		.all()
		.map((row) => row.name);
}

describe("openDatabase", () => {
	test("uses WAL mode and enforces foreign keys", () => {
		const db = openDatabase(join(dir.path, "test.db"));
		expect(db.$client.query("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
		expect(db.$client.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
		db.$client.close();
	});
});

describe("runMigrations", () => {
	test("creates the schema on a new database", () => {
		const db = openDatabase(join(dir.path, "test.db"));
		runMigrations(db, MIGRATIONS_FOLDER);
		expect(tableNames(db)).toContain("logs");
		db.$client.close();
	});

	test("is safe to run again on every start", () => {
		const path = join(dir.path, "test.db");
		const first = openDatabase(path);
		runMigrations(first, MIGRATIONS_FOLDER);
		first.insert(logs).values({ ts: 1, level: "info", source: "server", event: "kept" }).run();
		first.$client.close();

		const second = openDatabase(path);
		runMigrations(second, MIGRATIONS_FOLDER);
		expect(second.select().from(logs).all()).toHaveLength(1);
		second.$client.close();
	});

	test("a failed migration stops and leaves the data untouched", () => {
		const path = join(dir.path, "test.db");
		const db = openDatabase(path);
		runMigrations(db, MIGRATIONS_FOLDER);
		db.insert(logs).values({ ts: 1, level: "info", source: "server", event: "kept" }).run();

		// A second migration whose first statement works and whose second fails.
		const folder = join(dir.path, "migrations");
		cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
		writeFileSync(
			join(folder, "0001_broken.sql"),
			"CREATE TABLE `half_done` (`id` integer);\n--> statement-breakpoint\nALTER TABLE `missing` ADD `x` integer;",
		);
		const journalPath = join(folder, "meta", "_journal.json");
		const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
			entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[];
		};
		const last = journal.entries.at(-1);
		if (last === undefined) throw new Error("the journal has no migrations");
		journal.entries.push({ ...last, idx: last.idx + 1, when: last.when + 1, tag: "0001_broken" });
		writeFileSync(journalPath, JSON.stringify(journal));

		expect(() => runMigrations(db, folder)).toThrow();
		expect(tableNames(db)).not.toContain("half_done");
		expect(db.select().from(logs).all()).toHaveLength(1);
		db.$client.close();
	});
});
