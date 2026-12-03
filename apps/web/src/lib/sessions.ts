import {
	type CorrelationId,
	joinResponseSchema,
	sessionViewSchema,
	startSessionResponseSchema,
} from "@arathos/shared";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { apiRequest } from "./api.ts";

const enc = encodeURIComponent;
const noContent = z.undefined();
const withId = (correlationId?: CorrelationId) =>
	correlationId === undefined ? {} : { correlationId };
const base = (campaignId: string) => `/api/campaigns/${enc(campaignId)}/session`;

// Under the campaign's key: any change to the campaign (or its session) refreshes it.
export const sessionQuery = (campaignId: string) =>
	queryOptions({
		queryKey: ["campaigns", campaignId, "session"] as const,
		queryFn: () => apiRequest(base(campaignId), sessionViewSchema),
	});

export const startSession = (campaignId: string, correlationId?: CorrelationId) =>
	apiRequest(base(campaignId), startSessionResponseSchema, {
		init: { method: "POST" },
		...withId(correlationId),
	});

export const regenerateCode = (campaignId: string, correlationId?: CorrelationId) =>
	apiRequest(`${base(campaignId)}/code`, startSessionResponseSchema, {
		init: { method: "POST" },
		...withId(correlationId),
	});

export const endSession = (campaignId: string, correlationId?: CorrelationId) =>
	apiRequest(base(campaignId), noContent, { init: { method: "DELETE" }, ...withId(correlationId) });

export const removeFromSession = (
	campaignId: string,
	kind: "members" | "displays",
	id: string,
	correlationId?: CorrelationId,
) =>
	apiRequest(`${base(campaignId)}/${kind}/${enc(id)}`, noContent, {
		init: { method: "DELETE" },
		...withId(correlationId),
	});

export const joinSession = (code: string, correlationId?: CorrelationId) =>
	apiRequest("/api/sessions/join", joinResponseSchema, {
		init: {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ code }),
		},
		...withId(correlationId),
	});

/** Displays have no account: this checks a code before connecting (E7.2). */
export const checkDisplayCode = (code: string) =>
	apiRequest(`/api/display/check/${enc(code)}`, noContent);
