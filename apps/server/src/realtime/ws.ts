import { Hono } from "hono";
import { upgradeWebSocket } from "hono/bun";
import { AppError } from "../http/errors.ts";
import { isSameOrigin } from "../http/security.ts";
import { type AppEnv, currentAuth } from "../http/session.ts";
import type { Connection, RealtimeHub } from "./hub.ts";

/**
 * `GET /api/ws`: the tab's one WebSocket (story E10.1). It is authenticated like any
 * request (session cookie, and `?as=` for the tab's account), and refused when another
 * site opens it, so a page elsewhere can't ride on the user's cookie.
 */
export function websocketRoutes(hub: RealtimeHub): Hono<AppEnv> {
	const routes = new Hono<AppEnv>();
	routes.get(
		"/ws",
		async (c, next) => {
			currentAuth(c);
			if (!isSameOrigin(c)) throw new AppError("common.cross_origin");
			await next();
		},
		upgradeWebSocket((c) => {
			const { user, session } = currentAuth(c);
			let connection: Connection | undefined;
			return {
				onOpen(_event, ws) {
					connection = {
						id: crypto.randomUUID(),
						viewer: { userId: user.id, sessionId: session.id },
						send: (message) => ws.send(JSON.stringify(message)),
						close: (code, reason) => ws.close(code, reason),
					};
					hub.connect(connection);
				},
				onMessage(event) {
					if (connection !== undefined) hub.handle(connection, String(event.data));
				},
				onClose(event) {
					if (connection !== undefined) hub.disconnect(connection, event.code);
				},
			};
		}),
	);
	return routes;
}
