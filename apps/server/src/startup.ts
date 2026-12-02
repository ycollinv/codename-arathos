import { appLabel } from "@arathos/shared";

/** Placeholder startup message; the Hono server replaces this entry point in milestone 1.2. */
export function startupMessage(version: string): string {
	return `${appLabel(version)} server: skeleton only, nothing to serve yet`;
}
