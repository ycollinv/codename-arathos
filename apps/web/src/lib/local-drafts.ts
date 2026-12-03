/**
 * Unsaved section text kept in this browser (E10.5), so writing survives a dropped
 * connection, a lost lock or a reload. The server draft (E5.7) stays the main copy; this
 * one fills in when the server has none. Storage can be missing or full: then it's skipped.
 */
export interface LocalDraft {
	title: string;
	markdown: string;
	/** The section version the text started from. */
	baseVersion: number;
}

const key = (userId: string, sectionId: string) => `arathos:draft:${userId}:${sectionId}`;

export function keepLocalDraft(userId: string, sectionId: string, draft: LocalDraft): void {
	try {
		localStorage.setItem(key(userId, sectionId), JSON.stringify(draft));
	} catch {
		// No storage: the server draft still applies.
	}
}

export function localDraft(userId: string, sectionId: string): LocalDraft | null {
	try {
		const raw = localStorage.getItem(key(userId, sectionId));
		if (raw === null) return null;
		const parsed = JSON.parse(raw) as Partial<LocalDraft>;
		return typeof parsed.title === "string" &&
			typeof parsed.markdown === "string" &&
			typeof parsed.baseVersion === "number"
			? { title: parsed.title, markdown: parsed.markdown, baseVersion: parsed.baseVersion }
			: null;
	} catch {
		return null;
	}
}

export function dropLocalDraft(userId: string, sectionId: string): void {
	try {
		localStorage.removeItem(key(userId, sectionId));
	} catch {
		// Nothing to drop.
	}
}
