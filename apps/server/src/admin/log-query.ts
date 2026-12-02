import type { LogEntry, LogPage } from "@arathos/shared";
import { and, desc, eq, gte, like, lt, lte, type SQL } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { logs, users } from "../db/schema.ts";

export interface LogFilters {
	userId?: string | undefined;
	sessionId?: string | undefined;
	correlationId?: string | undefined;
	level?: string | undefined;
	from?: number | undefined;
	to?: number | undefined;
	before?: number | undefined;
	limit: number;
}

/**
 * The admin log viewer's query (story E13.3): newest first, filtered by user, session,
 * correlation ID, level and time, a page at a time. Logs hold no content, so nothing here
 * goes through the projection.
 */
export function queryLogs(db: Db, filters: LogFilters): LogPage {
	const conditions: SQL[] = [];
	if (filters.userId !== undefined) conditions.push(eq(logs.userId, filters.userId));
	if (filters.sessionId !== undefined)
		conditions.push(like(logs.sessionId, `${filters.sessionId}%`));
	if (filters.correlationId !== undefined)
		conditions.push(eq(logs.correlationId, filters.correlationId));
	if (filters.level !== undefined) conditions.push(eq(logs.level, filters.level as never));
	if (filters.from !== undefined) conditions.push(gte(logs.ts, filters.from));
	if (filters.to !== undefined) conditions.push(lte(logs.ts, filters.to));
	if (filters.before !== undefined) conditions.push(lt(logs.id, filters.before));

	const rows = db
		.select({ log: logs, username: users.username })
		.from(logs)
		.leftJoin(users, eq(users.id, logs.userId))
		.where(and(...conditions))
		.orderBy(desc(logs.id))
		.limit(filters.limit + 1)
		.all();

	const page = rows.slice(0, filters.limit);
	const entries: LogEntry[] = page.map(({ log, username }) => ({
		id: log.id,
		ts: log.ts,
		level: log.level,
		source: log.source,
		userId: log.userId,
		username,
		sessionId: log.sessionId,
		correlationId: log.correlationId,
		event: log.event,
		meta: log.metaJson === null ? null : (JSON.parse(log.metaJson) as Record<string, unknown>),
	}));
	const last = page.at(-1);
	return { entries, nextBefore: rows.length > filters.limit && last ? last.log.id : null };
}
