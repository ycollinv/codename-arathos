import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	ACCOUNT_HEADER,
	accountsResponseSchema,
	createInviteResponseSchema,
	errorResponseSchema,
	listInvitesResponseSchema,
	meResponseSchema,
	SESSION_TTL_MS,
} from "@arathos/shared";
import { eq } from "drizzle-orm";
import { users } from "../db/schema.ts";
import {
	adminCookie,
	createTestApp,
	createUser,
	jsonRequest,
	sessionCookie,
	signIn,
	type TestApp,
} from "../test-utils.ts";

let t: TestApp;
beforeEach(() => {
	t = createTestApp();
});
afterEach(() => t.cleanup());

const request = (path: string, init?: RequestInit) => t.app.request(path, init);

async function expectError(response: Response, status: number, code: string) {
	expect(response.status).toBe(status);
	expect(errorResponseSchema.parse(await response.json()).error.code).toBe(code as never);
}

const signInBody = (username: string, password: string, headers: Record<string, string> = {}) =>
	jsonRequest("POST", { username, password }, undefined, headers);

describe("sign-in", () => {
	test("sets an HTTP-only, Secure, SameSite=Lax session cookie for 30 days", async () => {
		await createUser(t, "player");
		const response = await request("/api/auth/sign-in", signInBody("player", "player-password"));
		expect(response.status).toBe(200);
		expect(meResponseSchema.parse(await response.json()).user.username).toBe("player");

		const header = response.headers.getSetCookie()[0] ?? "";
		expect(header).toContain("HttpOnly");
		expect(header).toContain("Secure");
		expect(header).toContain("SameSite=Lax");
		expect(header).toContain("Path=/");
		expect(header).toContain(`Max-Age=${SESSION_TTL_MS / 1000}`);
	});

	test("gives one generic error whether or not the username exists", async () => {
		await createUser(t, "player");
		const wrong = await request("/api/auth/sign-in", signInBody("player", "wrong-password"));
		const unknown = await request("/api/auth/sign-in", signInBody("nobody", "wrong-password"));
		expect(wrong.status).toBe(unknown.status);
		const strip = async (r: Response) => {
			const body = errorResponseSchema.parse(await r.json());
			return body.error.code;
		};
		expect(await strip(wrong)).toBe("auth.invalid_credentials");
		expect(await strip(unknown)).toBe("auth.invalid_credentials");
		expect(sessionCookie(wrong)).toBeUndefined();
	});

	test("rejects a body that isn't JSON", async () => {
		await expectError(
			await request("/api/auth/sign-in", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: "{",
			}),
			400,
			"common.validation_failed",
		);
	});

	test("rejects a malformed body", async () => {
		await expectError(
			await request("/api/auth/sign-in", jsonRequest("POST", { username: "x" })),
			400,
			"common.validation_failed",
		);
	});

	test("locks an account after 5 failures for 15 minutes, even with the right password", async () => {
		await createUser(t, "player");
		for (let i = 0; i < 5; i++) {
			const headers = { "x-forwarded-for": `10.0.0.${i}` };
			await request("/api/auth/sign-in", signInBody("Player", "wrong-password", headers));
		}
		await expectError(
			await request("/api/auth/sign-in", signInBody("player", "player-password")),
			429,
			"common.rate_limited",
		);
		t.clock.now += 15 * 60 * 1000;
		expect(
			(await request("/api/auth/sign-in", signInBody("player", "player-password"))).status,
		).toBe(200);
	});

	test("a success clears the account's failure count", async () => {
		await createUser(t, "player");
		for (let i = 0; i < 4; i++) {
			await request("/api/auth/sign-in", signInBody("player", "wrong-password"));
		}
		await signIn(t, "player", "player-password");
		for (let i = 0; i < 4; i++) {
			await request("/api/auth/sign-in", signInBody("player", "wrong-password"));
		}
		expect(
			(await request("/api/auth/sign-in", signInBody("player", "player-password"))).status,
		).toBe(200);
	});

	test("limits one IP after 20 failures, across usernames", async () => {
		const ip = { "x-forwarded-for": "203.0.113.7, 10.0.0.1" };
		for (let i = 0; i < 20; i++) {
			await request("/api/auth/sign-in", signInBody(`guess${i}`, "wrong-password", ip));
		}
		await expectError(
			await request("/api/auth/sign-in", signInBody("other", "wrong-password", ip)),
			429,
			"common.rate_limited",
		);
		const elsewhere = { "x-forwarded-for": "198.51.100.1" };
		await expectError(
			await request("/api/auth/sign-in", signInBody("other", "wrong-password", elsewhere)),
			401,
			"auth.invalid_credentials",
		);
	});

	test("ignores X-Forwarded-For when the proxy isn't trusted", async () => {
		const direct = createTestApp({ trustProxy: false });
		for (let i = 0; i < 20; i++) {
			await direct.app.request(
				"/api/auth/sign-in",
				signInBody(`guess${i}`, "wrong-password", { "x-forwarded-for": `10.0.1.${i}` }),
			);
		}
		const response = await direct.app.request(
			"/api/auth/sign-in",
			signInBody("x", "wrong-password"),
		);
		expect(response.status).toBe(429);
		direct.cleanup();
	});
});

