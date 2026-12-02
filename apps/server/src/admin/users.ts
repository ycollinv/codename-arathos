import { type AdminUser, CLOSE_SIGNED_OUT, PASSWORD_RESET_TTL_MS } from "@arathos/shared";
import { and, asc, eq, isNull } from "drizzle-orm";
import { hashPassword, hashToken, newToken } from "../auth/crypto.ts";
import type { Db } from "../db/client.ts";
import {
	authSessions,
	type PasswordReset,
	passwordResets,
	type User,
	users,
} from "../db/schema.ts";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../logging/logger.ts";
import { noRealtime, type Realtime } from "../realtime/hub.ts";

export interface UserAdminDeps {
	db: Db;
	logger: Logger;
	now?: () => number;
	realtime?: Realtime;
}

function toAdminUser(user: User): AdminUser {
	return {
		id: user.id,
		username: user.username,
		isAdmin: user.isAdmin,
		createdAt: user.createdAt,
		lastSignInAt: user.lastSignInAt,
		disabledAt: user.disabledAt,
	};
}

/** The admin's user management (stories E1.3, E1.4). */
export class UserAdmin {
	private readonly db: Db;
	private readonly logger: Logger;
	private readonly now: () => number;
	private readonly realtime: Realtime;

	constructor(deps: UserAdminDeps) {
		this.db = deps.db;
		this.logger = deps.logger;
		this.now = deps.now ?? Date.now;
		this.realtime = deps.realtime ?? noRealtime;
	}

	/** Every account, by username. */
	listUsers(): AdminUser[] {
		return this.db.select().from(users).orderBy(asc(users.usernameKey)).all().map(toAdminUser);
	}

	private user(id: string): User {
		const user = this.db.select().from(users).where(eq(users.id, id)).get();
		if (user === undefined) throw new AppError("common.not_found");
		return user;
	}

	/**
	 * Disables an account: every session ends and sign-in is refused. Content stays.
	 * Admin accounts can't be disabled, so the instance can't be locked out (ADR 0016).
	 */
	disable(id: string): void {
		const user = this.user(id);
		if (user.isAdmin) throw new AppError("admin.cannot_disable_admin");
		if (user.disabledAt !== null) return;
		this.db.transaction((tx) => {
			tx.update(users).set({ disabledAt: this.now() }).where(eq(users.id, id)).run();
			tx.delete(authSessions).where(eq(authSessions.userId, id)).run();
		});
		this.realtime.closeUser(id, CLOSE_SIGNED_OUT);
		this.logger.info({ targetUserId: id }, "admin.user_disabled");
	}

	/** Re-enables an account; the password is unchanged. */
	enable(id: string): void {
		this.user(id);
		this.db.update(users).set({ disabledAt: null }).where(eq(users.id, id)).run();
		this.logger.info({ targetUserId: id }, "admin.user_enabled");
	}

	/**
	 * A one-time reset link for a user, valid 24 hours. Any older unused link for the same
	 * user stops working. The token is returned once; only its hash is kept.
	 */
	createResetLink(userId: string, createdBy: string): { token: string; expiresAt: number } {
		this.user(userId);
		const token = newToken();
		const now = this.now();
		const reset: PasswordReset = {
			id: crypto.randomUUID(),
			tokenHash: hashToken(token),
			userId,
			createdBy,
			createdAt: now,
			expiresAt: now + PASSWORD_RESET_TTL_MS,
			usedAt: null,
			cancelledAt: null,
		};
		this.db.transaction((tx) => {
			tx.update(passwordResets)
				.set({ cancelledAt: now })
				.where(
					and(
						eq(passwordResets.userId, userId),
						isNull(passwordResets.usedAt),
						isNull(passwordResets.cancelledAt),
					),
				)
				.run();
			tx.insert(passwordResets).values(reset).run();
		});
		this.logger.info({ targetUserId: userId, resetId: reset.id }, "admin.reset_link_created");
		return { token, expiresAt: reset.expiresAt };
	}

	/** The reset and its user, if the link can still be used; otherwise an error code. */
	checkResetLink(token: string): { reset: PasswordReset; user: User } {
		const row = this.db
			.select({ reset: passwordResets, user: users })
			.from(passwordResets)
			.innerJoin(users, eq(users.id, passwordResets.userId))
			.where(eq(passwordResets.tokenHash, hashToken(token)))
			.get();
		if (row === undefined || row.reset.cancelledAt !== null) throw new AppError("reset.not_found");
		if (row.reset.usedAt !== null) throw new AppError("reset.used");
		if (row.reset.expiresAt <= this.now()) throw new AppError("reset.expired");
		return row;
	}

	/** Sets the new password, uses up the link and ends every session of the user. */
	async useResetLink(token: string, password: string): Promise<void> {
		const { reset } = this.checkResetLink(token);
		const passwordHash = await hashPassword(password);
		this.db.transaction((tx) => {
			// Checked again inside the transaction, in case the link was used meanwhile.
			const current = tx.select().from(passwordResets).where(eq(passwordResets.id, reset.id)).get();
			if (current?.usedAt !== null || current.cancelledAt !== null)
				throw new AppError("reset.used");
			tx.update(passwordResets)
				.set({ usedAt: this.now() })
				.where(eq(passwordResets.id, reset.id))
				.run();
			tx.update(users).set({ passwordHash }).where(eq(users.id, reset.userId)).run();
			tx.delete(authSessions).where(eq(authSessions.userId, reset.userId)).run();
		});
		this.realtime.closeUser(reset.userId, CLOSE_SIGNED_OUT);
		this.logger.info({ targetUserId: reset.userId, resetId: reset.id }, "auth.password_reset");
	}
}
