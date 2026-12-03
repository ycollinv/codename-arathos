/**
 * Counts failures per key in a fixed window, in memory (ADR 0014). After `limit`
 * failures, the key is limited until its window ends. Restarting the server resets it.
 */
export class RateLimiter {
	private readonly windows = new Map<string, { count: number; resetAt: number }>();

	constructor(
		readonly limit: number,
		readonly windowMs: number,
		private readonly now: () => number = Date.now,
	) {}

	isLimited(key: string): boolean {
		return (this.current(key)?.count ?? 0) >= this.limit;
	}

	/** Records one failure for the key. */
	hit(key: string): void {
		const window = this.current(key);
		if (window === undefined) {
			if (this.windows.size >= 10_000) this.prune();
			this.windows.set(key, { count: 1, resetAt: this.now() + this.windowMs });
		} else {
			window.count += 1;
		}
	}

	reset(key: string): void {
		this.windows.delete(key);
	}

	/** Forgets windows that have ended. */
	prune(): void {
		const now = this.now();
		for (const [key, window] of this.windows) if (window.resetAt <= now) this.windows.delete(key);
	}

	private current(key: string) {
		const window = this.windows.get(key);
		if (window !== undefined && window.resetAt <= this.now()) {
			this.windows.delete(key);
			return undefined;
		}
		return window;
	}
}

export const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;

/** The limiters the spec asks for (story E2.2, E11.6). */
export function createRateLimiters(now: () => number = Date.now) {
	return {
		/** Failed sign-ins per username. */
		signInAccount: new RateLimiter(5, SIGN_IN_WINDOW_MS, now),
		/** Failed sign-ins and sign-up attempts per IP address. */
		ip: new RateLimiter(20, SIGN_IN_WINDOW_MS, now),
		/** Wrong room codes when joining, per account and per IP (E7.3, ADR 0026). */
		joinAccount: new RateLimiter(10, SIGN_IN_WINDOW_MS, now),
		joinIp: new RateLimiter(20, SIGN_IN_WINDOW_MS, now),
		/** Wrong room codes typed on a display, per IP (E7.2). */
		displayIp: new RateLimiter(20, SIGN_IN_WINDOW_MS, now),
	};
}
export type RateLimiters = ReturnType<typeof createRateLimiters>;
