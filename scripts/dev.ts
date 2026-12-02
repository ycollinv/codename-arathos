/**
 * `bun run dev`: the API (with --watch) and Vite side by side. Replaces
 * `bun run --filter … dev`, which doesn't pass Ctrl+C on to its processes on Windows.
 *
 * Ctrl+C stops both. If either stops on its own, the other is stopped too.
 */
import { join } from "node:path";
import type { Subprocess } from "bun";

const root = join(import.meta.dir, "..");

const processes: Subprocess[] = [
	// Started from the root so --watch also follows packages/shared.
	Bun.spawn(["bun", "--watch", join("apps", "server", "src", "index.ts")], {
		cwd: root,
		stdio: ["ignore", "inherit", "inherit"],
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