describe("session", () => {
	test("me answers for a signed-in user, and 401 otherwise", async () => {
		const { cookie } = await createUser(t, "player");
		const me = await request("/api/auth/me", jsonRequest("GET", undefined, cookie));
		expect(meResponseSchema.parse(await me.json()).user).toMatchObject({
			username: "player",
			isAdmin: false,
		});
		await expectError(await request("/api/auth/me"), 401, "auth.unauthenticated");
	});

	test("an invalid cookie is cleared", async () => {
		const response = await request(
			"/api/auth/me",
			jsonRequest("GET", undefined, "arathos_session=bogus"),
		);
		expect(response.status).toBe(401);
		expect(response.headers.getSetCookie()[0]).toContain("Max-Age=0");
	});

	test("the cookie is re-sent when the session is extended", async () => {
		const { cookie } = await createUser(t, "player");
		t.clock.now += 2 * 60 * 60 * 1000;
		const response = await request("/api/auth/me", jsonRequest("GET", undefined, cookie));
		expect(sessionCookie(response)).toBe(cookie);
	});

	test("sign-out deletes the session and clears the cookie", async () => {
		const { cookie } = await createUser(t, "player");
		const response = await request("/api/auth/sign-out", jsonRequest("POST", undefined, cookie));
		expect(response.status).toBe(204);
		expect(response.headers.getSetCookie()[0]).toContain("Max-Age=0");
		expect((await request("/api/auth/me", jsonRequest("GET", undefined, cookie))).status).toBe(401);
	});

	test("sign-out without a session still succeeds", async () => {
		expect((await request("/api/auth/sign-out", { method: "POST" })).status).toBe(204);
	});

	test("a disabled user's session stops working", async () => {
		const { user, cookie } = await createUser(t, "player");
		t.db.update(users).set({ disabledAt: t.clock.now }).where(eq(users.id, user.id)).run();
		expect((await request("/api/auth/me", jsonRequest("GET", undefined, cookie))).status).toBe(401);
	});
});

describe("password change", () => {
	test("needs the current password, then revokes other sessions only", async () => {
		const { cookie } = await createUser(t, "player");
		const other = await signIn(t, "player", "player-password");

		await expectError(
			await request(
				"/api/auth/password",
				jsonRequest("POST", { currentPassword: "nope", newPassword: "new-password-1" }, cookie),
			),
			400,
			"auth.wrong_password",
		);
		const response = await request(
			"/api/auth/password",
			jsonRequest(
				"POST",
				{ currentPassword: "player-password", newPassword: "new-password-1" },
				cookie,
			),
		);
		expect(response.status).toBe(204);
		expect((await request("/api/auth/me", jsonRequest("GET", undefined, cookie))).status).toBe(200);
		expect((await request("/api/auth/me", jsonRequest("GET", undefined, other))).status).toBe(401);
		await signIn(t, "player", "new-password-1");
	});

	test("enforces the 10-character minimum", async () => {
		const { cookie } = await createUser(t, "player");
		await expectError(
			await request(
				"/api/auth/password",
				jsonRequest("POST", { currentPassword: "player-password", newPassword: "short" }, cookie),
			),
			400,
			"common.validation_failed",
		);
	});

	test("needs a session", async () => {
		await expectError(
			await request(
				"/api/auth/password",
				jsonRequest("POST", { currentPassword: "a", newPassword: "b" }),
			),
			401,
			"auth.unauthenticated",
		);
	});
});

