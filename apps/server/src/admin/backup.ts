import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { z } from "zod";
import { type Db, openDatabase } from "../db/client.ts";
import { runMigrations } from "../db/migrate.ts";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../logging/logger.ts";

/**
 * Backups (stories E1.5, E1.6, ADR 0016): one .tar.gz holding `manifest.json`, a
 * consistent SQLite snapshot (`arathos.db`) and the assets folder (`assets/…`).
 */
export const BACKUP_FORMAT = "arathos-backup";
export const BACKUP_FORMAT_VERSION = 1;
const DATABASE_ENTRY = "arathos.db";
const MANIFEST_ENTRY = "manifest.json";
const ASSETS_DIR = "assets";

const manifestSchema = z.object({
	format: z.literal(BACKUP_FORMAT),
	formatVersion: z.literal(BACKUP_FORMAT_VERSION),
	appVersion: z.string(),
	/** How many migrations the snapshot's database has applied. */
	schemaVersion: z.number().int().nonnegative(),
	createdAt: z.number().int(),
});
export type BackupManifest = z.infer<typeof manifestSchema>;

/** Tables a restore leaves alone: the migration record, and the logs (ADR 0016). */
const KEPT_TABLES = new Set(["__drizzle_migrations", "logs", "sqlite_sequence"]);

/** How many migrations a database has applied. */
export function schemaVersion(db: Db): number {
	const row = db.$client
		.query<{ n: number }, []>("SELECT count(*) AS n FROM __drizzle_migrations")
		.get();
	return row?.n ?? 0;
}

function assetFiles(dataDir: string): string[] {
	const root = join(dataDir, ASSETS_DIR);
	if (!existsSync(root)) return [];
	return readdirSync(root, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => join(entry.parentPath, entry.name));
}

export interface BackupDeps {
	db: Db;
	dataDir: string;
	appVersion: string;
	logger: Logger;
	now?: () => number;
}

/**
 * A backup archive. `VACUUM INTO` takes a consistent snapshot inside one read
 * transaction: in WAL mode, writers carry on while it runs.
 */
export async function createBackup(
	deps: BackupDeps,
): Promise<{ bytes: Uint8Array; manifest: BackupManifest }> {
	const snapshot = join(deps.dataDir, `.backup-${crypto.randomUUID()}.db`);
	try {
		deps.db.$client.run("VACUUM INTO ?", [snapshot]);
		const manifest: BackupManifest = {
			format: BACKUP_FORMAT,
			formatVersion: BACKUP_FORMAT_VERSION,
			appVersion: deps.appVersion,
			schemaVersion: schemaVersion(deps.db),
			createdAt: (deps.now ?? Date.now)(),
		};
		// Bun.Archive needs the bytes themselves: it reads a Bun.file() handle as empty.
		const files: Record<string, string | Uint8Array> = {
			[MANIFEST_ENTRY]: JSON.stringify(manifest, null, 2),
			[DATABASE_ENTRY]: await Bun.file(snapshot).bytes(),
		};
		for (const path of assetFiles(deps.dataDir)) {
			files[
				`${ASSETS_DIR}/${relative(join(deps.dataDir, ASSETS_DIR), path).split(sep).join("/")}`
			] = await Bun.file(path).bytes();
		}
		const bytes = await new Bun.Archive(files, { compress: "gzip" }).bytes();
		deps.logger.info(
			{ bytes: bytes.length, assets: Object.keys(files).length - 2 },
			"admin.backup_created",
		);
		return { bytes, manifest };
	} finally {
		rmSync(snapshot, { force: true });
	}
}

interface ParsedBackup {
	manifest: BackupManifest;
	database: Uint8Array;
	assets: Map<string, Uint8Array>;
}

/** An entry name that stays inside the archive's folder. */
function isSafeName(name: string): boolean {
	return (
		name !== "" &&
		!name.startsWith("/") &&
		!name.includes("\\") &&
		!/^[A-Za-z]:/.test(name) &&
		!name.split("/").some((part) => part === ".." || part === "")
	);
}

