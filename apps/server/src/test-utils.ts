import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { DestinationStream } from "pino";

export const MIGRATIONS_FOLDER = resolve(import.meta.dir, "../drizzle");

/** A fresh temporary directory, removed by the returned cleanup function. */
export function tempDir(prefix = "arathos-test-"): { path: string; cleanup: () => void } {
	const path = mkdtempSync(join(tmpdir(), prefix));
	return { path, cleanup: () => rmSync(path, { recursive: true, force: true }) };
}

/** A pino destination that keeps every line, parsed, for assertions. */
export function memoryStream(): DestinationStream & { lines: Record<string, unknown>[] } {
	const lines: Record<string, unknown>[] = [];
	return {
		lines,
		write(line: string) {
			lines.push(JSON.parse(line) as Record<string, unknown>);
		},
	};
}
