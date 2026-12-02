import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CORRELATION_HEADER, correlationIdSchema, errorResponseSchema } from "@arathos/shared";
import type { Hono } from "hono";
import { type Db, openDatabase } from "../db/client.ts";
import { runMigrations } from "../db/migrate.ts";
import { logs } from "../db/schema.ts";
import { createLogger } from "../logging/logger.ts";
import { sqliteLogStream } from "../logging/sqlite-stream.ts";
import { MIGRATIONS_FOLDER, memoryStream, tempDir } from "../test-utils.ts";
import { createApp } from "./app.ts";
import { AppError } from "./errors.ts";

let dir: ReturnType<typeof tempDir>;
let db: Db;
let app: Hono;
const out = memoryStream();

beforeAll(() => {
	dir = tempDir();
	db = openDatabase(join(dir.path, "test.db"));
	runMigrations(db, MIGRATIONS_FOLDER);

	const web = join(dir.path, "web");
	mkdirSync(join(web, "assets"), { recursive: true });
	writeFileSync(join(web, "index.html"), "<!doctype html><title>Arathos</title>");
	writeFileSync(join(web, "assets", "app-abc123.js"), "console.log(1)");
	writeFileSync(join(dir.path, "secret.txt"), "outside the web folder");

	const logger = createLogger({ level: "info", destinations: [out, sqliteLogStream(db)] });
	app = createApp({ logger, version: "1.2.3", webDistDir: web });
	app.get("/api/boom", () => {
		throw new Error("Secret page title");
	});
	app.get("/api/teapot", () => {
		throw new AppError("common.validation_failed");
	});
});

afterAll(() => {
	db.$client.close();
	dir.cleanup();
});

beforeEach(() => {
	out.lines.length = 0;
	db.delete(logs).run();
});

const request = (path: string, init?: RequestInit) => app.request(path, init);

async function expectError(response: Response, status: number, code: string) {
	expect(response.status).toBe(status);
	const body = errorResponseSchema.parse(await response.json());
	expect(body.error.code).toBe(code as never);
	expect(body.error.correlationId).toBe(response.headers.get(CORRELATION_HEADER) ?? "");
}

describe("correlation IDs", () => {
	test("echo a valid incoming ID and log it", async () => {
		const response = await request("/api/health", {
			headers: { [CORRELATION_HEADER]: "from-browser-01" },
		});
		expect(response.headers.get(CORRELATION_HEADER)).toBe("from-browser-01");
		expect(out.lines.at(-1)).toMatchObject({
			event: "http.request",
			correlationId: "from-browser-01",
		});
	});

	test("replace a missing or invalid ID with a new one", async () => {
		const response = await request("/api/health", { headers: { [CORRELATION_HEADER]: "bad id!" } });
		const id = response.headers.get(CORRELATION_HEADER);
		expect(id).not.toBe("bad id!");
		expect(correlationIdSchema.safeParse(id).success).toBe(true);
	});
});

describe("request logging", () => {
	test("logs method, path, status, duration and outcome for every request", async () => {
		await request("/api/health");
		await request("/api/nowhere");
		const requests = out.lines.filter((line) => line["event"] === "http.request");
		expect(requests[0]).toMatchObject({
			method: "GET",
			path: "/api/health",
			status: 200,
			outcome: "ok",
		});
		expect(requests[1]).toMatchObject({ status: 404, outcome: "client_error" });
		expect(typeof requests[0]?.["durationMs"]).toBe("number");
	});

	test("stores request logs in the logs table", async () => {
		await request("/api/health", { headers: { [CORRELATION_HEADER]: "stored-corr-1" } });
		const rows = db.select().from(logs).all();
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ event: "http.request", correlationId: "stored-corr-1" });
	});
});

