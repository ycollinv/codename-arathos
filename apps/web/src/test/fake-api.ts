import type { ErrorCode, PublicUser } from "@arathos/shared";
import { vi } from "vitest";

export const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export const noContent = () => new Response(null, { status: 204 });

export const apiError = (code: ErrorCode, status: number) =>
	json({ error: { code, correlationId: "server-corr-1" } }, status);

export interface FakeCall {
	method: string;
	path: string;
	headers: Headers;
	body: unknown;
}

type Handler = (call: FakeCall) => Response | Promise<Response>;

/**
 * Replaces fetch with a tiny fake server: "METHOD /path" → handler. Unknown routes are
 * 404s. Returns the recorded calls.
 */
export function fakeApi(routes: Record<string, Handler>) {
	const calls: FakeCall[] = [];
	const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const call: FakeCall = {
			method: init.method ?? "GET",
			path: String(input),
			headers: new Headers(init.headers),
			body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
		};
		calls.push(call);
		const handler = routes[`${call.method} ${call.path}`];
		return handler === undefined ? apiError("common.not_found", 404) : handler(call);
	});
	vi.stubGlobal("fetch", fetch);
	return { fetch, calls, routes };
}

export const player: PublicUser = { id: "u-player", username: "mira", isAdmin: false };
export const admin: PublicUser = { id: "u-admin", username: "yannik", isAdmin: true };

/**
 * Routes for a browser signed in to these accounts (the first is the last used) and a
 * healthy server. Like the real one, `me` answers as the account the request names.
 */
export function signedInAs(...users: PublicUser[]): Record<string, Handler> {
	return {
		"GET /api/auth/accounts": () => json({ accounts: users, lastUsed: users[0]?.id ?? null }),
		"GET /api/auth/me": (call) => {
			const named = call.headers.get("x-arathos-account");
			const user = named === null ? users[0] : users.find((u) => u.id === named);
			return user === undefined ? apiError("auth.unauthenticated", 401) : json({ user });
		},
		"GET /api/health": () => json({ status: "ok", version: "1.2.3" }),
		"GET /api/campaigns": () => json({ campaigns: [] }),
	};
}

export const signedOut: Record<string, Handler> = signedInAs();
