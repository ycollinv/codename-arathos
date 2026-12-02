import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { getTabAccount } from "../lib/tab-account.ts";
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

async function fill(label: string, value: string) {
	const field = await screen.findByLabelText(label);
	await userEvent.clear(field);
	if (value !== "") await userEvent.type(field, value);
}

describe("sign-in page", () => {
	test("asks for both fields before sending", async () => {
		const api = fakeApi(signedOut);
		renderApp("/sign-in");
		await userEvent.click(await screen.findByRole("button", { name: "Sign in" }));
		expect(await screen.findAllByText("This field is required.")).toHaveLength(2);
		expect(api.calls.some((c) => c.path === "/api/auth/sign-in")).toBe(false);
	});

	test("shows one generic message for wrong credentials", async () => {
		fakeApi({
			...signedOut,
			"POST /api/auth/sign-in": () => apiError("auth.invalid_credentials", 401),
		});
		renderApp("/sign-in");
		await fill("Username", "mira");
		await fill("Password", "wrong-password");
		await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
		expect((await screen.findByRole("alert")).textContent).toContain("Wrong username or password.");
	});

	test("explains a rate limit", async () => {
		fakeApi({ ...signedOut, "POST /api/auth/sign-in": () => apiError("common.rate_limited", 429) });
		renderApp("/sign-in");
		await fill("Username", "mira");
		await fill("Password", "wrong-password");
		await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
		expect((await screen.findByRole("alert")).textContent).toContain("Try again in 15 minutes");
	});

	test("sends the credentials with the action's correlation ID and goes home", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"POST /api/auth/sign-in": () => json({ user: player }),
		});
		const { router } = renderApp("/sign-in?redirect=%2F%2Fevil.example");
		await fill("Username", "mira");
		await fill("Password", "player-password");
		await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
		await waitFor(() => expect(router.state.location.pathname).toBe("/"));
		const call = api.calls.find((c) => c.path === "/api/auth/sign-in");
		expect(call?.body).toEqual({ username: "mira", password: "player-password" });
		expect(call?.headers.get("x-correlation-id")).toBe("action-corr-1");
	});
});

describe("invite page", () => {
	test.each([
		["invite.expired", 410, "This invite link has expired. Ask for a new one."],
		["invite.revoked", 410, "This invite link was revoked."],
		["invite.used", 410, "This invite link has already been used."],
		["invite.not_found", 404, "This invite link isn't valid."],
	] as const)("a %s link shows why and no form", async (code, status, message) => {
		fakeApi({ "GET /api/invites/abc": () => apiError(code, status) });
		renderApp("/invite/abc");
		expect((await screen.findByRole("alert")).textContent).toContain(message);
		expect(screen.queryByLabelText("Username")).toBeNull();
	});

	test("checks the username and password rules before sending", async () => {
		const api = fakeApi({ "GET /api/invites/abc": () => json({ expiresAt: 1 }) });
		renderApp("/invite/abc");
		await fill("Username", "a b");
		await fill("New password", "short");
		await userEvent.click(screen.getByRole("button", { name: "Create account" }));
		expect(
			await screen.findByText("Use only letters, digits, dots, underscores and hyphens."),
		).toBeTruthy();
		expect(screen.getByText("Use at least 10 characters.")).toBeTruthy();
		expect(api.calls.some((c) => c.method === "POST")).toBe(false);
	});

	test("shows a taken username next to the field", async () => {
		fakeApi({
			"GET /api/invites/abc": () => json({ expiresAt: 1 }),
			"POST /api/invites/abc/accept": () => apiError("auth.username_taken", 409),
		});
		renderApp("/invite/abc");
		await fill("Username", "yannik");
		await fill("New password", "player-password");
		await userEvent.click(screen.getByRole("button", { name: "Create account" }));
		const field = await screen.findByLabelText("Username");
		await waitFor(() => expect(field.getAttribute("aria-invalid")).toBe("true"));
		expect(screen.getByText("That username is taken.")).toBeTruthy();
	});

	test("creates the account and goes home signed in", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/invites/abc": () => json({ expiresAt: 1 }),
			"POST /api/invites/abc/accept": () => json({ user: player }, 201),
		});
		const { router } = renderApp("/invite/abc");
		await fill("Username", "mira");
		await fill("New password", "player-password");
		await userEvent.click(screen.getByRole("button", { name: "Create account" }));
		await waitFor(() => expect(router.state.location.pathname).toBe("/"));
		expect(await screen.findByText("Welcome, mira.")).toBeTruthy();
		expect(getTabAccount()).toBe(player.id);
		expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({
			username: "mira",
			password: "player-password",
		});
	});

	test("other sign-up failures show as an alert", async () => {
		fakeApi({
			"GET /api/invites/abc": () => json({ expiresAt: 1 }),
			"POST /api/invites/abc/accept": () => apiError("invite.expired", 410),
		});
		renderApp("/invite/abc");
		await fill("Username", "mira");
		await fill("New password", "player-password");
		await userEvent.click(screen.getByRole("button", { name: "Create account" }));
		expect((await screen.findByRole("alert")).textContent).toContain("has expired");
	});
});

