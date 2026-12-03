/**
 * Starts the built app for end-to-end tests (E13.1): a fresh data folder, an admin, and a
 * small seeded table: a DM, two players, a campaign, pages and widgets.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadConfig } from "../apps/server/src/config.ts";
import { startServer } from "../apps/server/src/server.ts";
import { seed } from "../scripts/seed.ts";

const PORT = Number(process.env["E2E_PORT"] ?? 4173);
const config = loadConfig({
	DATA_DIR: mkdtempSync(join(tmpdir(), "arathos-e2e-")),
	ADMIN_USERNAME: "admin",
	ADMIN_PASSWORD: "admin-password",
	LOG_LEVEL: "warn",
	// Every test browser shares one address; rate limits are per test run here.
	TRUST_PROXY: "false",
});
const server = await startServer(
	{ ...config, port: PORT, host: "127.0.0.1" },
	resolve(import.meta.dir, "../apps/server/drizzle"),
);
await seed(`http://localhost:${PORT}`);
console.log(`e2e server ready on ${server.url}`);
