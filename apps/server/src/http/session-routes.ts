import { joinRequestSchema } from "@arathos/shared";
import { type Context, Hono } from "hono";
import { upgradeWebSocket } from "hono/bun";
import type { RateLimiter } from "../auth/rate-limit.ts";
import type { Logger } from "../logging/logger.ts";
import type { DisplaySocket, SessionService } from "../sessions/service.ts";
import { AppError } from "./errors.ts";
import { clientIp, isSameOrigin, readJson } from "./security.ts";
import { type AppEnv, currentAuth, requireUser } from "./session.ts";

export interface SessionRouteDeps {
	sessions: SessionService;
	limiters: { joinAccount: RateLimiter; joinIp: RateLimiter; displayIp: RateLimiter };
	logger: Logger;
	trustProxy: boolean;
}

/**
 * Live sessions (E7, ADR 0026): `/api/campaigns/:id/session/*` for members and DMs,
 * `/api/sessions/join` for joining with a code, and `/api/display/*` for displays, which
 * have no account.
 */
export function sessionRoutes(deps: SessionRouteDeps): Hono<AppEnv> {
	const { sessions, limiters, logger } = deps;
	const routes = new Hono<AppEnv>();
	const me = (c: Context<AppEnv>) => currentAuth(c).user.id;

	/** Refuses while limited; counts the attempt when the code turns out wrong. */
	const guarded = <T>(keys: [RateLimiter, string][], attempt: () => T): T => {
		for (const [limiter, key] of keys) {
			if (limiter.isLimited(key)) {
				logger.warn({ limiter: "room_code" }, "session.rate_limited");
				throw new AppError("common.rate_limited");
			}
		}
		try {
			return attempt();
		} catch (error) {
			if (error instanceof AppError && error.code === "session.invalid_code") {
				for (const [limiter, key] of keys) limiter.hit(key);
			}
			throw error;
		}
	};

	routes.use("/campaigns/*", requireUser);
	routes.use("/sessions/*", requireUser);

	routes.get("/campaigns/:campaignId/session", (c) =>
		c.json(sessions.view(c.req.param("campaignId"), me(c))),
	);
	routes.post("/campaigns/:campaignId/session", (c) =>
		c.json(sessions.start(c.req.param("campaignId"), me(c)), 201),
	);
	routes.post("/campaigns/:campaignId/session/code", (c) =>
		c.json(sessions.regenerate(c.req.param("campaignId"), me(c))),
	);
	routes.delete("/campaigns/:campaignId/session", (c) => {
		sessions.end(c.req.param("campaignId"), me(c));
		return c.body(null, 204);
	});
	routes.delete("/campaigns/:campaignId/session/members/:userId", (c) => {
		sessions.removeMember(c.req.param("campaignId"), me(c), c.req.param("userId"));
		return c.body(null, 204);
	});
	routes.delete("/campaigns/:campaignId/session/displays/:displayId", (c) => {
		sessions.removeDisplay(c.req.param("campaignId"), me(c), c.req.param("displayId"));
		return c.body(null, 204);
	});

	routes.post("/sessions/join", async (c) => {
		const { code } = await readJson(c, joinRequestSchema);
		const keys: [RateLimiter, string][] = [
			[limiters.joinAccount, me(c)],
			[limiters.joinIp, clientIp(c, deps.trustProxy)],
		];
		return c.json(guarded(keys, () => sessions.join(me(c), code)));
	});

	// Displays have no account: they check a code, then open their socket with it.
	routes.get("/display/check/:code", (c) => {
		guarded([[limiters.displayIp, clientIp(c, deps.trustProxy)]], () => {
			if (!sessions.isValidCode(c.req.param("code"))) throw new AppError("session.invalid_code");
		});
		return c.body(null, 204);
	});

	routes.get(
		"/display/ws",
		async (c, next) => {
			if (!isSameOrigin(c)) throw new AppError("common.cross_origin");
			const code = c.req.query("code") ?? "";
			const displayId = c.req.query("display") ?? "";
			if (!/^[A-Za-z0-9_-]{8,64}$/.test(displayId)) throw new AppError("common.validation_failed");
			guarded([[limiters.displayIp, clientIp(c, deps.trustProxy)]], () => {
				if (!sessions.isValidCode(code)) throw new AppError("session.invalid_code");
			});
			await next();
		},
		upgradeWebSocket((c) => {
			const code = c.req.query("code") ?? "";
			const displayId = c.req.query("display") ?? "";
			let socket: DisplaySocket | undefined;
			return {
				onOpen(_event, ws) {
					socket = {
						send: (message) => ws.send(JSON.stringify(message)),
						close: (closeCode, reason) => ws.close(closeCode, reason),
					};
					sessions.connectDisplay(code, displayId, socket);
				},
				onMessage(event, ws) {
					// Displays only ping, so dead connections are noticed (E10.2).
					if (String(event.data).includes('"ping"')) ws.send(JSON.stringify({ type: "pong" }));
				},
				onClose() {
					if (socket !== undefined) sessions.disconnectDisplay(displayId, socket);
				},
			};
		}),
	);

	return routes;
}
