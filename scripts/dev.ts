/**
 * `bun run dev`: the API (with --watch) and Vite side by side. Replaces
 * `bun run --filter … dev`, which doesn't pass Ctrl+C on to its processes on Windows.
 *
 * Every run starts from the seeded table (ADR 0034): the dev data folder,
 * `apps/server/dev-data`, is wiped, the server makes the admin, and `scripts/seed.ts`
 * adds people, campaigns, pages and widgets. `bun run dev --keep` keeps what's there.
 * The real data folder, `apps/server/data`, is never touched.
 *
 * Ctrl+C stops both. If either stops on its own, the other is stopped too.
 */
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { PEOPLE, seed } from "./seed.ts";

const root = join(import.meta.dir, "..");
const DEV_DATA_DIR = join(root, "apps", "server", "dev-data");
const keep = process.argv.includes("--keep");
const port = Number(process.env["PORT"] ?? 3000);

const fresh = !keep || !existsSync(DEV_DATA_DIR);
if (!keep) {
	try {
		rmSync(DEV_DATA_DIR, { recursive: true, force: true });
	} catch {
		console.error(
			"Couldn't reset apps/server/dev-data: is another `bun run dev` still running? Stop it, or use `bun run dev --keep`.",
		);
		process.exit(1);
	}
}

const processes: Subprocess[] = [
	// Started from the root so --watch also follows packages/shared.
	Bun.spawn(["bun", "--watch", join("apps", "server", "src", "index.ts")], {
		cwd: root,
		stdio: ["ignore", "inherit", "inherit"],
		env: {
			...process.env,
			DATA_DIR: DEV_DATA_DIR,
			ADMIN_USERNAME: PEOPLE.admin.username,
			ADMIN_PASSWORD: PEOPLE.admin.password,
		},
	}),
	Bun.spawn(["bun", "x", "vite"], {
		cwd: join(root, "apps", "web"),
		stdio: ["ignore", "inherit", "inherit"],
	}),
];

/** Ends a process and everything it started. */
function kill(child: Subprocess): void {
	if (child.exitCode !== null) return;
	if (process.platform === "win32") {
		Bun.spawnSync(["taskkill", "/pid", String(child.pid), "/T", "/F"], {
			stdio: ["ignore", "ignore", "ignore"],
		});
	} else {
		child.kill("SIGTERM");
	}
}

let stopping = false;
function stop(code = 0): void {
	if (stopping) process.exit(code);
	stopping = true;
	for (const child of processes) kill(child);
	setTimeout(() => process.exit(code), 3000).unref();
	void Promise.all(processes.map((child) => child.exited)).then(() => process.exit(code));
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
for (const child of processes) {
	void child.exited.then((code) => {
		if (!stopping) stop(code ?? 1);
	});
}

if (fresh) void seedWhenUp();

/** Waits for the API, then seeds it once and prints who can sign in. */
async function seedWhenUp(): Promise<void> {
	const base = `http://localhost:${port}`;
	for (let i = 0; i < 120 && !stopping; i++) {
		const up = await fetch(`${base}/api/health`).then(
			(r) => r.ok,
			() => false,
		);
		if (up) {
			try {
				await seed(base);
				console.log(`\nSeeded the dev data. Sign in at http://localhost:5173 as:`);
				for (const [role, person] of Object.entries(PEOPLE)) {
					console.log(`  ${role.padEnd(6)} ${person.username.padEnd(6)} ${person.password}`);
				}
				console.log("");
			} catch (error) {
				console.error("Seeding the dev data failed:", error);
			}
			return;
		}
		await Bun.sleep(500);
	}
}
