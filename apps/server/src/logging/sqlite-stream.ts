import { lt } from "drizzle-orm";
import type { DestinationStream } from "pino";
import type { Db } from "../db/client.ts";
import { type LogRow, logs } from "../db/schema.ts";

const LEVELS = new Set(["debug", "info", "warn", "error", "fatal"]);
const COLUMNS = new Set([
	"time",
	"level",
	"source",
	"userId",
	"sessionId",
	"correlationId",
	"event",
]);

/** Turns one pino JSON line into a row of the logs table; undefined if it isn't one. */
export function toLogRow(line: string): LogRow | undefined {
	let entry: Record<string, unknown>;
	try {
		entry = JSON.parse(line) as Record<string, unknown>;
	} catch {
		return undefined;
	}
	const { time, level, source, event } = entry;
	if (typeof time !== "number" || typeof level !== "string" || !LEVELS.has(level)) return undefined;
	if (typeof event !== "string" || event === "") return undefined;

	const meta = Object.fromEntries(Object.entries(entry).filter(([key]) => !COLUMNS.has(key)));
	const text = (value: unknown) => (typeof value === "string" ? value : null);
	return {
		ts: time,
		level: level as LogRow["level"],
		source: source === "client" ? "client" : "server",
		userId: text(entry["userId"]),
		sessionId: text(entry["sessionId"]),
		correlationId: text(entry["correlationId"]),
		event,
		metaJson: Object.keys(meta).length === 0 ? null : JSON.stringify(meta),
	};
}

/** A pino destination that stores every line in the logs table, for the admin log viewer. */
export function sqliteLogStream(db: Db): DestinationStream {
	return {
		write(line: string) {
			const row = toLogRow(line);
			if (row !== undefined) db.insert(logs).values(row).run();
		},
	};
}

/** Deletes logs older than the retention period; returns how many went. */
export function purgeOldLogs(db: Db, now: number, retentionDays: number): number {
	const cutoff = now - retentionDays * 24 * 60 * 60 * 1000;
	return db.delete(logs).where(lt(logs.ts, cutoff)).returning({ id: logs.id }).all().length;
}
