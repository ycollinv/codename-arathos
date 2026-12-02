import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { setTabAccount } from "../../lib/tab-account.ts";
import {
	admin,
	apiError,
	fakeApi,
	json,
	noContent,
	player,
	signedInAs,
} from "../../test/fake-api.ts";
import { renderApp } from "../../test/render-app.tsx";

afterEach(() => vi.unstubAllGlobals());

const user = (id: string, username: string, extra = {}) => ({
	id,
	username,
	isAdmin: false,
	createdAt: Date.UTC(2026, 11, 1),
	lastSignInAt: null,
	disabledAt: null,
	...extra,
});
const adminRow = user(admin.id, admin.username, {
	isAdmin: true,
	lastSignInAt: Date.UTC(2026, 11, 2),
});

describe("admin section", () => {
	test("/admin opens the user list, with links to every admin page", async () => {
		fakeApi({ ...signedInAs(admin), "GET /api/admin/users": () => json({ users: [adminRow] }) });
		const { router } = renderApp("/admin");
		await waitFor(() => expect(router.state.location.pathname).toBe("/admin/users"));
		const nav = await screen.findByRole("navigation", { name: "Admin" });
		for (const name of ["Users", "Invites", "Logs", "Backup"]) {
			expect(within(nav).getByRole("link", { name })).toBeTruthy();
		}
	});

	test("doesn't exist for players", async () => {
		fakeApi(signedInAs(player));
		renderApp("/admin/logs");
		expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
	});
});

describe("users page", () => {
	test("lists users with their dates and status; admins can't be disabled", async () => {
		fakeApi({
			...signedInAs(admin),
			"GET /api/admin/users": () =>
				json({ users: [adminRow, user("u1", "mira"), user("u2", "rook", { disabledAt: 1 })] }),
		});
		renderApp("/admin/users");
		const rows = (await screen.findAllByRole("row")).slice(1).map((row) => row.textContent ?? "");
		expect(rows[0]).toContain("Admin");
		expect(rows[0]).not.toContain("Disable");
		expect(rows[1]).toContain("Active");
		expect(rows[1]).toContain("Never");
		expect(rows[2]).toContain("Disabled");
		expect(screen.getByRole("button", { name: "Re-enable rook" })).toBeTruthy();
	});

	test("disables and re-enables, then refreshes", async () => {
		const list = vi
			.fn()
			.mockResolvedValueOnce(json({ users: [adminRow, user("u1", "mira")] }))
			.mockResolvedValue(json({ users: [adminRow, user("u1", "mira", { disabledAt: 1 })] }));
		const api = fakeApi({
			...signedInAs(admin),
			"GET /api/admin/users": list,
			"POST /api/admin/users/u1/disable": noContent,
		});
		renderApp("/admin/users");
		await userEvent.click(await screen.findByRole("button", { name: "Disable mira" }));
		expect(await screen.findByRole("button", { name: "Re-enable mira" })).toBeTruthy();
		expect(api.calls.some((c) => c.path === "/api/admin/users/u1/disable")).toBe(true);
	});

	test("makes a reset link and shows it once", async () => {
		fakeApi({
			...signedInAs(admin),
			"GET /api/admin/users": () => json({ users: [adminRow, user("u1", "mira")] }),
			"POST /api/admin/users/u1/reset-link": () => json({ token: "reset-tok", expiresAt: 1 }, 201),
		});
		renderApp("/admin/users");
		await userEvent.click(await screen.findByRole("button", { name: "Reset link for mira" }));
		const link = (await screen.findByLabelText("Password-reset link for mira")) as HTMLInputElement;
		expect(link.value).toBe(`${window.location.origin}/reset-password/reset-tok`);
	});

	test("shows errors", async () => {
		fakeApi({
			...signedInAs(admin),
			"GET /api/admin/users": () => json({ users: [adminRow, user("u1", "mira")] }),
			"POST /api/admin/users/u1/disable": () => apiError("common.internal", 500),
			"POST /api/admin/users/u1/reset-link": () => apiError("common.not_found", 404),
		});
		renderApp("/admin/users");
		await userEvent.click(await screen.findByRole("button", { name: "Disable mira" }));
		await userEvent.click(screen.getByRole("button", { name: "Reset link for mira" }));
		await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
	});

	test("a failed list can be retried", async () => {
		const list = vi
			.fn()
			.mockResolvedValueOnce(apiError("common.internal", 500))
			.mockResolvedValue(json({ users: [adminRow] }));
		fakeApi({ ...signedInAs(admin), "GET /api/admin/users": list });
		renderApp("/admin/users");
		await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
		expect(await screen.findByText("yannik")).toBeTruthy();
	});
});

