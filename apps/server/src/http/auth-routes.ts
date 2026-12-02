import {
	type CreateInviteResponse,
	changePasswordRequestSchema,
	type InviteCheckResponse,
	type ListInvitesResponse,
	type MeResponse,
	signInRequestSchema,
	signUpRequestSchema,
} from "@arathos/shared";
import { type Context, Hono } from "hono";
import { usernameKey } from "../auth/crypto.ts";
import type { RateLimiters } from "../auth/rate-limit.ts";
import { type AuthService, toPublicUser } from "../auth/service.ts";
import type { Logger } from "../logging/logger.ts";
import { AppError } from "./errors.ts";
import { clientIp, readJson } from "./security.ts";
import {
	type AppEnv,
	clearSessionCookie,
	currentAuth,
	requireAdmin,
	requireUser,
	setSessionCookie,
} from "./session.ts";

export interface AuthRouteDeps {
	auth: AuthService;
	limiters: RateLimiters;
	logger: Logger;
	trustProxy: boolean;
}

/** `/api/auth/*`, `/api/invites/*` and `/api/admin/invites/*`. */
export function authRoutes(deps: AuthRouteDeps): Hono<AppEnv> {
	const { auth, limiters, logger } = deps;
	const routes = new Hono<AppEnv>();

	const limitByIp = (c: Context) => {
		const ip = clientIp(c, deps.trustProxy);
		if (limiters.ip.isLimited(ip)) {
			logger.warn({ limiter: "ip" }, "auth.rate_limited");
			throw new AppError("common.rate_limited");
		}
		return ip;
	};

	// --- Session --------------------------------------------------------------------------

	routes.post("/auth/sign-in", async (c) => {
		const body = await readJson(c, signInRequestSchema);
		const ip = limitByIp(c);
		const account = usernameKey(body.username);
		if (limiters.signInAccount.isLimited(account)) {
			logger.warn({ limiter: "account" }, "auth.rate_limited");
			throw new AppError("common.rate_limited");
		}
		try {
			const { user, token } = await auth.signIn(body.username, body.password);
			limiters.signInAccount.reset(account);
			setSessionCookie(c, token);
			return c.json<MeResponse>({ user: toPublicUser(user) });
		} catch (error) {
			if (error instanceof AppError && error.code === "auth.invalid_credentials") {
				limiters.ip.hit(ip);
				limiters.signInAccount.hit(account);
			}
			throw error;
		}
	});

	routes.post("/auth/sign-out", (c) => {
		const current = c.get("auth");
		if (current !== undefined) auth.signOut(current.session.id);
		clearSessionCookie(c);
		return c.body(null, 204);
	});

	routes.get("/auth/me", requireUser, (c) =>
		c.json<MeResponse>({ user: toPublicUser(currentAuth(c).user) }),
	);

	routes.post("/auth/password", requireUser, async (c) => {
		const body = await readJson(c, changePasswordRequestSchema);
		const { user, session } = currentAuth(c);
		await auth.changePassword(user, session.id, body.currentPassword, body.newPassword);
		return c.body(null, 204);
	});

	// --- Invite links (public) -----------------------------------------------------------

	const checkToken = (c: Context, ip: string) => {
		try {
			return auth.checkInvite(c.req.param("token") ?? "");
		} catch (error) {
			if (error instanceof AppError && error.code === "invite.not_found") limiters.ip.hit(ip);
			throw error;
		}
	};

	routes.get("/invites/:token", (c) => {
		const invite = checkToken(c, limitByIp(c));
		return c.json<InviteCheckResponse>({ expiresAt: invite.expiresAt });
	});

	routes.post("/invites/:token/accept", async (c) => {
		const ip = limitByIp(c);
		const body = await readJson(c, signUpRequestSchema);
		checkToken(c, ip);
		const { user, token } = await auth.acceptInvite(
			c.req.param("token"),
			body.username,
			body.password,
		);
		setSessionCookie(c, token);
		return c.json<MeResponse>({ user: toPublicUser(user) }, 201);
	});

	// --- Invite management (admin) -------------------------------------------------------

	routes.get("/admin/invites", requireAdmin, (c) =>
		c.json<ListInvitesResponse>({ invites: auth.listInvites() }),
	);

	routes.post("/admin/invites", requireAdmin, (c) =>
		c.json<CreateInviteResponse>(auth.createInvite(currentAuth(c).user.id), 201),
	);

	routes.delete("/admin/invites/:id", requireAdmin, (c) => {
		auth.revokeInvite(c.req.param("id"));
		return c.body(null, 204);
	});

	return routes;
}
