import {
	type AdminInvite,
	CLOSE_SIGNED_OUT,
	INVITE_TTL_MS,
	type InviteStatus,
	type PublicUser,
	SESSION_TTL_MS,
} from "@arathos/shared";
import { and, desc, eq, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import type { Db } from "../db/client.ts";
import {
	type AuthSession,
	authSessions,
	type Invite,
	invites,
	type User,
	users,
} from "../db/schema.ts";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../logging/logger.ts";
import { noRealtime, type Realtime } from "../realtime/hub.ts";
import {
	hashPassword,
	hashToken,
	newToken,
	usernameKey,
	verifyAgainstDummy,
	verifyPassword,
} from "./crypto.ts";

/** A session is pushed forward at most once an hour, so reads don't all become writes. */
const EXTEND_AFTER_MS = 60 * 60 * 1000;

export interface Authenticated {
	user: User;
	session: AuthSession;
	/** True when this request pushed the session's expiry forward; the cookie is re-sent. */
	extended: boolean;
}

export function toPublicUser(user: User): PublicUser {
	return { id: user.id, username: user.username, isAdmin: user.isAdmin };
}

export function inviteStatus(invite: Invite, now: number): InviteStatus {
	if (invite.revokedAt !== null) return "revoked";
	if (invite.usedAt !== null) return "used";
	return invite.expiresAt <= now ? "expired" : "pending";
}

function isUniqueViolation(error: unknown): boolean {
	return error instanceof Error && /UNIQUE constraint failed/.test(error.message);
}

export interface AuthServiceDeps {
	db: Db;
	logger: Logger;
	now?: () => number;
	realtime?: Realtime;
}

/** Accounts, sessions and invites (stories E1.1, E1.2, E2.1–E2.5). */
export class AuthService {
	private readonly db: Db;
	private readonly logger: Logger;
	private readonly now: () => number;
	private readonly realtime: Realtime;

	constructor(deps: AuthServiceDeps) {
		this.db = deps.db;
		this.logger = deps.logger;
		this.now = deps.now ?? Date.now;
		this.realtime = deps.realtime ?? noRealtime;
	}

	// --- Sessions -------------------------------------------------------------------------

	/** Creates a session and returns the token for the cookie. */
	createSession(userId: string): { token: string; session: AuthSession } {
		const token = newToken();
		const now = this.now();
		const session = {
			id: hashToken(token),
			userId,
			createdAt: now,
			lastUsedAt: now,
			expiresAt: now + SESSION_TTL_MS,
		};
		this.db.insert(authSessions).values(session).run();
		return { token, session };
	}

	/** The signed-in user for a cookie token, or undefined. Extends the session on use. */
	authenticate(token: string): Authenticated | undefined {
		const id = hashToken(token);
		const row = this.db
			.select({ session: authSessions, user: users })
			.from(authSessions)
			.innerJoin(users, eq(users.id, authSessions.userId))
			.where(eq(authSessions.id, id))
			.get();
		if (row === undefined) return undefined;

		const now = this.now();
		if (row.session.expiresAt <= now) {
			this.db.delete(authSessions).where(eq(authSessions.id, id)).run();
			return undefined;
		}
		if (row.user.disabledAt !== null) return undefined;

		if (now - row.session.lastUsedAt < EXTEND_AFTER_MS) {
			return { user: row.user, session: row.session, extended: false };
		}
		const session = { ...row.session, lastUsedAt: now, expiresAt: now + SESSION_TTL_MS };
		this.db
			.update(authSessions)
			.set({ lastUsedAt: session.lastUsedAt, expiresAt: session.expiresAt })
			.where(eq(authSessions.id, id))
			.run();
		return { user: row.user, session, extended: true };
	}

	// --- Sign-in, sign-out, password ------------------------------------------------------

	/**
	 * Checks credentials. Unknown usernames, wrong passwords and disabled accounts all
	 * fail the same way (story E2.2); only the log says which.
	 */
	async signIn(username: string, password: string): Promise<{ user: User; token: string }> {
		const user = this.db
			.select()
			.from(users)
			.where(eq(users.usernameKey, usernameKey(username)))
			.get();
		const valid =
			user === undefined
				? await verifyAgainstDummy(password)
				: await verifyPassword(password, user.passwordHash);

		if (user === undefined || !valid || user.disabledAt !== null) {
			const reason = user === undefined ? "unknown_user" : valid ? "disabled" : "wrong_password";
			this.logger.info(
				{ reason, ...(user ? { targetUserId: user.id } : {}) },
				"auth.sign_in_failed",
			);
			throw new AppError("auth.invalid_credentials");
		}

		this.db.update(users).set({ lastSignInAt: this.now() }).where(eq(users.id, user.id)).run();
		const { token } = this.createSession(user.id);
		this.logger.info({ userId: user.id }, "auth.signed_in");
		return { user, token };
	}

	/** Ends the session a cookie token belongs to, if any. */
	signOutToken(token: string): void {
		this.db
			.delete(authSessions)
			.where(eq(authSessions.id, hashToken(token)))
			.run();
	}

	signOut(sessionId: string): void {
		this.db.delete(authSessions).where(eq(authSessions.id, sessionId)).run();
		// Signing out closes that session's WebSocket too (story E2.4).
		this.realtime.closeSession(sessionId, CLOSE_SIGNED_OUT);
		this.logger.info("auth.signed_out");
	}

	/** Changes the password and revokes every other session of the user (story E2.5). */
	async changePassword(
		user: User,
		currentSessionId: string,
		currentPassword: string,
		newPassword: string,
	): Promise<void> {
		if (!(await verifyPassword(currentPassword, user.passwordHash))) {
			throw new AppError("auth.wrong_password");
		}
		const passwordHash = await hashPassword(newPassword);
		this.db.transaction((tx) => {
			tx.update(users).set({ passwordHash }).where(eq(users.id, user.id)).run();
			tx.delete(authSessions)
				.where(and(eq(authSessions.userId, user.id), ne(authSessions.id, currentSessionId)))
				.run();
		});
		this.realtime.closeOtherSessions(user.id, currentSessionId, CLOSE_SIGNED_OUT);
		this.logger.info("auth.password_changed");
	}

	// --- First admin ----------------------------------------------------------------------

	/** Creates the first admin, unless an admin already exists (story E1.1). */
	async bootstrapAdmin(username: string, password: string): Promise<"created" | "exists"> {
		const existing = this.db
			.select({ id: users.id })
			.from(users)
			.where(eq(users.isAdmin, true))
			.get();
		if (existing !== undefined) return "exists";

		const passwordHash = await hashPassword(password);
		const id = crypto.randomUUID();
		this.db
			.insert(users)
			.values({
				id,
				username: username.trim(),
				usernameKey: usernameKey(username),
				passwordHash,
				isAdmin: true,
				createdAt: this.now(),
			})
			.run();
		this.logger.info({ userId: id }, "admin.bootstrapped");
		return "created";
	}

	// --- Invites --------------------------------------------------------------------------

	/** A new single-use invite; the token is returned once and only its hash is kept. */
	createInvite(createdBy: string): { invite: AdminInvite; token: string } {
		const token = newToken();
		const now = this.now();
		const invite: Invite = {
			id: crypto.randomUUID(),
			tokenHash: hashToken(token),
			createdBy,
			createdAt: now,
			expiresAt: now + INVITE_TTL_MS,
			usedBy: null,
			usedAt: null,
			revokedAt: null,
		};
		this.db.insert(invites).values(invite).run();
		this.logger.info({ inviteId: invite.id }, "invite.created");
		return { invite: this.toAdminInvite(invite, null), token };
	}

	/** Every invite, newest first, with its status (story E1.2). */
	listInvites(): AdminInvite[] {
		const usedBy = alias(users, "used_by_user");
		return this.db
			.select({ invite: invites, usedBy: { id: usedBy.id, username: usedBy.username } })
			.from(invites)
			.leftJoin(usedBy, eq(usedBy.id, invites.usedBy))
			.orderBy(desc(invites.createdAt))
			.all()
			.map((row) => this.toAdminInvite(row.invite, row.usedBy));
	}

	revokeInvite(id: string): void {
		const invite = this.db.select().from(invites).where(eq(invites.id, id)).get();
		if (invite === undefined) throw new AppError("invite.not_found");
		if (inviteStatus(invite, this.now()) !== "pending") throw new AppError("invite.not_pending");
		this.db.update(invites).set({ revokedAt: this.now() }).where(eq(invites.id, id)).run();
		this.logger.info({ inviteId: id }, "invite.revoked");
	}

	/** The invite for a link, if it can still be used; otherwise an error code saying why. */
	checkInvite(token: string): Invite {
		const invite = this.db
			.select()
			.from(invites)
			.where(eq(invites.tokenHash, hashToken(token)))
			.get();
		if (invite === undefined) throw new AppError("invite.not_found");
		const status = inviteStatus(invite, this.now());
		if (status !== "pending") throw new AppError(`invite.${status}`);
		return invite;
	}

	/** Creates the account, uses up the invite and signs the new user in (story E2.1). */
	async acceptInvite(
		token: string,
		username: string,
		password: string,
	): Promise<{ user: User; token: string }> {
		this.checkInvite(token);
		const passwordHash = await hashPassword(password);
		const now = this.now();
		const user: User = {
			id: crypto.randomUUID(),
			username: username.trim(),
			usernameKey: usernameKey(username),
			passwordHash,
			isAdmin: false,
			locale: "en",
			createdAt: now,
			lastSignInAt: now,
			disabledAt: null,
		};

		try {
			this.db.transaction((tx) => {
				// Checked again inside the transaction: two people may race for one link.
				const invite = tx
					.select()
					.from(invites)
					.where(eq(invites.tokenHash, hashToken(token)))
					.get();
				if (invite === undefined) throw new AppError("invite.not_found");
				const status = inviteStatus(invite, now);
				if (status !== "pending") throw new AppError(`invite.${status}`);
				tx.insert(users).values(user).run();
				tx.update(invites)
					.set({ usedBy: user.id, usedAt: now })
					.where(eq(invites.id, invite.id))
					.run();
				this.logger.info({ inviteId: invite.id, userId: user.id }, "invite.accepted");
			});
		} catch (error) {
			if (isUniqueViolation(error)) throw new AppError("auth.username_taken");
			throw error;
		}

		const session = this.createSession(user.id);
		return { user, token: session.token };
	}

	private toAdminInvite(
		invite: Invite,
		usedBy: { id: string; username: string } | null,
	): AdminInvite {
		return {
			id: invite.id,
			createdAt: invite.createdAt,
			expiresAt: invite.expiresAt,
			status: inviteStatus(invite, this.now()),
			usedBy,
			usedAt: invite.usedAt,
		};
	}
}