describe("invites", () => {
	async function newInvite(cookie: string) {
		const response = await request("/api/admin/invites", jsonRequest("POST", undefined, cookie));
		expect(response.status).toBe(201);
		return createInviteResponseSchema.parse(await response.json());
	}

	test("only the admin can create, list and revoke them", async () => {
		const { cookie: player } = await createUser(t, "player");
		for (const [method, path] of [
			["GET", "/api/admin/invites"],
			["POST", "/api/admin/invites"],
			["DELETE", "/api/admin/invites/x"],
		] as const) {
			await expectError(
				await request(path, jsonRequest(method, undefined, player)),
				403,
				"common.forbidden",
			);
			await expectError(await request(path, { method }), 401, "auth.unauthenticated");
		}
	});

	test("the admin creates a link, sees it listed, and can revoke it", async () => {
		const admin = await adminCookie(t);
		const { invite, token } = await newInvite(admin);
		expect(token.length).toBeGreaterThan(30);

		const listed = listInvitesResponseSchema.parse(
			await (await request("/api/admin/invites", jsonRequest("GET", undefined, admin))).json(),
		);
		expect(listed.invites.map((i) => i.id)).toEqual([invite.id]);
		expect(JSON.stringify(listed)).not.toContain(token);

		const revoke = await request(
			`/api/admin/invites/${invite.id}`,
			jsonRequest("DELETE", undefined, admin),
		);
		expect(revoke.status).toBe(204);
		await expectError(await request(`/api/invites/${token}`), 410, "invite.revoked");
		await expectError(
			await request(`/api/admin/invites/${invite.id}`, jsonRequest("DELETE", undefined, admin)),
			409,
			"invite.not_pending",
		);
	});

	test("a valid link can be checked, then used to sign up and get signed in", async () => {
		const { token, invite } = await newInvite(await adminCookie(t));
		const check = await request(`/api/invites/${token}`);
		expect(await check.json()).toEqual({ expiresAt: invite.expiresAt });

		const response = await request(
			`/api/invites/${token}/accept`,
			jsonRequest("POST", { username: "Mira", password: "player-password" }),
		);
		expect(response.status).toBe(201);
		expect(meResponseSchema.parse(await response.json()).user.username).toBe("Mira");
		const cookie = sessionCookie(response);
		expect((await request("/api/auth/me", jsonRequest("GET", undefined, cookie))).status).toBe(200);

		await expectError(await request(`/api/invites/${token}`), 410, "invite.used");
	});

	test("a taken username is reported so the form can show it inline", async () => {
		const { token } = await newInvite(await adminCookie(t));
		await expectError(
			await request(
				`/api/invites/${token}/accept`,
				jsonRequest("POST", { username: "Admin", password: "player-password" }),
			),
			409,
			"auth.username_taken",
		);
	});

	test("sign-up enforces the username and password rules", async () => {
		const { token } = await newInvite(await adminCookie(t));
		for (const body of [
			{ username: "ab", password: "player-password" },
			{ username: "has space", password: "player-password" },
			{ username: "mira", password: "short" },
		]) {
			await expectError(
				await request(`/api/invites/${token}/accept`, jsonRequest("POST", body)),
				400,
				"common.validation_failed",
			);
		}
	});

	test("guessing tokens is rate-limited per IP", async () => {
		const ip = { "x-forwarded-for": "203.0.113.9" };
		for (let i = 0; i < 20; i++) {
			await expectError(
				await request(`/api/invites/guess-${i}`, { headers: ip }),
				404,
				"invite.not_found",
			);
		}
		await expectError(
			await request("/api/invites/guess-x", { headers: ip }),
			429,
			"common.rate_limited",
		);
		await expectError(
			await request(
				"/api/invites/guess-x/accept",
				jsonRequest("POST", { username: "mira", password: "player-password" }, undefined, ip),
			),
			429,
			"common.rate_limited",
		);
	});

	test("there is no other way to sign up", async () => {
		for (const path of ["/api/auth/sign-up", "/api/users", "/api/auth/register"]) {
			expect(
				(await request(path, jsonRequest("POST", { username: "x", password: "y" }))).status,
			).toBe(404);
		}
	});
});

