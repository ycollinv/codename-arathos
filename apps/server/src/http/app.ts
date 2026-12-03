import {
	type ClientLogEntry,
	CORRELATION_HEADER,
	clientLogBatchSchema,
	correlationIdOrNew,
	type ErrorCode,
	type ErrorResponse,
	type HealthResponse,
} from "@arathos/shared";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { UserAdmin } from "../admin/users.ts";
import type { RateLimiters } from "../auth/rate-limit.ts";
import type { AuthService } from "../auth/service.ts";
import type { MemberService } from "../campaigns/members.ts";
import type { CampaignService } from "../campaigns/service.ts";
import type { Db } from "../db/client.ts";
import { currentLogContext, runWithLogContext } from "../logging/context.ts";
import { errorFields, type Logger } from "../logging/logger.ts";
import type { RealtimeHub } from "../realtime/hub.ts";
import { websocketRoutes } from "../realtime/ws.ts";
import type { SessionService } from "../sessions/service.ts";
import type { WidgetService } from "../widgets/service.ts";
import type { WikiImages } from "../wiki/images.ts";
import type { SectionLocks } from "../wiki/locks.ts";
import type { PageService } from "../wiki/pages.ts";
import { adminRoutes } from "./admin-routes.ts";
import { authRoutes } from "./auth-routes.ts";
import { campaignRoutes } from "./campaign-routes.ts";
import { AppError, ERROR_STATUS } from "./errors.ts";
import { pageRoutes } from "./page-routes.ts";
import { originCheck } from "./security.ts";
import { type AppEnv, requireUser, sessionMiddleware } from "./session.ts";
import { sessionRoutes } from "./session-routes.ts";
import { serveWebApp } from "./static.ts";
import { widgetRoutes } from "./widget-routes.ts";

export interface AppDeps {
	logger: Logger;
	version: string;
	auth: AuthService;
	limiters: RateLimiters;
	/** Use X-Forwarded-For for client IPs (behind Tailscale Funnel). */
	trustProxy: boolean;
	db: Db;
	users: UserAdmin;
	campaigns: CampaignService;
	members: MemberService;
	pages: PageService;
	locks: SectionLocks;
	images: WikiImages;
	sessions: SessionService;
	widgets: WidgetService;
	/** Live updates over the tab's WebSocket (ADR 0019). */
	realtime: RealtimeHub;
	dataDir: string;
	migrationsFolder: string;
	/** Whether any live session runs; restores are refused then (story E1.6). */
	isAnySessionLive: () => boolean;
	/** Built web app to serve for non-API routes; omitted in tests and in development. */
	webDistDir?: string;
}

const CLIENT_LOG_BODY_LIMIT = 64 * 1024;

function errorBody(code: ErrorCode): ErrorResponse {
	return { error: { code, correlationId: currentLogContext()?.correlationId ?? "unknown0" } };
}

function sendError(c: Context, code: ErrorCode, status: ContentfulStatusCode = ERROR_STATUS[code]) {
	return c.json(errorBody(code), status);
}

/** Paths are logged with credentials (invite tokens) replaced. */
export function loggablePath(path: string): string {
	return path
		.replace(/^\/api\/invites\/[^/]+/, "/api/invites/:token")
		.replace(/^\/api\/password-resets\/[^/]+/, "/api/password-resets/:token");
}

function outcomeOf(status: number): "ok" | "client_error" | "server_error" {
	if (status >= 500) return "server_error";
	return status >= 400 ? "client_error" : "ok";
}

export function createApp(deps: AppDeps): Hono<AppEnv> {
	const { logger } = deps;
	const clientLogger = logger.child({ source: "client" });
	const app = new Hono<AppEnv>();

	// One correlation ID per request: the browser's, or a new one. It is echoed back,
	// and every log line written while handling the request carries it.
	app.use(async (c, next) => {
		const correlationId = correlationIdOrNew(c.req.header(CORRELATION_HEADER));
		c.header(CORRELATION_HEADER, correlationId);
		await runWithLogContext({ correlationId }, async () => {
			const started = performance.now();
			await next();
			const status = c.res.status;
			logger.info(
				{
					method: c.req.method,
					path: loggablePath(c.req.path),
					status,
					durationMs: Math.round((performance.now() - started) * 10) / 10,
					outcome: outcomeOf(status),
				},
				"http.request",
			);
		});
	});

	app.onError((error, c) => {
		if (error instanceof AppError) return sendError(c, error.code, error.status);
		logger.error(errorFields(error), "http.unhandled_error");
		return sendError(c, "common.internal");
	});

	const api = new Hono<AppEnv>();
	api.use(sessionMiddleware(deps.auth));
	api.use(originCheck);

	api.get("/health", (c) => c.json<HealthResponse>({ status: "ok", version: deps.version }));

	// Browser logs need a session, so strangers can't fill the logs table (ADR 0013).
	api.post(
		"/logs",
		requireUser,
		bodyLimit({
			maxSize: CLIENT_LOG_BODY_LIMIT,
			onError: (c) => sendError(c, "common.payload_too_large"),
		}),
		async (c) => {
			const body: unknown = await c.req.json().catch(() => undefined);
			const parsed = clientLogBatchSchema.safeParse(body);
			if (!parsed.success) throw new AppError("common.validation_failed");
			for (const entry of parsed.data.entries) writeClientEntry(clientLogger, entry);
			return c.body(null, 204);
		},
	);

	api.route("/", authRoutes(deps));
	api.route("/", adminRoutes(deps));
	api.route("/", campaignRoutes(deps));
	api.route("/", pageRoutes(deps));
	api.route("/", sessionRoutes(deps));
	api.route("/", widgetRoutes(deps));
	api.route("/", websocketRoutes(deps.realtime));

	api.notFound((c) => sendError(c, "common.not_found"));
	app.route("/api", api);

	if (deps.webDistDir !== undefined) app.use("*", serveWebApp(deps.webDistDir));
	app.notFound((c) => sendError(c, "common.not_found"));

	return app;
}

/** Stores one browser log entry; the request's correlation ID is replaced by the entry's own. */
function writeClientEntry(clientLogger: Logger, entry: ClientLogEntry): void {
	const fields = {
		...entry.meta,
		clientTs: entry.ts,
		...(entry.correlationId === undefined ? {} : { correlationId: entry.correlationId }),
	};
	clientLogger[entry.level](fields, entry.event);
}
