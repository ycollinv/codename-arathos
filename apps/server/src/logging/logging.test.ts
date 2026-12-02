import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { type Db, openDatabase } from "../db/client.ts";
import { runMigrations } from "../db/migrate.ts";
import { logs } from "../db/schema.ts";
import { MIGRATIONS_FOLDER, memoryStream, tempDir } from "../test-utils.ts";
import { currentLogContext, runWithLogContext, setLogIdentity } from "./context.ts";
import { createLogger, errorFields } from "./logger.ts";
import { purgeOldLogs, sqliteLogStream, toLogRow } from "./sqlite-stream.ts";

describe("createLogger", () => {
	test("writes JSON lines with event, level and time", () => {
		const out = memoryStream();
		const logger = createLogger({ level: "info", destinations: [out] });
		logger.info({ count: 2 }, "thing.happened");
		logger.debug("too.quiet");
		expect(out.lines).toHaveLength(1);
		expect(out.lines[0]).toMatchObject({ level: "info", event: "thing.happened", count: 2 });
		expect(typeof out.lines[0]?.["time"]).toBe("number");
	});

	test("adds the correlation ID, user and session from the log context", () => {
		const out = memoryStream();
		const logger = createLogger({ level: "info", destinations: [out] });
		runWithLogContext({ correlationId: "corr-0001" }, () => {
			logger.info("before.identity");
			setLogIdentity({ userId: "u1", sessionId: "s1" });
			logger.info("after.identity");
		});
		logger.info("outside.context");
		expect(out.lines[0]).toMatchObject({ correlationId: "corr-0001" });
		expect(out.lines[0]).not.toHaveProperty("userId");
		expect(out.lines[1]).toMatchObject({
			correlationId: "corr-0001",
			userId: "u1",
			sessionId: "s1",
		});
		expect(out.lines[2]).not.toHaveProperty("correlationId");
	});

	test("setLogIdentity does nothing outside a context", () => {
		setLogIdentity({ userId: "u1" });
		expect(currentLogContext()).toBeUndefined();
	});
});

describe("errorFields", () => {
	test("keeps the error type and stack frames but not the message", () => {
		const fields = errorFields(new TypeError("Secret page title"));
		expect(fields.errorName).toBe("TypeError");
		expect(fields.stack).toContain("at ");
		expect(JSON.stringify(fields)).not.toContain("Secret page title");
	});

	test("handles values that are not errors", () => {
		expect(errorFields("oops")).toEqual({ errorName: "string" });
	});

	test("omits the stack when there is none", () => {
		const error = new Error("x");
		delete error.stack;
		expect(errorFields(error)).toEqual({ errorName: "Error" });
	});
});

describe("toLogRow", () => {
	test("maps known fields to columns and the rest to meta", () => {
		const line = JSON.stringify({
			level: "warn",
			time: 5,
			source: "client",
			correlationId: "corr-0001",
			userId: "u1",
			sessionId: "s1",
			event: "ws.reconnect",
			attempt: 3,
		});
		expect(toLogRow(line)).toEqual({
			ts: 5,
			level: "warn",
			source: "client",
			userId: "u1",
			sessionId: "s1",
			correlationId: "corr-0001",
			event: "ws.reconnect",
			metaJson: '{"attempt":3}',
		});
	});

	test("treats a line without source as the server's and stores no empty meta", () => {
		expect(toLogRow('{"level":"info","time":1,"event":"server.started"}')).toMatchObject({
			source: "server",
			metaJson: null,
			correlationId: null,
		});
	});

	test.each([
		"not json",
		'{"level":"info","event":"x"}',
		'{"level":"loud","time":1,"event":"x"}',
		'{"level":"info","time":1}',
		'{"level":"info","time":1,"event":""}',
	])("ignores %p", (line) => {
		expect(toLogRow(line)).toBeUndefined();
	});
});

describe("logs table", () => {
	let dir: ReturnType<typeof tempDir>;
	let db: Db;
	beforeEach(() => {
		dir = tempDir();
		db = openDatabase(join(dir.path, "test.db"));
		runMigrations(db, MIGRATIONS_FOLDER);
	});
	afterEach(() => {
		db.$client.close();
		dir.cleanup();
	});

	test("the SQLite stream stores each log line", () => {
		const logger = createLogger({ level: "info", destinations: [sqliteLogStream(db)] });
		runWithLogContext({ correlationId: "corr-0001" }, () => logger.info({ n: 1 }, "stored.event"));
		const rows = db.select().from(logs).all();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			source: "server",
			correlationId: "corr-0001",
			event: "stored.event",
			metaJson: '{"n":1}',
		});
	});

	test("purgeOldLogs removes only logs past the retention period", () => {
		const day = 24 * 60 * 60 * 1000;
		const now = 100 * day;
		for (const age of [20, 15, 13, 0]) {
			db.insert(logs)
				.values({ ts: now - age * day, level: "info", source: "server", event: "e" })
				.run();
		}
		expect(purgeOldLogs(db, now, 14)).toBe(2);
		expect(db.select().from(logs).all()).toHaveLength(2);
	});
});
