import { SESSION_TTL_MS } from "@arathos/shared";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Authenticated, AuthService } from "../auth/service.ts";
import { setLogIdentity } from "../logging/context.ts";
import { AppError } from "./errors.ts";

export const SESSION_COOKIE = "arathos_session";

export interface AppEnv {
	Variables: { auth: Authenticated | undefined };
}

/** HTTP-only, Secure, SameSite=Lax, 30 days (stories E2.2, E2.3, ADR 0014). */
export function setSessionCookie(c: Context, token: string): void {
	setCookie(c, SESSION_COOKIE, token, {
		httpOnly: true,
		secure: true,
		sameSite: "Lax",
		path: "/",
		maxAge: Math.floor(SESSION_TTL_MS / 1000),
	});
}

export function clearSessionCookie(c: Context): void {
	deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
}

/** Reads the session cookie and, when it is valid, makes the user known to routes and logs. */
export function sessionMiddleware(auth: AuthService): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		const token = getCookie(c, SESSION_COOKIE);
		const authenticated = token === undefined ? undefined : auth.authenticate(token);
		c.set("auth", authenticated);
		if (authenticated !== undefined) {
			setLogIdentity({
				userId: authenticated.user.id,
				sessionId: authenticated.session.id.slice(0, 16),
			});
			if (authenticated.extended && token !== undefined) setSessionCookie(c, token);
		} else if (token !== undefined) {
			clearSessionCookie(c);
		}
		await next();
	};
}

export function currentAuth(c: Context<AppEnv>): Authenticated {
	const auth = c.get("auth");
	if (auth === undefined) throw new AppError("auth.unauthenticated");
	return auth;
}

export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
	currentAuth(c);
	await next();
};

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
	if (!currentAuth(c).user.isAdmin) throw new AppError("common.forbidden");
	await next();
};
