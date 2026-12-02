import {
	ACCOUNT_QUERY_PARAM,
	type CorrelationId,
	createResetLinkResponseSchema,
	type LogQuery,
	listUsersResponseSchema,
	logPageSchema,
	resetCheckResponseSchema,
} from "@arathos/shared";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { apiRequest } from "./api.ts";
import { getTabAccount } from "./tab-account.ts";

const noContent = z.undefined();
const withId = (correlationId?: CorrelationId) =>
	correlationId === undefined ? {} : { correlationId };

export const adminUsersQuery = queryOptions({
	queryKey: ["admin", "users"] as const,
	queryFn: () => apiRequest("/api/admin/users", listUsersResponseSchema).then((r) => r.users),
});

const userAction = (id: string, action: "disable" | "enable" | "reset-link") =>
	`/api/admin/users/${encodeURIComponent(id)}/${action}`;

export const disableUser = (id: string, correlationId?: CorrelationId) =>
	apiRequest(userAction(id, "disable"), noContent, {
		init: { method: "POST" },
		...withId(correlationId),
	});

export const enableUser = (id: string, correlationId?: CorrelationId) =>
	apiRequest(userAction(id, "enable"), noContent, {
		init: { method: "POST" },
		...withId(correlationId),
	});

export const createResetLink = (id: string, correlationId?: CorrelationId) =>
	apiRequest(userAction(id, "reset-link"), createResetLinkResponseSchema, {
		init: { method: "POST" },
		...withId(correlationId),
	});

export const checkResetLink = (token: string) =>
	apiRequest(`/api/password-resets/${encodeURIComponent(token)}`, resetCheckResponseSchema);

export const submitResetLink = (token: string, password: string, correlationId?: CorrelationId) =>
	apiRequest(`/api/password-resets/${encodeURIComponent(token)}`, noContent, {
		init: {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ password }),
		},
		...withId(correlationId),
	});

/** The query string for the log viewer's filters; empty values are left out. */
export function logQueryString(filters: LogQuery): string {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(filters)) {
		if (value !== undefined && value !== "") params.set(key, String(value));
	}
	const query = params.toString();
	return query === "" ? "" : `?${query}`;
}

export const fetchLogPage = (filters: LogQuery) =>
	apiRequest(`/api/admin/logs${logQueryString(filters)}`, logPageSchema);

/**
 * The backup download is a plain link (the browser saves the file), so it names this tab's
 * account in the URL rather than a header.
 */
export function backupUrl(): string {
	const account = getTabAccount();
	return account === undefined
		? "/api/admin/backup"
		: `/api/admin/backup?${ACCOUNT_QUERY_PARAM}=${encodeURIComponent(account)}`;
}

export const restoreBackup = (file: Blob, correlationId?: CorrelationId) =>
	apiRequest("/api/admin/restore", noContent, {
		init: { method: "POST", headers: { "content-type": "application/gzip" }, body: file },
		...withId(correlationId),
	});