describe("account page", () => {
	test("a wrong current password is shown on that field", async () => {
		fakeApi({
			...signedInAs(player),
			"POST /api/auth/password": () => apiError("auth.wrong_password", 400),
		});
		renderApp("/account");
		await fill("Current password", "nope");
		await fill("New password", "new-password-1");
		await userEvent.click(screen.getByRole("button", { name: "Change password" }));
		expect(await screen.findByText("The current password is wrong.")).toBeTruthy();
	});

	test("a changed password is confirmed and the form cleared", async () => {
		const api = fakeApi({ ...signedInAs(player), "POST /api/auth/password": noContent });
		renderApp("/account");
		await fill("Current password", "player-password");
		await fill("New password", "new-password-1");
		await userEvent.click(screen.getByRole("button", { name: "Change password" }));
		expect((await screen.findByRole("status")).textContent).toContain(
			"other devices were signed out",
		);
		expect((screen.getByLabelText("Current password") as HTMLInputElement).value).toBe("");
		expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({
			currentPassword: "player-password",
			newPassword: "new-password-1",
		});
	});

	test("other failures show as an alert", async () => {
		fakeApi({
			...signedInAs(player),
			"POST /api/auth/password": () => apiError("common.internal", 500),
		});
		renderApp("/account");
		await fill("Current password", "player-password");
		await fill("New password", "new-password-1");
		await userEvent.click(screen.getByRole("button", { name: "Change password" }));
		expect((await screen.findByRole("alert")).textContent).toContain(
			"The server ran into a problem.",
		);
	});
});

describe("admin invites page", () => {
	const invite = (id: string, status: string, extra = {}) => ({
		id,
		createdAt: Date.UTC(2026, 11, 2, 15, 0),
		expiresAt: Date.UTC(2026, 11, 3, 15, 0),
		status,
		usedBy: null,
		usedAt: null,
		...extra,
	});

	test("doesn't exist for players", async () => {
		fakeApi(signedInAs(player));
		renderApp("/admin/invites");
		expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
	});

	test("says when there are no invites", async () => {
		fakeApi({ ...signedInAs(admin), "GET /api/admin/invites": () => json({ invites: [] }) });
		renderApp("/admin/invites");
		expect(await screen.findByText("No invites yet.")).toBeTruthy();
	});

	test("lists each invite's status, and who used it", async () => {
		fakeApi({
			...signedInAs(admin),
			"GET /api/admin/invites": () =>
				json({
					invites: [
						invite("i1", "pending"),
						invite("i2", "used", { usedBy: { id: "u", username: "mira" }, usedAt: 2 }),
						invite("i3", "expired"),
						invite("i4", "revoked"),
					],
				}),
		});
		renderApp("/admin/invites");
		const rows = await screen.findAllByRole("row");
		const text = rows.slice(1).map((row) => row.textContent);
		expect(text[0]).toContain("Pending");
		expect(text[0]).toContain("Revoke");
		expect(text[1]).toContain("Used by mira");
		expect(text[2]).toContain("Expired");
		expect(text[3]).toContain("Revoked");
		expect(text[1]).not.toContain("Revoke");
		expect(text[0]).toContain("2026");
	});

	test("creates a link, shows it once and copies it", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
		fakeApi({
			...signedInAs(admin),
			"GET /api/admin/invites": () => json({ invites: [] }),
			"POST /api/admin/invites": () =>
				json({ invite: invite("i1", "pending"), token: "tok/en" }, 201),
		});
		renderApp("/admin/invites");
		await userEvent.click(await screen.findByRole("button", { name: "Create invite link" }));
		const link = (await screen.findByLabelText("New invite link")) as HTMLInputElement;
		expect(link.value).toBe(`${window.location.origin}/invite/tok%2Fen`);
		expect(screen.getByText(/shown only once/)).toBeTruthy();

		await userEvent.click(screen.getByRole("button", { name: "Copy link" }));
		expect(writeText).toHaveBeenCalledWith(link.value);
		expect(await screen.findByText("Copied.")).toBeTruthy();
	});

	test("revokes a pending invite and refreshes the list", async () => {
		const list = vi
			.fn()
			.mockResolvedValueOnce(json({ invites: [invite("i1", "pending")] }))
			.mockResolvedValue(json({ invites: [invite("i1", "revoked")] }));
		const api = fakeApi({
			...signedInAs(admin),
			"GET /api/admin/invites": list,
			"DELETE /api/admin/invites/i1": noContent,
		});
		const { logger } = renderApp("/admin/invites");
		await userEvent.click(await screen.findByRole("button", { name: "Revoke" }));
		expect(await screen.findByText("Revoked")).toBeTruthy();
		expect(api.calls.some((c) => c.method === "DELETE")).toBe(true);
		expect(logger.entries).toContainEqual(
			expect.objectContaining({ event: "admin.invite_revoke_submitted", meta: { inviteId: "i1" } }),
		);
	});

	test("shows errors from creating, revoking and listing", async () => {
		fakeApi({
			...signedInAs(admin),
			"GET /api/admin/invites": () => json({ invites: [invite("i1", "pending")] }),
			"POST /api/admin/invites": () => apiError("common.internal", 500),
			"DELETE /api/admin/invites/i1": () => apiError("invite.not_pending", 409),
		});
		renderApp("/admin/invites");
		await userEvent.click(await screen.findByRole("button", { name: "Create invite link" }));
		await userEvent.click(screen.getByRole("button", { name: "Revoke" }));
		await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
		expect(screen.getByText("This invite can no longer be revoked.")).toBeTruthy();
	});

	test("a failed list can be retried", async () => {
		const list = vi
			.fn()
			.mockResolvedValueOnce(apiError("common.internal", 500))
			.mockResolvedValue(json({ invites: [] }));
		fakeApi({ ...signedInAs(admin), "GET /api/admin/invites": list });
		renderApp("/admin/invites");
		await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
		expect(await screen.findByText("No invites yet.")).toBeTruthy();
	});
});