describe("errors are codes, never sentences", () => {
	test("unknown API route", async () => {
		await expectError(await request("/api/nowhere"), 404, "common.not_found");
	});

	test("unknown non-GET route outside the API", async () => {
		await expectError(await request("/nowhere", { method: "POST" }), 404, "common.not_found");
	});

	test("AppError keeps its code", async () => {
		await expectError(await request("/api/teapot"), 400, "common.validation_failed");
	});

	test("an unexpected error is a 500 and its message is not logged", async () => {
		const response = await request("/api/boom");
		await expectError(response, 500, "common.internal");
		const logged = out.lines.find((line) => line["event"] === "http.unhandled_error");
		expect(logged).toMatchObject({ level: "error", errorName: "Error" });
		expect(JSON.stringify(out.lines)).not.toContain("Secret page title");
		expect(out.lines.at(-1)).toMatchObject({ status: 500, outcome: "server_error" });
	});
});

describe("GET /api/health", () => {
	test("reports the version", async () => {
		const response = await request("/api/health");
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ status: "ok", version: "1.2.3" });
	});
});

describe("POST /api/logs", () => {
	const post = (body: string) =>
		request("/api/logs", {
			method: "POST",
			headers: { "content-type": "application/json", [CORRELATION_HEADER]: "batch-corr-1" },
			body,
		});

	test("stores browser entries as client logs with their own correlation ID", async () => {
		const response = await post(
			JSON.stringify({
				entries: [
					{ ts: 10, level: "info", event: "nav.resolved", meta: { to: "/wiki" } },
					{ ts: 11, level: "error", event: "ui.click", correlationId: "click-corr-1" },
				],
			}),
		);
		expect(response.status).toBe(204);
		const rows = db.select().from(logs).all();
		const client = rows.filter((row) => row.source === "client");
		expect(client).toHaveLength(2);
		expect(client[0]).toMatchObject({
			level: "info",
			event: "nav.resolved",
			correlationId: "batch-corr-1",
		});
		expect(JSON.parse(client[0]?.metaJson ?? "{}")).toEqual({ to: "/wiki", clientTs: 10 });
		expect(client[1]).toMatchObject({ level: "error", correlationId: "click-corr-1" });
	});

	test.each([
		["invalid JSON", "{"],
		["a batch that fails the schema", JSON.stringify({ entries: [{ event: "Page title" }] })],
	])("rejects %s", async (_, body) => {
		await expectError(await post(body), 400, "common.validation_failed");
	});

	test("rejects a body over 64 KB", async () => {
		await expectError(await post("x".repeat(65 * 1024)), 413, "common.payload_too_large");
	});
});

describe("web app", () => {
	test("serves index.html for client-side routes", async () => {
		const response = await request("/wiki/some-page");
		expect(response.status).toBe(200);
		expect(await response.text()).toContain("<title>Arathos</title>");
		expect(response.headers.get("cache-control")).toBe("no-cache");
	});

	test("serves built assets with long caching", async () => {
		const response = await request("/assets/app-abc123.js");
		expect(response.status).toBe(200);
		expect(await response.text()).toBe("console.log(1)");
		expect(response.headers.get("cache-control")).toContain("immutable");
	});

	test("a missing file is a 404, not the app", async () => {
		await expectError(await request("/assets/missing.js"), 404, "common.not_found");
	});

	test("never serves files outside the web folder", async () => {
		const response = await request("/..%2Fsecret.txt");
		expect(await response.text()).not.toContain("outside the web folder");
	});

	test("HEAD is answered like GET", async () => {
		expect((await request("/", { method: "HEAD" })).status).toBe(200);
	});
});

describe("without a built web app", () => {
	test("non-API routes are 404s", async () => {
		const bare = createApp({
			logger: createLogger({ level: "error", destinations: [memoryStream()] }),
			version: "dev",
		});
		await expectError(await bare.request("/wiki"), 404, "common.not_found");
	});

	test("a web folder without index.html serves nothing", async () => {
		const empty = tempDir();
		const noIndex = createApp({
			logger: createLogger({ level: "error", destinations: [memoryStream()] }),
			version: "dev",
			webDistDir: empty.path,
		});
		await expectError(await noIndex.request("/wiki"), 404, "common.not_found");
		empty.cleanup();
	});
});
