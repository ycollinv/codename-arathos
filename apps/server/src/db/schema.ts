import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Structured logs from the server and the web app (story E13.3).
 * Kept 14 days; read by the admin log viewer (milestone 1.4).
 * Never holds content: events and meta are identifiers, ids, counts and outcomes.
 */
export const logs = sqliteTable(
	"logs",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		ts: integer("ts").notNull(),
		level: text("level", { enum: ["debug", "info", "warn", "error", "fatal"] }).notNull(),
		source: text("source", { enum: ["server", "client"] }).notNull(),
		userId: text("user_id"),
		sessionId: text("session_id"),
		correlationId: text("correlation_id"),
		event: text("event").notNull(),
		metaJson: text("meta_json"),
	},
	(table) => [
		index("logs_ts_idx").on(table.ts),
		index("logs_correlation_id_idx").on(table.correlationId),
		index("logs_user_id_ts_idx").on(table.userId, table.ts),
		index("logs_session_id_ts_idx").on(table.sessionId, table.ts),
	],
);

export type LogRow = typeof logs.$inferInsert;
