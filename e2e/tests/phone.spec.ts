import { expect, type Page, test } from "@playwright/test";
import { openCampaign, signedIn } from "./helpers.ts";

const PHONE = { width: 390, height: 844 };

/** Nothing sticks out sideways: the page fits the phone's width. */
async function fitsWidth(page: Page) {
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
	);
	expect(overflow).toBeLessThanOrEqual(0);
}

/** The player dashboard and the wiki at phone width (E11.5). */
test("a player on a phone", async ({ browser }) => {
	const dm = await signedIn(browser, "dm");
	const campaignId = await openCampaign(dm);
	await dm.goto(`/campaigns/${campaignId}/game`);
	await dm.getByRole("button", { name: "Start session" }).click();
	const code = (await dm.locator("strong.room-code").first().textContent()) ?? "";

	const mira = await signedIn(browser, "mira", PHONE);
	await mira.goto(`/join/${code}`);
	const dashboard = mira.getByRole("region", { name: "Your dashboard" });
	await expect(dashboard).toBeVisible();
	// Panels stack in one column below 768 px (ADR 0027).
	await expect(dashboard.locator(".dashboard-stack")).toBeVisible();
	await fitsWidth(mira);

	await mira.goto(`/campaigns/${campaignId}`);
	await mira.getByRole("link", { name: "Mill" }).first().click();
	await expect(mira.getByText("The wheel turns slowly.")).toBeVisible();
	await fitsWidth(mira);
	await mira.goto(`/campaigns/${campaignId}/search?q=wheel`);
	await expect(mira.getByText("Wheel").first()).toBeVisible();
	await fitsWidth(mira);

	await dm.getByRole("button", { name: "End session" }).click();
	await dm.getByRole("alertdialog").getByRole("button", { name: "End session" }).click();
});
