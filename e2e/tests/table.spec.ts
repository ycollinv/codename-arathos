import { expect, test } from "@playwright/test";
import { openCampaign, signedIn } from "./helpers.ts";

/**
 * A whole evening (E13.1): a DM, two players and a display. Each sees the same change
 * through their own permissions.
 */
test("a DM, two players and a display play a session", async ({ browser }) => {
	const dm = await signedIn(browser, "dm");
	const campaignId = await openCampaign(dm);
	await dm.goto(`/campaigns/${campaignId}/game`);
	await dm.getByRole("button", { name: "Start session" }).click();
	const code = (await dm.locator("strong.room-code").first().textContent()) ?? "";
	expect(code).toMatch(/^[A-Z0-9]{6}$/);

	// The display connects with the code and shows the room code widget (E7.2, E9.1).
	const display = await (await browser.newContext()).newPage();
	await display.goto(`/display/${code}`);
	await expect(display.getByText("Connected")).toBeVisible();
	await expect(display.getByRole("region", { name: "Room code" })).toContainText(code);

	// Both players join with the code (E7.3).
	const mira = await signedIn(browser, "mira");
	const tor = await signedIn(browser, "tor");
	for (const player of [mira, tor]) {
		await player.goto(`/join/${code}`);
		await expect(player.getByRole("heading", { name: "Ashfall: game" })).toBeVisible();
	}
	await expect(dm.getByRole("list", { name: "Players" })).toContainText("mira");

	// Reloads are harmless: the display reconnects from its URL, the player stays at the table (E10.4).
	await display.reload();
	await expect(display.getByText("Connected")).toBeVisible();
	await expect(display.getByRole("region", { name: "Room code" })).toContainText(code);
	await mira.reload();
	await expect(mira.getByRole("heading", { name: "Ashfall: game" })).toBeVisible();
	await expect(mira.getByRole("region", { name: "Your dashboard" })).toBeVisible();
	const dmGrid = dm.getByRole("region", { name: "Your dashboard" });
	const miraGrid = mira.getByRole("region", { name: "Your dashboard" });

	// The DM sends a section to the display; readers see what's shown (E9.2).
	const wiki = dmGrid.locator(".wiki-controls");
	await wiki.getByLabel("Find a page").fill("Mill");
	await wiki.getByRole("button", { name: "Search" }).click();
	await wiki.getByRole("button", { name: "Open Mill" }).click();
	await wiki.getByRole("button", { name: "Show Wheel on the display" }).click();
	await expect(display.getByRole("region", { name: "Wiki" })).toContainText(
		"The wheel turns slowly.",
	);
	await expect(miraGrid).toContainText("Showing Mill › Wheel");

	// A hidden section reaches the display, never the players (E9.2, E6.8).
	await wiki.getByRole("button", { name: "Back to search" }).click();
	await wiki.getByLabel("Find a page").fill("Vault");
	await wiki.getByRole("button", { name: "Search" }).click();
	await wiki.getByRole("button", { name: "Open Vault" }).click();
	await wiki.getByRole("button", { name: "Show Hoard on the display" }).click();
	await expect(display.getByRole("region", { name: "Wiki" })).toContainText(
		"Gold under the floor.",
	);
	await expect(miraGrid.locator(".wiki-controls")).toContainText("Nothing shown.");
	expect(await mira.content()).not.toContain("Hoard");

	// A player adds a combatant; everyone sees it; only the DM moves the turn (E9.5).
	await miraGrid.getByRole("button", { name: "Add row" }).click();
	const who = miraGrid.getByRole("textbox", { name: "Who: Row 1" });
	await who.fill("Goblin");
	await who.press("Enter");
	await expect(display.getByRole("region", { name: "Combat tracker" })).toContainText("Goblin");
	await expect(miraGrid.getByRole("button", { name: "Next turn" })).toHaveCount(0);
	await dmGrid.getByRole("button", { name: "Next turn" }).click();
	await expect(display.locator('.combat-table tr[aria-current="true"]')).toContainText("Goblin");
	await expect(tor.getByRole("region", { name: "Your dashboard" })).toContainText("current turn");

	// Ending the session releases the display and the players (E7.5).
	await dm.getByRole("button", { name: "End session" }).click();
	await dm.getByRole("alertdialog").getByRole("button", { name: "End session" }).click();
	await expect(display.getByText("Session ended, enter a code.")).toBeVisible();
	await expect(mira.getByText("No session running.")).toBeVisible();
});
