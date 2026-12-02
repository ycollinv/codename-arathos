import {
	accountsResponseSchema,
	type ChangePasswordRequest,
	type CorrelationId,
	createInviteResponseSchema,
	inviteCheckResponseSchema,
	listInvitesResponseSchema,
	meResponseSchema,
	type PublicUser,
	type SignInRequest,
	type SignUpRequest,
} from "@arathos/shared";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { ApiError, apiRequest } from "./api.ts";
import { clearTabAccount, getTabAccount, setTabAccount } from "./tab-account.ts";

const noContent = z.undefined();

function json(method: string, body?: unknown): RequestInit {
	return body === undefined
		? { method }
		: { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

const withId = (correlationId?: CorrelationId) =>
	correlationId === undefined ? {} : { correlationId };

export const meQuery = queryOptions({
	queryKey: ["me"] as const,
	queryFn: () => apiRequest("/api/auth/me", meResponseSchema).then((r) => r.user),
	staleTime: 5 * 60 * 1000,
});

/** The accounts signed in in this browser, and the one used last (ADR 0014). */
export const accountsQuery = queryOptions({
	queryKey: ["accounts"] as const,
	queryFn: () => apiRequest("/api/auth/accounts", accountsResponseSchema),
	staleTime: 0,
});

/**
 * The user this tab acts as, or null when it has none. A new tab starts on the browser's
 * last-used account. Other failures throw.
 */
export async function fetchMe(queryClient: QueryClient): Promise<PublicUser | null> {
	if (getTabAccount() === undefined) {
		const { accounts, lastUsed } = await queryClient.fetchQuery(accountsQuery);
		const pick = lastUsed ?? accounts[0]?.id;
		if (pick === undefined) return null;
		setTabAccount(pick);
	}
	try {
		return await queryClient.fetchQuery(meQuery);
	} catch (error) {
		if (error instanceof ApiError && error.code === "auth.unauthenticated") {
			// This tab's account was signed out (here or in another tab).
			clearTabAccount();
			return null;
		}
		throw error;
	}
}

/**
 * Makes this tab act as another account. Every other cached answer belonged to the old
 * account, so it is dropped and, where on screen, fetched again as the new one.
 */
export function switchToAccount(queryClient: QueryClient, user: PublicUser): void {
	setTabAccount(user.id);
	queryClient.setQueryData(meQuery.queryKey, user);
	void queryClient.resetQueries({ predicate: (query) => query.queryKey[0] !== "me" });
}

export const signIn = (body: SignInRequest, correlationId?: CorrelationId) =>
	apiRequest("/api/auth/sign-in", meResponseSchema, {
		init: json("POST", body),
		...withId(correlationId),
	}).then((r) => r.user);

export const signOut = (correlationId?: CorrelationId) =>
	apiRequest("/api/auth/sign-out", noContent, { init: json("POST"), ...withId(correlationId) });

export const changePassword = (body: ChangePasswordRequest, correlationId?: CorrelationId) =>
	apiRequest("/api/auth/password", noContent, {
		init: json("POST", body),
		...withId(correlationId),
	});

export const checkInvite = (token: string) =>
	apiRequest(`/api/invites/${encodeURIComponent(token)}`, inviteCheckResponseSchema);

export const acceptInvite = (token: string, body: SignUpRequest, correlationId?: CorrelationId) =>
	apiRequest(`/api/invites/${encodeURIComponent(token)}/accept`, meResponseSchema, {
		init: json("POST", body),
		...withId(correlationId),
	}).then((r) => r.user);

export const adminInvitesQuery = queryOptions({
	queryKey: ["admin", "invites"] as const,
	queryFn: () => apiRequest("/api/admin/invites", listInvitesResponseSchema).then((r) => r.invites),
});

export const createInvite = (correlationId?: CorrelationId) =>
	apiRequest("/api/admin/invites", createInviteResponseSchema, {
		init: json("POST"),
		...withId(correlationId),
	});

export const revokeInvite = (id: string, correlationId?: CorrelationId) =>
	apiRequest(`/api/admin/invites/${encodeURIComponent(id)}`, noContent, {
		init: json("DELETE"),
		...withId(correlationId),
	});

/** Only same-site paths are followed after sign-in, so a link can't send users elsewhere. */
export function safeRedirect(target: string | undefined): string {
	if (target === undefined || !target.startsWith("/") || target.startsWith("//")) return "/";
	return target;
}
