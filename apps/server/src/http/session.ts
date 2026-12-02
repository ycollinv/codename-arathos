import { ACCOUNT_HEADER, ACCOUNT_QUERY_PARAM, SESSION_TTL_MS } from "@arathos/shared";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Authenticated, AuthService } from "../auth/service.ts";
import { setLogIdentity } from "../logging/context.ts";
import { AppError } from "./errors.ts";

/**
 * One browser can be signed in to several accounts (ADR 0014): each account has its own
 * HTTP-only cookie, `arathos_session_<userId>`, and each request says which one it acts as.
 */
export const SESSION_COOKIE_PREFIX = "arathos_session_";
/** The account used most recently; new tabs start on it. */
export const LAST_ACCOUNT_COOKIE = "arathos_last_account";
/** The single-session cookie of earlier development builds; cleared when seen. */
const LEGACY_SESSION_COOKIE = "arathos_session";

export interface AppEnv {
	Variables: { auth: Authenticated | undefined };
}

const cookieOptions = {
	httpOnly: true,
	secure: true,
	sameSite: "Lax",
	path: "/",
	maxAge: Math.floor(SESSION_TTL_MS / 1000),
} as const;

export function sessionCookieName(userId: string): string {
	return `${SESSION_COOKIE_PREFIX}${userId}`;
}

/** HTTP-only, Secure, SameSite=Lax, 30 days (stories E2.2, E2.3, ADR 0014). */
export function setSessionCookie(c: Context, userId: string, token: string): void {
	setCookie(c, sessionCookieName(userId), token, cookieOptions);
}

export function clearSessionCookie(c: Context, userId: string): void {
	deleteCookie(c, sessionCookieName(userId), { path: "/", secure: true });
}

export function setLastAccount(c: Context, userId: string): void {
	setCookie(c, LAST_ACCOUNT_COOKIE, userId, cookieOptions);
}

export function lastAccount(c: Context): string | undefined {
	return getCookie(c, LAST_ACCOUNT_COOKIE);
}

export function clearLastAccount(c: Context): void {
	deleteCookie(c, LAST_ACCOUNT_COOKIE, { path: "/", secure: true });
}

/** The session tokens this browser holds, by user id. */
export function sessionTokens(c: Context): Map<string, string> {
	const tokens = new Map<string, string>();
	for (const [name, value] of Object.entries(getCookie(c))) {
		if (name.startsWith(SESSION_COOKIE_PREFIX) && name.length > SESSION_COOKIE_PREFIX.length) {
			tokens.set(name.slice(SESSION_COOKIE_PREFIX.length), value);
		}
	}
	return tokens;
}

/** The account a request names: header first, then the query parameter. */
export function requestedAccount(c: Context): string | undefined {
	return c.req.header(ACCOUNT_HEADER) || c.req.query(ACCOUNT_QUERY_PARAM) || undefined;
}

/**
 * Authenticates a token held in the cookie for `userId`. A token whose session belongs to
 * someone else is refused, so cookies can't be swapped between names.
 */
export function authenticateAs(
	auth: AuthService,
	userId: string,
	token: string,
): Authenticated | undefined {
	const authenticated = auth.authenticate(token);
	return authenticated?.user.id === userId ? authenticated : undefined;
}

/**
 * Picks the request's account and, when its session is valid, makes the user known to
 * routes and logs. A request naming an account is never answered as another one.
 */
export function sessionMiddleware(auth: AuthService): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		if (getCookie(c, LEGACY_SESSION_COOKIE) !== undefined) {
			deleteCookie(c, LEGACY_SESSION_COOKIE, { path: "/", secure: true });
		}

		const tokens = sessionTokens(c);
		const requested = requestedAccount(c);
		const last = lastAccount(c);
		const only = tokens.size === 1 ? [...tokens.keys()][0] : undefined;
		const userId = requested ?? last ?? only;
		const token = userId === undefined ? undefined : tokens.get(userId);

		const authenticated =
			userId === undefined || token === undefined ? undefined : authenticateAs(auth, userId, token);
		c.set("auth", authenticated);

		if (authenticated !== undefined && token !== undefined) {
			setLogIdentity({
				userId: authenticated.user.id,
				sessionId: authenticated.session.id.slice(0, 16),
			});
			if (authenticated.extended) setSessionCookie(c, authenticated.user.id, token);
			if (requested !== undefined && last !== requested) setLastAccount(c, requested);
		} else if (userId !== undefined && token !== undefined) {
			clearSessionCookie(c, userId);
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
