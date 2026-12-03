import AxeBuilder from "@axe-core/playwright";
import { type Browser, expect, type Page } from "@playwright/test";
import { PEOPLE } from "../../scripts/seed.ts";

export type Person = keyof typeof PEOPLE;

/** A fresh browser for one person, signed in through the sign-in page. */
export async function signedIn(
	browser: Browser,
	who: Person,
	viewport?: { width: number; height: number },
) {
	const context = await browser.newContext(viewport === undefined ? {} : { viewport });
	const page = await context.newPage();
	await page.goto("/sign-in");
	await page.getByLabel("Username").fill(PEOPLE[who].username);
	await page.getByLabel("Password").fill(PEOPLE[who].password);
	await page.getByRole("button", { name: "Sign in" }).click();
	await expect(
		page.getByRole("button", { name: `Signed in as ${PEOPLE[who].username}` }),
	).toBeVisible();
	return page;
}

/** Opens the seeded campaign from the home page and returns its id. */
export async function openCampaign(page: Page, name = "Ashfall"): Promise<string> {
	await page.goto("/");
	await page.getByRole("link", { name }).first().click();
	await page.waitForURL(/\/campaigns\/[^/]+$/);
	return page.url().split("/campaigns/")[1] ?? "";
}

/** No accessibility violations on what the page shows now (E13.1). */
export async function expectAccessible(page: Page, label: string) {
	// React Aria's live announcer is a hidden helper outside the app's markup.
	const results = await new AxeBuilder({ page }).exclude("[data-live-announcer]").analyze();
	const found = results.violations.map(
		(v) =>
			`${v.id} (${v.impact}): ${v.nodes.map((n) => `${n.target.join(" ")} ${n.html.slice(0, 160)}`).join(", ")}`,
	);
	expect(found, `axe on ${label}`).toEqual([]);
}
