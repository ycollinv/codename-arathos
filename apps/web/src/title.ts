import { appLabel } from "@arathos/shared";

/** Placeholder document title; the Vite + React app replaces this entry point in milestone 1.2. */
export function documentTitle(version: string): string {
	return appLabel(version);
}