describe("CSRF origin check", () => {
	const body = { username: "player", password: "player-password" };

	test.each([
		["a cross-site Sec-Fetch-Site", { "sec-fetch-site": "cross-site" }],
		["a same-site but different-origin Sec-Fetch-Site", { "sec-fetch-site": "same-site" }],
		["a foreign Origin", { origin: "https://evil.example", host: "arathos.example.ts.net" }],
		["an unparseable Origin", { origin: "null", host: "arathos.example.ts.net" }],
	])("rejects writes with %s", async (_, headers) => {
		await createUser(t, "player");
		await expectError(
			await request("/api/auth/sign-in", jsonRequest("POST", body, undefined, headers)),
			403,
			"common.cross_origin",
		);
	});

	test.each([
		["Sec-Fetch-Site same-origin", { "sec-fetch-site": "same-origin" }],
		[
			"a matching Origin",
			{ origin: "https://arathos.example.ts.net", host: "arathos.example.ts.net" },
		],
		[
			"a matching forwarded host",
			{
				origin: "https://arathos.example.ts.net",
				host: "localhost:3000",
				"x-forwarded-host": "arathos.example.ts.net",
			},
		],
		["neither header (not a browser)", {}],
	])("allows writes with %s", async (_, headers) => {
		await createUser(t, "player");
		const response = await request(
			"/api/auth/sign-in",
			jsonRequest("POST", body, undefined, headers),
		);
		expect(response.status).toBe(200);
	});

	test("never blocks reads", async () => {
		const response = await request("/api/health", { headers: { "sec-fetch-site": "cross-site" } });
		expect(response.status).toBe(200);
	});
});

describe("logs", () => {
	test("record who did what, but never passwords", async () => {
		await createUser(t, "player", "secret-password-123");
		await request("/api/auth/sign-in", signInBody("player", "secret-password-123"));
		await request("/api/auth/sign-in", signInBody("player", "wrong-password-456"));
		const all = JSON.stringify(t.out.lines);
		expect(all).not.toContain("secret-password-123");
		expect(all).not.toContain("wrong-password-456");
		expect(t.out.lines.some((line) => line["event"] === "auth.signed_in")).toBe(true);
	});

	test("never record invite tokens", async () => {
		await request("/api/invites/secret-token-123");
		await request("/api/invites/secret-token-123/accept", jsonRequest("POST", {}));
		expect(JSON.stringify(t.out.lines)).not.toContain("secret-token-123");
		expect(t.out.lines.filter((l) => l["event"] === "http.request").map((l) => l["path"])).toEqual([
			"/api/invites/:token",
			"/api/invites/:token/accept",
		]);
	});

	test("requests made with a session carry the user", async () => {
		const { user, cookie } = await createUser(t, "player");
		await request("/api/auth/me", jsonRequest("GET", undefined, cookie));
		expect(t.out.lines.at(-1)).toMatchObject({ event: "http.request", userId: user.id });
	});
});

