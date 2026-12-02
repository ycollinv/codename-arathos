import {
	CLOSE_SIGNED_OUT,
	type CreateResetLinkResponse,
	type ListUsersResponse,
	logQuerySchema,
	passwordSchema,
	RESTORE_MAX_BYTES,
	type ResetCheckResponse,
} from "@arathos/shared";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { createBackup, restoreBackup } from "../admin/backup.ts";
import { queryLogs } from "../admin/log-query.ts";
import type { UserAdmin } from "../admin/users.ts";
import type { RateLimiters } from "../auth/rate-limit.ts";
import type { Db } from "../db/client.ts";
import type { Logger } from "../logging/logger.ts";
import type { Realtime } from "../realtime/hub.ts";
import { AppError } from "./errors.ts";
import { clientIp, readJson } from "./security.ts";
import { type AppEnv, currentAuth, requireAdmin } from "./session.ts";

export interface AdminRouteDeps {
	db: Db;
	users: UserAdmin;
	logger: Logger;
	limiters: RateLimiters;
	trustProxy: boolean;
	version: string;
	dataDir: string;
	migrationsFolder: string;
	isAnySessionLive: () => boolean;
	realtime: Realtime;
}

/** `/api/admin/*` (stories E1.3–E1.7) and the public `/api/password-resets/*`. */
export function adminRoutes(deps: AdminRouteDeps): Hono<AppEnv> {
	const { users, logger, limiters } = deps;
	const routes = new Hono<AppEnv>();
	const backupDeps = { db: deps.db, dataDir: deps.dataDir, appVersion: deps.version, logger };

	// --- Users (E1.3, E1.4) ---------------------------------------------------------------

	routes.get("/admin/users", requireAdmin, (c) =>
		c.json<ListUsersResponse>({ users: users.listUsers() }),
	);

	routes.post("/admin/users/:id/disable", requireAdmin, (c) => {
		users.disable(c.req.param("id"));
		return c.body(null, 204);
	});

	routes.post("/admin/users/:id/enable", requireAdmin, (c) => {
		users.enable(c.req.param("id"));
		return c.body(null, 204);
	});

	routes.post("/admin/users/:id/reset-link", requireAdmin, (c) =>
		c.json<CreateResetLinkResponse>(
			users.createResetLink(c.req.param("id"), currentAuth(c).user.id),
			201,
		),
	);

	// --- Logs (E13.3) ---------------------------------------------------------------------

	routes.get("/admin/logs", requireAdmin, (c) => {
		const query = logQuerySchema.safeParse(c.req.query());
		if (!query.success) throw new AppError("common.validation_failed");
		return c.json(queryLogs(deps.db, query.data));
	});

	// --- Backups (E1.5, E1.6) -------------------------------------------------------------

	routes.get("/admin/backup", requireAdmin, async (c) => {
		const { bytes, manifest } = await createBackup(backupDeps);
		const stamp = new Date(manifest.createdAt).toISOString().replace(/[:.]/g, "-");
		const body = bytes.buffer.slice(
			bytes.byteOffset,
			bytes.byteOffset + bytes.byteLength,
		) as ArrayBuffer;
		return c.body(body, 200, {
			"Content-Type": "application/gzip",
			"Content-Disposition": `attachment; filename="arathos-backup-${stamp}.tar.gz"`,
			"Cache-Control": "no-store",
		});
	});

	routes.post(
		"/admin/restore",
		requireAdmin,
		bodyLimit({
			maxSize: RESTORE_MAX_BYTES,
			onError: () => {
				throw new AppError("common.payload_too_large");
			},
		}),
		async (c) => {
			const bytes = new Uint8Array(await c.req.arrayBuffer());
			await restoreBackup(
				{
					...backupDeps,
					migrationsFolder: deps.migrationsFolder,
					isAnySessionLive: deps.isAnySessionLive,
				},
				bytes,
			);
			// Every session was deleted by the restore: their sockets close too.
			deps.realtime.closeAll(CLOSE_SIGNED_OUT);
			return c.body(null, 204);
		},
	);

	// --- Reset links (public, E1.4) -------------------------------------------------------

	const checkToken = (c: Context) => {
		const ip = clientIp(c, deps.trustProxy);
		if (limiters.ip.isLimited(ip)) throw new AppError("common.rate_limited");
		try {
			return users.checkResetLink(c.req.param("token") ?? "");
		} catch (error) {
			if (error instanceof AppError && error.code === "reset.not_found") limiters.ip.hit(ip);
			throw error;
		}
	};

	routes.get("/password-resets/:token", (c) => {
		const { reset, user } = checkToken(c);
		return c.json<ResetCheckResponse>({ username: user.username, expiresAt: reset.expiresAt });
	});

	routes.post("/password-resets/:token", async (c) => {
		const { password } = await readJson(c, z.object({ password: passwordSchema }));
		checkToken(c);
		await users.useResetLink(c.req.param("token"), password);
		return c.body(null, 204);
	});

	return routes;
}
