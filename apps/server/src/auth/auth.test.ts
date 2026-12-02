import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { INVITE_TTL_MS, SESSION_TTL_MS } from "@arathos/shared";
import { eq } from "drizzle-orm";
import { authSessions, invites, users } from "../db/schema.ts";
import { AppError } from "../http/errors.ts";
import { createTestApp, type TestApp } from "../test-utils.ts";
import { hashToken, newToken, usernameKey, verifyPassword } from "./crypto.ts";
import { RateLimiter } from "./rate-limit.ts";

const HOUR = 60 * 60 * 1000;

let t: TestApp;
beforeEach(() => {
	t = createTestApp();
});
afterEach(() => t.cleanup());

async function rejectsWith(promise: Promise<unknown> | (() => unknown), code: string) {
	try {
		await (typeof promise === "function" ? promise() : promise);
	} catch (error) {
		expect(error).toBeInstanceOf(AppError);
		expect((error as AppError).code).toBe(code as never);
		return;
	}
	throw new Error(`expected ${code}`);
}

async function adminId(): Promise<string> {
	await t.auth.bootstrapAdmin("admin", "admin-password");
	const admin = t.db.select().from(users).where(eq(users.isAdmin, true)).get();
	if (admin === undefined) throw new Error("no admin");
	return admin.id;
}

async function invitedUser(username = "player", password = "player-password") {
	const { token } = t.auth.createInvite(await adminId());
	return t.auth.acceptInvite(token, username, password);
}

describe("crypto", () => {
	test("tokens are random, URL-safe and 256 bits", () => {
		const a = newToken();
		expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(newToken()).not.toBe(a);
	});

	test("token hashes are SHA-256 hex and stable", () => {
		expect(hashToken("abc")).toBe(
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
		);
	});

	test("usernames compare ignoring case and outer spaces", () => {
		expect(usernameKey("  Yannik ")).toBe("yannik");
	});
});

describe("RateLimiter", () => {
	test("limits a key after the set number of failures, until the window ends", () => {
		const clock = { now: 0 };
		const limiter = new RateLimiter(3, 1000, () => clock.now);
		for (let i = 0; i < 3; i++) {
			expect(limiter.isLimited("a")).toBe(false);
			limiter.hit("a");
		}
		expect(limiter.isLimited("a")).toBe(true);
		expect(limiter.isLimited("b")).toBe(false);
		clock.now = 1000;
		expect(limiter.isLimited("a")).toBe(false);
	});

	test("reset clears a key, and prune forgets ended windows", () => {
		const clock = { now: 0 };
		const limiter = new RateLimiter(1, 1000, () => clock.now);
		limiter.hit("a");
		limiter.reset("a");
		expect(limiter.isLimited("a")).toBe(false);
		limiter.hit("b");
		clock.now = 2000;
		limiter.prune();
		expect(limiter.isLimited("b")).toBe(false);
	});
});

describe("first admin", () => {
	test("is created once; later attempts change nothing", async () => {
		expect(await t.auth.bootstrapAdmin(" Yannik ", "admin-password")).toBe("created");
		expect(await t.auth.bootstrapAdmin("other", "other-password")).toBe("exists");
		const all = t.db.select().from(users).all();
		expect(all).toHaveLength(1);
		expect(all[0]).toMatchObject({ username: "Yannik", usernameKey: "yannik", isAdmin: true });
		expect(all[0]?.passwordHash).toStartWith("$argon2id$");
	});
});

describe("sign-in", () => {
	test("returns the user and a session token, and records the sign-in time", async () => {
		await invitedUser();
		t.clock.now += HOUR;
		const { user, token } = await t.auth.signIn("PLAYER", "player-password");
		expect(user.username).toBe("player");
		expect(t.auth.authenticate(token)?.user.id).toBe(user.id);
		expect(t.db.select().from(users).where(eq(users.id, user.id)).get()?.lastSignInAt).toBe(
			t.clock.now,
		);
	});

	test.each([
		["an unknown username", "nobody", "player-password", "unknown_user"],
		["a wrong password", "player", "wrong-password", "wrong_password"],
	])("fails the same way for %s, and logs why", async (_, username, password, reason) => {
		await invitedUser();
		await rejectsWith(t.auth.signIn(username, password), "auth.invalid_credentials");
		expect(t.out.lines.at(-1)).toMatchObject({ event: "auth.sign_in_failed", reason });
	});

	test("refuses a disabled account", async () => {
		const { user } = await invitedUser();
		t.db.update(users).set({ disabledAt: t.clock.now }).where(eq(users.id, user.id)).run();
		await rejectsWith(t.auth.signIn("player", "player-password"), "auth.invalid_credentials");
		expect(t.out.lines.at(-1)).toMatchObject({ reason: "disabled" });
	});
});