/** Reads and checks an uploaded archive; nothing on disk changes. */
export async function readBackup(
	bytes: Uint8Array,
	currentSchemaVersion: number,
): Promise<ParsedBackup> {
	let files: Map<string, File>;
	try {
		files = await new Bun.Archive(bytes).files();
	} catch {
		throw new AppError("backup.invalid");
	}

	const names = [...files.keys()].map((name) => name.replace(/^\.\//, "").replace(/\/$/, ""));
	if (!names.every(isSafeName)) throw new AppError("backup.invalid");

	const entry = (name: string) => files.get(name) ?? files.get(`./${name}`);
	const manifestFile = entry(MANIFEST_ENTRY);
	const databaseFile = entry(DATABASE_ENTRY);
	if (manifestFile === undefined || databaseFile === undefined)
		throw new AppError("backup.invalid");

	let manifestJson: unknown;
	try {
		manifestJson = JSON.parse(await manifestFile.text());
	} catch {
		throw new AppError("backup.invalid");
	}
	const manifest = manifestSchema.safeParse(manifestJson);
	if (!manifest.success) throw new AppError("backup.invalid");
	if (manifest.data.schemaVersion > currentSchemaVersion) throw new AppError("backup.too_new");

	const assets = new Map<string, Uint8Array>();
	for (const [name, file] of files) {
		const clean = name.replace(/^\.\//, "");
		if (clean.startsWith(`${ASSETS_DIR}/`) && clean.length > ASSETS_DIR.length + 1) {
			assets.set(clean.slice(ASSETS_DIR.length + 1), new Uint8Array(await file.arrayBuffer()));
		}
	}
	return {
		manifest: manifest.data,
		database: new Uint8Array(await databaseFile.arrayBuffer()),
		assets,
	};
}

export interface RestoreDeps extends BackupDeps {
	migrationsFolder: string;
	/** Restores are refused while a live session runs (story E1.6). */
	isAnySessionLive: () => boolean;
}

function tableNames(db: Db, schema: "main" | "src"): string[] {
	const rows = db.$client
		.query<{ name: string; sql: string | null }, []>(
			`SELECT name, sql FROM ${schema}.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
		)
		.all();
	// Virtual tables (the FTS5 search index) are copied through their own interface; the
	// shadow tables SQLite keeps behind them (search_index_data, …) are left to it.
	const virtual = rows
		.filter((row) => row.sql?.toUpperCase().startsWith("CREATE VIRTUAL TABLE") ?? false)
		.map((row) => row.name);
	return rows
		.map((row) => row.name)
		.filter((name) => !KEPT_TABLES.has(name))
		.filter((name) => !virtual.some((table) => name.startsWith(`${table}_`)));
}

function columns(db: Db, table: string): string[] {
	return db.$client
		.query<{ name: string }, []>(
			`SELECT name FROM pragma_table_info('${table.replaceAll("'", "''")}')`,
		)
		.all()
		.map((row) => `"${row.name.replaceAll('"', '""')}"`);
}

/**
 * Replaces all data with a backup's (story E1.6). The archive is checked first, and the
 * snapshot is migrated forward in a separate file; only then are the live tables replaced,
 * in one transaction. Every sign-in session ends. Logs are kept (ADR 0016).
 */
export async function restoreBackup(deps: RestoreDeps, bytes: Uint8Array): Promise<BackupManifest> {
	if (deps.isAnySessionLive()) throw new AppError("backup.session_live");
	const backup = await readBackup(bytes, schemaVersion(deps.db));

	const staged = join(deps.dataDir, `.restore-${crypto.randomUUID()}.db`);
	const stagedAssets = join(deps.dataDir, `.restore-assets-${crypto.randomUUID()}`);
	try {
		await Bun.write(staged, backup.database);
		let source: Db;
		try {
			source = openDatabase(staged);
			const check = source.$client
				.query<{ integrity_check: string }, []>("PRAGMA integrity_check")
				.get();
			if (check?.integrity_check !== "ok") throw new Error("integrity");
			runMigrations(source, deps.migrationsFolder);
			source.$client.exec("PRAGMA wal_checkpoint(TRUNCATE)");
			source.$client.close();
		} catch {
			throw new AppError("backup.invalid");
		}

		for (const [name, data] of backup.assets) {
			const target = join(stagedAssets, ...name.split("/"));
			mkdirSync(join(target, ".."), { recursive: true });
			await Bun.write(target, data);
		}

		const live = deps.db.$client;
		live.exec("PRAGMA foreign_keys = OFF");
		live.run("ATTACH DATABASE ? AS src", [staged]);
		try {
			const sourceTables = new Set(tableNames(deps.db, "src"));
			live.transaction(() => {
				for (const table of tableNames(deps.db, "main")) {
					const quoted = `"${table.replaceAll('"', '""')}"`;
					live.run(`DELETE FROM main.${quoted}`);
					if (!sourceTables.has(table)) continue;
					const list = columns(deps.db, table).join(", ");
					live.run(`INSERT INTO main.${quoted} (${list}) SELECT ${list} FROM src.${quoted}`);
				}
				// Everyone signs in again after a restore.
				live.run("DELETE FROM main.auth_sessions");
			})();
		} finally {
			live.run("DETACH DATABASE src");
			live.exec("PRAGMA foreign_keys = ON");
		}

		const assetsDir = join(deps.dataDir, ASSETS_DIR);
		const previous = join(deps.dataDir, `.assets-before-restore-${crypto.randomUUID()}`);
		if (existsSync(assetsDir)) renameSync(assetsDir, previous);
		if (existsSync(stagedAssets)) renameSync(stagedAssets, assetsDir);
		rmSync(previous, { recursive: true, force: true });

		deps.logger.info(
			{
				backupAppVersion: backup.manifest.appVersion,
				backupSchemaVersion: backup.manifest.schemaVersion,
				assets: backup.assets.size,
			},
			"admin.backup_restored",
		);
		return backup.manifest;
	} finally {
		for (const path of [staged, `${staged}-wal`, `${staged}-shm`, stagedAssets]) {
			rmSync(path, { recursive: true, force: true });
		}
	}
}