describe("several accounts in one browser", () => {
	/** A browser's cookie jar: every cookie the responses set, minus deleted ones. */
	class Browser {
		readonly jar = new Map<string, string>();
		async send(path: string, init: RequestInit = {}, account?: string) {
			const headers = new Headers(init.headers);
			if (this.jar.size > 0) {
				headers.set("cookie", [...this.jar].map(([k, v]) => `${k}=${v}`).join("; "));
			}
			if (account !== undefined) headers.set(ACCOUNT_HEADER, account);
			const response = await request(path, { ...init, headers });
			for (const header of response.headers.getSetCookie()) {
				const [pair = ""] = header.split(";");
				const [name = "", value = ""] = pair.split("=");
				if (header.includes("Max-Age=0")) this.jar.delete(name);
				else this.jar.set(name, value);
			}
			return response;
		}
		signIn(username: string, password: string) {
			return this.send("/api/auth/sign-in", jsonRequest("POST", { username, password }));
		}
		async me(account?: string) {
			const response = await this.send("/api/auth/me", {}, account);
			return response.status === 200
				? meResponseSchema.parse(await response.json()).user.username
				: response.status;
		}
	}

	async function twoAccounts() {
		await t.auth.bootstrapAdmin("admin", "admin-password");
		await createUser(t, "player");
		const browser = new Browser();
		const admin = meResponseSchema.parse(
			await (await browser.signIn("admin", "admin-password")).json(),
		).user;
		const player = meResponseSchema.parse(
			await (await browser.signIn("player", "player-password")).json(),
		).user;
		return { browser, admin, player };
	}

	test("each account gets its own cookie, and each request picks one", async () => {
		const { browser, admin, player } = await twoAccounts();
		expect([...browser.jar.keys()].filter((k) => k.startsWith("arathos_session_")).sort()).toEqual(
			[`arathos_session_${admin.id}`, `arathos_session_${player.id}`].sort(),
		);
		expect(await browser.me(admin.id)).toBe("admin");
		expect(await browser.me(player.id)).toBe("player");
	});

	test("the account can also be named in the URL, for images and the WebSocket", async () => {
		const { browser, admin } = await twoAccounts();
		const response = await browser.send(`/api/auth/me?as=${admin.id}`);
		expect(meResponseSchema.parse(await response.json()).user.username).toBe("admin");
	});

	test("without a choice, the last-used account answers", async () => {
		const { browser, admin } = await twoAccounts();
		expect(await browser.me()).toBe("player");
		await browser.me(admin.id);
		expect(await browser.me()).toBe("admin");
	});

	test("naming an account this browser isn't signed in to is refused, never another account", async () => {
		const { browser } = await twoAccounts();
		expect(await browser.me("someone-else")).toBe(401);
	});

	test("lists the browser's accounts and the last used one", async () => {
		const { browser, admin, player } = await twoAccounts();
		const listed = accountsResponseSchema.parse(
			await (await browser.send("/api/auth/accounts")).json(),
		);
		expect(listed.accounts.map((a) => a.username)).toEqual(["admin", "player"]);
		expect(listed.lastUsed).toBe(player.id);

		await browser.send("/api/auth/sign-out", { method: "POST" }, admin.id);
		const after = accountsResponseSchema.parse(
			await (await browser.send("/api/auth/accounts")).json(),
		);
		expect(after.accounts.map((a) => a.username)).toEqual(["player"]);
	});

	test("an empty browser has no accounts", async () => {
		expect(await (await request("/api/auth/accounts")).json()).toEqual({
			accounts: [],
			lastUsed: null,
		});
	});

	test("an expired account is dropped from the list and its cookie cleared", async () => {
		const { browser } = await twoAccounts();
		t.clock.now += SESSION_TTL_MS;
		const response = await browser.send("/api/auth/accounts");
		expect(await response.json()).toEqual({ accounts: [], lastUsed: null });
		expect([...browser.jar.keys()].some((k) => k.startsWith("arathos_session_"))).toBe(false);
	});

	test("signing out of one account keeps the others", async () => {
		const { browser, admin, player } = await twoAccounts();
		const response = await browser.send("/api/auth/sign-out", { method: "POST" }, player.id);
		expect(response.status).toBe(204);
		expect(await browser.me(player.id)).toBe(401);
		expect(await browser.me(admin.id)).toBe("admin");
	});

	test("signing in again as the same account replaces its session", async () => {
		const browser = new Browser();
		await createUser(t, "player");
		await browser.signIn("player", "player-password");
		const first = [...browser.jar.values()][0] ?? "";
		await browser.signIn("player", "player-password");
		expect(t.auth.authenticate(first)).toBeUndefined();
		expect(await browser.me()).toBe("player");
	});

	test("a token moved into another account's cookie name is refused", async () => {
		const { user: player, cookie } = await createUser(t, "player");
		const token = cookie.split("=")[1] ?? "";
		const forged = `arathos_session_not-${player.id}=${token}`;
		const response = await request(
			"/api/auth/me",
			jsonRequest("GET", undefined, forged, { [ACCOUNT_HEADER]: `not-${player.id}` }),
		);
		expect(response.status).toBe(401);
	});

	test("signing up from an invite adds the account and keeps the admin's", async () => {
		const browser = new Browser();
		await t.auth.bootstrapAdmin("admin", "admin-password");
		const adminUser = meResponseSchema.parse(
			await (await browser.signIn("admin", "admin-password")).json(),
		).user;
		const created = await browser.send("/api/admin/invites", jsonRequest("POST"), adminUser.id);
		const { token } = createInviteResponseSchema.parse(await created.json());

		await browser.send(
			`/api/invites/${token}/accept`,
			jsonRequest("POST", { username: "mira", password: "player-password" }),
		);
		expect(await browser.me(adminUser.id)).toBe("admin");
		const list = await browser.send("/api/admin/invites", {}, adminUser.id);
		expect(list.status).toBe(200);
	});
});
