/**
 * Code shared by the server, the web app and the widget packages:
 * Zod schemas, protocol types and error codes live here.
 */

export const APP_NAME = "Arathos";

/** Builds the label shown for the running build, e.g. "Arathos 0.1.0". */
export function appLabel(version: string): string {
	const trimmed = version.trim();
	return trimmed === "" ? APP_NAME : `${APP_NAME} ${trimmed}`;
}