describe("logs page", () => {
	const entry = (id: number, extra = {}) => ({
		id,
		ts: Date.UTC(2026, 11, 2, 12, id),
		level: "info",
		source: "server",
		userId: "u1",
		username: "mira",
		sessionId: "abcd",
		correlationId: `corr-${id}-xxxxxxxx`,
		event: "http.request",
		meta: { status: 200 },
		...extra,
	});

	test("shows entries newest first and loads older pages", async () => {
		const api = fakeApi({
			...signedInAs(admin),
			"GET /api/admin/users": () => json({ users: [adminRow] }),
			"GET /api/admin/logs": () => json({ entries: [entry(3), entry(2)], nextBefore: 2 }),
			"GET /api/admin/logs?before=2": () =>
				json({
					entries: [
						entry(1, {
							level: "error",
							source: "client",
							meta: null,
							userId: null,
							username: null,
							correlationId: null,
						}),
					],
					nextBefore: null,
				}),
		});
		renderApp("/admin/logs");
		expect(await screen.findAllByText("http.request")).toHaveLength(2);
		expect(screen.getAllByText('{"status":200}')).toHaveLength(2);
		await userEvent.click(screen.getByRole("button", { name: "Load older entries" }));
		expect(await screen.findByRole("cell", { name: "Error" })).toBeTruthy();
		expect(screen.getByRole("cell", { name: "Browser" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Load older entries" })).toBeNull();
		expect(api.calls.some((c) => c.path === "/api/admin/logs?before=2")).toBe(true);
	});

	test("clicking a correlation ID shows everything with it", async () => {
		const api = fakeApi({
			...signedInAs(admin),
			"GET /api/admin/users": () => json({ users: [adminRow] }),
			"GET /api/admin/logs": () => json({ entries: [entry(3)], nextBefore: null }),
			"GET /api/admin/logs?correlationId=corr-3-xxxxxxxx": () =>
				json({ entries: [entry(3)], nextBefore: null }),
		});
		const { logger } = renderApp("/admin/logs");
		await userEvent.click(
			await screen.findByRole("button", {
				name: "Show everything with correlation ID corr-3-xxxxxxxx",
			}),
		);
		await waitFor(() =>
			expect(api.calls.some((c) => c.path.includes("correlationId=corr-3"))).toBe(true),
		);
		expect((screen.getByLabelText("Correlation ID") as HTMLInputElement).value).toBe(
			"corr-3-xxxxxxxx",
		);
		expect(logger.entries.some((e) => e.event === "admin.logs_filtered")).toBe(true);
	});

	test("filters by user, level, session and time", async () => {
		const api = fakeApi({
			...signedInAs(admin),
			"GET /api/admin/users": () => json({ users: [adminRow, user("u1", "mira")] }),
			"GET /api/admin/logs": () => json({ entries: [], nextBefore: null }),
		});
		renderApp("/admin/logs");
		expect(await screen.findByText("No log entries match.")).toBeTruthy();

		await userEvent.click(screen.getByRole("button", { name: /User/ }));
		await userEvent.click(await screen.findByRole("option", { name: "mira" }));
		await userEvent.click(screen.getByRole("button", { name: /Level/ }));
		await userEvent.click(await screen.findByRole("option", { name: "Error" }));
		await userEvent.type(screen.getByLabelText("Session"), "abcd");
		fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-02T10:00" } });
		fireEvent.change(screen.getByLabelText("To"), { target: { value: "not a date" } });
		await userEvent.click(screen.getByRole("button", { name: "Filter" }));

		await waitFor(() => expect(api.calls.at(-1)?.path).toContain("userId=u1"));
		const path = api.calls.at(-1)?.path ?? "";
		expect(path).toContain("level=error");
		expect(path).toContain("sessionId=abcd");
		expect(path).toContain(`from=${new Date("2026-12-02T10:00").getTime()}`);
		expect(path).not.toContain("to=");
	});

	test("a failed page can be retried", async () => {
		const logs = vi
			.fn()
			.mockResolvedValueOnce(apiError("common.internal", 500))
			.mockResolvedValue(json({ entries: [], nextBefore: null }));
		fakeApi({
			...signedInAs(admin),
			"GET /api/admin/users": () => json({ users: [] }),
			"GET /api/admin/logs": logs,
		});
		renderApp("/admin/logs");
		await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
		expect(await screen.findByText("No log entries match.")).toBeTruthy();
	});
});

describe("backup page", () => {
	test("the download link names this tab's account", async () => {
		setTabAccount(admin.id);
		fakeApi(signedInAs(admin));
		const { logger } = renderApp("/admin/backup");
		const link = await screen.findByRole("link", { name: "Download backup" });
		expect(link.getAttribute("href")).toBe(`/api/admin/backup?as=${admin.id}`);
		link.addEventListener("click", (e) => e.preventDefault());
		await userEvent.click(link);
		expect(logger.entries.some((e) => e.event === "admin.backup_downloaded")).toBe(true);
	});

	async function chooseAndConfirm(confirm: boolean) {
		const input = document.querySelector('input[type="file"]') as HTMLInputElement;
		await userEvent.upload(
			input,
			new File(["backup"], "arathos-backup.tar.gz", { type: "application/gzip" }),
		);
		expect(await screen.findByText("Chosen: arathos-backup.tar.gz")).toBeTruthy();
		await userEvent.click(screen.getByRole("button", { name: "Restore…" }));
		const dialog = await screen.findByRole("alertdialog");
		expect(dialog.textContent).toContain("can't be undone");
		await userEvent.click(
			within(dialog).getByRole("button", { name: confirm ? "Replace all data" : "Cancel" }),
		);
	}

	test("restore asks for confirmation, uploads the file and signs out", async () => {
		const api = fakeApi({ ...signedInAs(admin), "POST /api/admin/restore": noContent });
		const { router } = renderApp("/admin/backup");
		await screen.findByRole("heading", { name: "Backup" });
		expect(screen.getByRole("button", { name: "Restore…" }).hasAttribute("disabled")).toBe(true);
		await chooseAndConfirm(true);
		await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
		const call = api.calls.find((c) => c.path === "/api/admin/restore");
		expect(call?.headers.get("content-type")).toBe("application/gzip");
	});

	test("cancelling changes nothing", async () => {
		const api = fakeApi(signedInAs(admin));
		renderApp("/admin/backup");
		await screen.findByRole("heading", { name: "Backup" });
		await chooseAndConfirm(false);
		expect(api.calls.some((c) => c.path === "/api/admin/restore")).toBe(false);
	});

	test("a refused restore explains why", async () => {
		fakeApi({
			...signedInAs(admin),
			"POST /api/admin/restore": () => apiError("backup.too_new", 400),
		});
		renderApp("/admin/backup");
		await screen.findByRole("heading", { name: "Backup" });
		await chooseAndConfirm(true);
		expect((await screen.findByRole("alert")).textContent).toContain("newer version");
	});
});

describe("reset-password page", () => {
	test("sets a new password from a valid link", async () => {
		const api = fakeApi({
			"GET /api/password-resets/tok": () => json({ username: "mira", expiresAt: 1 }),
			"POST /api/password-resets/tok": noContent,
		});
		const { logger } = renderApp("/reset-password/tok");
		expect(await screen.findByText("Choose a new password for mira.")).toBeTruthy();
		await userEvent.type(screen.getByLabelText("New password"), "brand-new-password");
		await userEvent.click(screen.getByRole("button", { name: "Set password" }));
		expect((await screen.findByRole("status")).textContent).toContain("Your password is set");
		expect(screen.getByRole("link", { name: "Go to sign-in" })).toBeTruthy();
		expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({
			password: "brand-new-password",
		});
		expect(JSON.stringify(logger.entries)).not.toContain("/reset-password/tok");
	});

	test.each([
		["reset.expired", 410, "has expired"],
		["reset.used", 410, "already been used"],
		["reset.not_found", 404, "isn't valid"],
	] as const)("a %s link says so", async (code, status, text) => {
		fakeApi({ "GET /api/password-resets/tok": () => apiError(code, status) });
		renderApp("/reset-password/tok");
		expect((await screen.findByRole("alert")).textContent).toContain(text);
		expect(screen.queryByLabelText("New password")).toBeNull();
	});

	test("a failure while setting shows an alert", async () => {
		fakeApi({
			"GET /api/password-resets/tok": () => json({ username: "mira", expiresAt: 1 }),
			"POST /api/password-resets/tok": () => apiError("reset.used", 410),
		});
		renderApp("/reset-password/tok");
		await userEvent.type(await screen.findByLabelText("New password"), "brand-new-password");
		await userEvent.click(screen.getByRole("button", { name: "Set password" }));
		expect((await screen.findByRole("alert")).textContent).toContain("already been used");
	});
});
