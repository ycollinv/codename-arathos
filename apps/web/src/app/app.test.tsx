import { CORRELATION_HEADER } from "@arathos/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { getTabAccount, setTabAccount } from "../lib/tab-account.ts";
import {
	admin,
	apiError,
	fakeApi,
	json,
	noContent,
	player,
	signedInAs,
	signedOut,
} from "../test/fake-api.ts";
import { renderApp } from "../test/render-app.tsx";

afterEach(() => vi.unstubAllGlobals());

describe("home page", () => {
	test("shows loading, then who is signed in and the server version", async () => {
		let resolve: (response: Response) => void = () => {};
		fakeApi({
			...signedInAs(player),
			"GET /api/health": () => new Promise<Response>((r) => (resolve = r)),
		});
		renderApp("/");
		expect(await screen.findByRole("status")).toHaveProperty("textContent", "Loading…");
		expect(screen.getByText("Welcome, mira.")).toBeTruthy();
		resolve(json({ status: "ok", version: "1.2.3" }));
		expect(await screen.findByText("Server version 1.2.3")).toBeTruthy();
	});

	test("shows a translated error with a retry that carries the action's correlation ID", async () => {
		const health = vi
			.fn()
			.mockResolvedValueOnce(apiError("common.internal", 500))
			.mockResolvedValueOnce(json({ status: "ok", version: "1.2.3" }));
		const api = fakeApi({ ...signedInAs(player), "GET /api/health": health });
		const { logger } = renderApp("/");

		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toContain("The server ran into a problem.");
		expect(logger.entries).toContainEqual(
			expect.objectContaining({
				level: "warn",
				event: "api.request_failed",
				meta: { code: "common.internal", status: 500 },
			}),
		);

		await userEvent.click(screen.getByRole("button", { name: "Try again" }));
		expect(await screen.findByText("Server version 1.2.3")).toBeTruthy();

		const retry = logger.entries.find((entry) => entry.event === "ui.retry");
		expect(retry?.correlationId).toBe("action-corr-1");
		const retried = api.calls.filter((c) => c.path === "/api/health").at(-1);
		expect(retried?.headers.get(CORRELATION_HEADER)).toBe("action-corr-1");
	});

	test("a network failure has its own message", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/health": () => Promise.reject(new TypeError("Failed to fetch")),
		});
		renderApp("/");
		expect((await screen.findByRole("alert")).textContent).toContain("Can't reach the server");
	});

	test("if the server can't be reached at all, the page offers a retry", async () => {
		fakeApi({ "GET /api/auth/accounts": () => Promise.reject(new TypeError("Failed to fetch")) });
		const { logger } = renderApp("/");
		expect((await screen.findByRole("alert")).textContent).toContain("Can't reach the server");
		expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
		expect(logger.entries.some((e) => e.event === "app.route_error")).toBe(true);
	});
});

describe("signed-in pages", () => {
	test("send signed-out visitors to sign-in, then back where they were going", async () => {
		fakeApi({ ...signedOut, "POST /api/auth/sign-in": () => json({ user: player }) });
		const { router } = renderApp("/account");
		await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
		expect(router.state.location.search).toEqual({ redirect: "/account" });

		await userEvent.type(await screen.findByLabelText("Username"), "mira");
		await userEvent.type(screen.getByLabelText("Password"), "player-password");
		await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
		await waitFor(() => expect(router.state.location.pathname).toBe("/account"));
	});

	test("navigation shows the admin link only to the admin", async () => {
		fakeApi(signedInAs(player));
		renderApp("/");
		expect(await screen.findByRole("link", { name: "Account" })).toBeTruthy();
		expect(screen.queryByRole("link", { name: "Invites" })).toBeNull();
	});
});

describe("signing out", () => {
	test("ends this account's session and goes to sign-in", async () => {
		const api = fakeApi({ ...signedInAs(player), "POST /api/auth/sign-out": noContent });
		const { router, logger } = renderApp("/");
		await userEvent.click(await screen.findByRole("button", { name: "Signed in as mira" }));
		await userEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));
		await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
		const call = api.calls.find((c) => c.method === "POST" && c.path === "/api/auth/sign-out");
		expect(call?.headers.get("x-arathos-account")).toBe(player.id);
		expect(logger.entries.some((e) => e.event === "auth.sign_out_pressed")).toBe(true);
		expect(screen.queryByRole("button", { name: "Signed in as mira" })).toBeNull();
		expect(getTabAccount()).toBeUndefined();
	});
});

