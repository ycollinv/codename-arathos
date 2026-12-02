/**
 * The account this tab acts as (ADR 0014). It lives in sessionStorage, which belongs to
 * one tab, so two tabs can act as two accounts. Only the user id is kept here; the
 * session tokens stay in HTTP-only cookies that scripts can't read.
 */
const KEY = "arathos.account";

/** Kept in memory too, for browsers where sessionStorage is unavailable. */
let fallback: string | undefined;

export function getTabAccount(): string | undefined {
	try {
		return sessionStorage.getItem(KEY) ?? undefined;
	} catch {
		return fallback;
	}
}

export function setTabAccount(userId: string): void {
	fallback = userId;
	try {
		sessionStorage.setItem(KEY, userId);
	} catch {
		// Private modes may refuse storage; the in-memory copy lasts for this page.
	}
}

export function clearTabAccount(): void {
	fallback = undefined;
	try {
		sessionStorage.removeItem(KEY);
	} catch {
		// See setTabAccount.
	}
}