describe("sessions", () => {
	test("store only the token's hash", async () => {
		const { user, token } = await invitedUser();
		const stored = t.db.select().from(authSessions).where(eq(authSessions.userId, user.id)).all();
		expect(stored.map((s) => s.id)).toEqual([hashToken(token)]);
	});

	test("an unknown token is not a session", () => {
		expect(t.auth.authenticate("nope")).toBeUndefined();
	});

	test("expire after 30 days without use, and are deleted then", async () => {
		const { token } = await invitedUser();
		t.clock.now += SESSION_TTL_MS;
		expect(t.auth.authenticate(token)).toBeUndefined();
		expect(t.db.select().from(authSessions).all()).toHaveLength(0);
	});

	test("are extended on use, at most once an hour", async () => {
		const { token } = await invitedUser();
		t.clock.now += HOUR / 2;
		expect(t.auth.authenticate(token)?.extended).toBe(false);
		t.clock.now += HOUR;
		const used = t.auth.authenticate(token);
		expect(used?.extended).toBe(true);
		expect(used?.session.expiresAt).toBe(t.clock.now + SESSION_TTL_MS);

		t.clock.now += SESSION_TTL_MS - 1;
		expect(t.auth.authenticate(token)).toBeDefined();
	});

	test("stop working when the account is disabled", async () => {
		const { user, token } = await invitedUser();
		t.db.update(users).set({ disabledAt: t.clock.now }).where(eq(users.id, user.id)).run();
		expect(t.auth.authenticate(token)).toBeUndefined();
	});

	test("sign-out deletes the session", async () => {
		const { token } = await invitedUser();
		t.auth.signOut(hashToken(token));
		expect(t.auth.authenticate(token)).toBeUndefined();
	});
});

describe("password change", () => {
	test("needs the current password", async () => {
		const { user, token } = await invitedUser();
		await rejectsWith(
			t.auth.changePassword(user, hashToken(token), "wrong-password", "new-password-1"),
			"auth.wrong_password",
		);
	});

	test("sets the new password and revokes every other session", async () => {
		const { user, token: current } = await invitedUser();
		const { token: other } = await t.auth.signIn("player", "player-password");
		await t.auth.changePassword(user, hashToken(current), "player-password", "new-password-1");

		expect(t.auth.authenticate(current)).toBeDefined();
		expect(t.auth.authenticate(other)).toBeUndefined();
		const stored = t.db.select().from(users).where(eq(users.id, user.id)).get();
		expect(await verifyPassword("new-password-1", stored?.passwordHash ?? "")).toBe(true);
	});
});

describe("invites", () => {
	test("store only the token's hash and expire after 24 hours", async () => {
		const { invite, token } = t.auth.createInvite(await adminId());
		const stored = t.db.select().from(invites).get();
		expect(stored?.tokenHash).toBe(hashToken(token));
		expect(JSON.stringify(stored)).not.toContain(token);
		expect(invite.expiresAt - invite.createdAt).toBe(INVITE_TTL_MS);
		expect(invite.status).toBe("pending");
	});

	test("are listed newest first as pending, used (by whom), expired or revoked", async () => {
		const admin = await adminId();
		const used = t.auth.createInvite(admin);
		t.clock.now += 1;
		const revoked = t.auth.createInvite(admin);
		t.clock.now += 1;
		const expired = t.auth.createInvite(admin);
		t.clock.now += 1;
		const pending = t.auth.createInvite(admin);

		const { user } = await t.auth.acceptInvite(used.token, "player", "player-password");
		t.auth.revokeInvite(revoked.invite.id);
		t.db
			.update(invites)
			.set({ expiresAt: t.clock.now })
			.where(eq(invites.id, expired.invite.id))
			.run();

		const listed = t.auth.listInvites();
		expect(listed.map((i) => [i.id, i.status])).toEqual([
			[pending.invite.id, "pending"],
			[expired.invite.id, "expired"],
			[revoked.invite.id, "revoked"],
			[used.invite.id, "used"],
		]);
		expect(listed[3]?.usedBy).toEqual({ id: user.id, username: "player" });
		expect(listed[3]?.usedAt).toBe(t.clock.now);
	});

	test("only pending invites can be revoked", async () => {
		const { invite, token } = t.auth.createInvite(await adminId());
		await t.auth.acceptInvite(token, "player", "player-password");
		await rejectsWith(() => t.auth.revokeInvite(invite.id), "invite.not_pending");
		await rejectsWith(() => t.auth.revokeInvite("missing"), "invite.not_found");
	});

	test.each([
		["unknown", "invite.not_found"],
		["expired", "invite.expired"],
		["revoked", "invite.revoked"],
		["used", "invite.used"],
	])("a %s link can't be used", async (state, code) => {
		const { invite, token } = t.auth.createInvite(await adminId());
		if (state === "expired") t.clock.now += INVITE_TTL_MS;
		if (state === "revoked") t.auth.revokeInvite(invite.id);
		if (state === "used") await t.auth.acceptInvite(token, "first", "player-password");
		const link = state === "unknown" ? "not-a-token" : token;
		await rejectsWith(() => t.auth.checkInvite(link), code);
		await rejectsWith(t.auth.acceptInvite(link, "second", "player-password"), code);
	});

	test("accepting creates a non-admin account, uses the invite and signs in", async () => {
		const { invite, token } = t.auth.createInvite(await adminId());
		const result = await t.auth.acceptInvite(token, " Mira ", "player-password");
		expect(result.user).toMatchObject({ username: "Mira", isAdmin: false });
		expect(t.auth.authenticate(result.token)?.user.id).toBe(result.user.id);
		expect(t.auth.listInvites().find((i) => i.id === invite.id)?.status).toBe("used");
	});

	test("a username taken in any case is refused, and the invite stays usable", async () => {
		const admin = await adminId();
		const { token } = t.auth.createInvite(admin);
		await rejectsWith(
			t.auth.acceptInvite(token, "ADMIN", "player-password"),
			"auth.username_taken",
		);
		expect(t.auth.checkInvite(token)).toBeDefined();
	});

	test("two people racing for one link: only the first gets an account", async () => {
		const { token } = t.auth.createInvite(await adminId());
		const results = await Promise.allSettled([
			t.auth.acceptInvite(token, "first", "player-password"),
			t.auth.acceptInvite(token, "second", "player-password"),
		]);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		expect(t.db.select().from(users).all()).toHaveLength(2); // admin + one
	});
});
