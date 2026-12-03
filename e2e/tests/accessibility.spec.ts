import { expect, type Page, test } from "@playwright/test";
import { expectAccessible, openCampaign, signedIn } from "./helpers.ts";

/** axe on every page and dialog (E13.1). */
test("the sign-in page", async ({ page }) => {
	await page.goto("/sign-in");
	await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
	await expectAccessible(page, "sign-in");
});

test("the display's code prompt", async ({ page }) => {
	await page.goto("/display");
	await expect(page.getByLabel("Room code")).toBeVisible();
	await expectAccessible(page, "display prompt");
});

test("every page of a DM", async ({ browser }) => {
	const dm = await signedIn(browser, "dm");
	await expectAccessible(dm, "home");
	const campaignId = await openCampaign(dm);
	await expectAccessible(dm, "campaign");

	const visit = async (path: string, ready: (page: Page) => Promise<void>, label: string) => {
		await dm.goto(path);
		await ready(dm);
		await expectAccessible(dm, label);
	};
	await visit(
		`/campaigns/${campaignId}/settings`,
		(p) => expect(p.getByRole("heading").first()).toBeVisible(),
		"campaign settings",
	);
	await visit(
		`/campaigns/${campaignId}/search?q=wheel`,
		(p) => expect(p.getByText("Wheel").first()).toBeVisible(),
		"search",
	);
	await visit("/wiki", (p) => expect(p.getByRole("heading").first()).toBeVisible(), "wiki home");
	await visit("/account", (p) => expect(p.getByRole("heading").first()).toBeVisible(), "account");

	// A page, its section editor and a confirmation dialog.
	await dm.goto(`/campaigns/${campaignId}`);
	await dm.getByRole("link", { name: "Mill" }).first().click();
	await expect(dm.getByRole("heading", { name: "Mill", level: 1 })).toBeVisible();
	await expectAccessible(dm, "page");
	await dm
		.getByRole("button", { name: /^Delete Wheel/ })
		.first()
		.click();
	await expect(dm.getByRole("alertdialog")).toBeVisible();
	await expectAccessible(dm, "delete section dialog");
	await dm.keyboard.press("Escape");

	// The game: session controls, widgets, each dashboard tab, scenes, and a dialog.
	await visit(
		`/campaigns/${campaignId}/game`,
		(p) => expect(p.getByRole("button", { name: "Start session" })).toBeVisible(),
		"game, no session",
	);
	await dm.getByRole("button", { name: "Start session" }).click();
	await expect(dm.getByRole("button", { name: "End session" })).toBeVisible();
	await expectAccessible(dm, "game, live");
	for (const tab of ["Player dashboard", "Display view"]) {
		await dm.getByRole("tab", { name: tab }).click();
		await expectAccessible(dm, `game, ${tab} tab`);
	}
	await dm.getByRole("tab", { name: "Your dashboard" }).click();
	const dialogs: [string, string][] = [
		["New code", "new code dialog"],
		["Remove Party", "remove widget dialog"],
	];
	for (const [button, label] of dialogs) {
		await dm.getByRole("button", { name: button }).first().click();
		await expect(dm.getByRole("alertdialog")).toBeVisible();
		await expectAccessible(dm, label);
		await dm.keyboard.press("Escape");
		await expect(dm.getByRole("alertdialog")).toHaveCount(0);
	}
	await dm.getByRole("button", { name: "End session" }).click();
	await expect(dm.getByRole("alertdialog")).toBeVisible();
	await expectAccessible(dm, "end session dialog");
	await dm.getByRole("alertdialog").getByRole("button", { name: "End session" }).click();
});

test("every admin page", async ({ browser }) => {
	const admin = await signedIn(browser, "admin");
	for (const path of [
		"/admin/users",
		"/admin/invites",
		"/admin/pages",
		"/admin/logs",
		"/admin/backup",
	]) {
		await admin.goto(path);
		await expect(admin.getByRole("heading").first()).toBeVisible();
		await admin.waitForLoadState("networkidle");
		await expectAccessible(admin, path);
	}
});

test("a player joining, and their dashboard", async ({ browser }) => {
	const dm = await signedIn(browser, "dm");
	const campaignId = await openCampaign(dm);
	await dm.goto(`/campaigns/${campaignId}/game`);
	await dm.getByRole("button", { name: "Start session" }).click();
	const code = (await dm.locator("strong.room-code").first().textContent()) ?? "";
	const mira = await signedIn(browser, "mira");
	await mira.goto("/join");
	await expectAccessible(mira, "join");
	await mira.getByLabel("Room code").fill(code);
	await mira.getByRole("button", { name: "Join" }).click();
	await expect(mira.getByRole("region", { name: "Your dashboard" })).toBeVisible();
	await expectAccessible(mira, "player dashboard");
	const display = await (await browser.newContext()).newPage();
	await display.goto(`/display/${code}`);
	await expect(display.getByText("Connected")).toBeVisible();
	await expectAccessible(display, "display view");
	await dm.getByRole("button", { name: "End session" }).click();
	await dm.getByRole("alertdialog").getByRole("button", { name: "End session" }).click();
});
