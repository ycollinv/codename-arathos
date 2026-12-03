import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env["E2E_PORT"] ?? 4173);

/**
 * End-to-end tests (E13.1): the built app, a DM, two players and a display in one run,
 * plus axe checks on every page and dialog. `bun run e2e` builds and runs them.
 * E2E_CHROME=1 uses the installed Chrome instead of Playwright's own Chromium.
 */
export default defineConfig({
	testDir: "tests",
	fullyParallel: false,
	workers: 1,
	retries: process.env["CI"] ? 1 : 0,
	reporter: process.env["CI"] ? [["github"], ["list"]] : "list",
	timeout: 60_000,
	use: {
		baseURL: `http://localhost:${PORT}`,
		trace: "retain-on-failure",
		...devices["Desktop Chrome"],
		...(process.env["E2E_CHROME"] ? { channel: "chrome" } : {}),
	},
	webServer: {
		command: "bun server.ts",
		url: `http://localhost:${PORT}/api/health`,
		reuseExistingServer: false,
		stdout: "pipe",
		timeout: 60_000,
	},
});