describe("routing", () => {
	test("logs each navigation by path", async () => {
		fakeApi(signedInAs(player));
		const { logger } = renderApp("/");
		await waitFor(() =>
			expect(logger.entries).toContainEqual(
				expect.objectContaining({ event: "nav.resolved", meta: { to: "/" } }),
			),
		);
	});

	test("never logs an invite token", async () => {
		fakeApi({ "GET /api/invites/secret-token": () => json({ expiresAt: 1 }) });
		const { logger } = renderApp("/invite/secret-token");
		await waitFor(() =>
			expect(logger.entries).toContainEqual(
				expect.objectContaining({ event: "nav.resolved", meta: { to: "/invite/:token" } }),
			),
		);
		expect(JSON.stringify(logger.entries)).not.toContain("secret-token");
	});

	test("an unknown path shows the not-found page with a way home", async () => {
		fakeApi(signedInAs(player));
		const { router } = renderApp("/no/such/page");
		expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();

		await userEvent.click(screen.getByRole("link", { name: "Go to the home page" }));
		await waitFor(() => expect(router.state.location.pathname).toBe("/"));
	});

	test("has a skip link to the main content", async () => {
		fakeApi(signedInAs(player));
		renderApp("/");
		const skip = await screen.findByRole("link", { name: "Skip to content" });
		expect(skip.getAttribute("href")).toBe("#main");
		expect(document.getElementById("main")).not.toBeNull();
	});
});

describe("several accounts in one browser", () => {
	test("a new tab starts on the browser's last-used account and sends it with every request", async () => {
		const api = fakeApi(signedInAs(admin, player));
		renderApp("/");
		expect(await screen.findByText("Signed in as yannik")).toBeTruthy();
		expect(getTabAccount()).toBe(admin.id);
		const me = api.calls.find((c) => c.path === "/api/auth/me");
		expect(me?.headers.get("x-arathos-account")).toBe(admin.id);
	});

	test("a tab keeps its own account, whatever the browser used last", async () => {
		setTabAccount(player.id);
		fakeApi(signedInAs(admin, player));
		renderApp("/");
		expect(await screen.findByText("Signed in as mira")).toBeTruthy();
	});

	test("switching account changes only this tab, and re-checks the page", async () => {
		fakeApi({
			...signedInAs(admin, player),
			"GET /api/admin/invites": () => json({ invites: [] }),
		});
		const { logger } = renderApp("/admin/invites");
		expect(await screen.findByText("No invites yet.")).toBeTruthy();

		await userEvent.click(screen.getByRole("button", { name: "Signed in as yannik" }));
		await userEvent.click(await screen.findByRole("menuitem", { name: "Switch to mira" }));
		expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
		expect(getTabAccount()).toBe(player.id);
		expect(screen.getByRole("button", { name: "Signed in as mira" })).toBeTruthy();
		expect(logger.entries.some((e) => e.event === "auth.account_switched")).toBe(true);
	});

	test("'Add another account' goes to sign-in, which offers the accounts already here", async () => {
		fakeApi(signedInAs(admin, player));
		const { router } = renderApp("/");
		await userEvent.click(await screen.findByRole("button", { name: "Signed in as yannik" }));
		await userEvent.click(await screen.findByRole("menuitem", { name: "Add another account" }));
		await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));

		await userEvent.click(await screen.findByRole("button", { name: "Continue as mira" }));
		await waitFor(() => expect(router.state.location.pathname).toBe("/"));
		expect(getTabAccount()).toBe(player.id);
		expect(await screen.findByText("Signed in as mira")).toBeTruthy();
	});

	test("a tab whose account was signed out elsewhere goes to sign-in", async () => {
		setTabAccount("signed-out-elsewhere");
		fakeApi(signedInAs(admin));
		const { router } = renderApp("/account");
		await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
		expect(getTabAccount()).toBeUndefined();
		expect(await screen.findByRole("button", { name: "Continue as yannik" })).toBeTruthy();
	});

	test("a 'no access' answer re-checks who this tab is", async () => {
		setTabAccount(admin.id);
		let isAdmin = true;
		fakeApi({
			"GET /api/auth/accounts": () => json({ accounts: [admin], lastUsed: admin.id }),
			"GET /api/auth/me": () => json({ user: { ...admin, isAdmin } }),
			"GET /api/admin/invites": () => {
				isAdmin = false;
				return apiError("common.forbidden", 403);
			},
		});
		renderApp("/admin/invites");
		expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
	});
});
