import {
	accountSearchResponseSchema,
	type CorrelationId,
	campaignSettingsSchema,
	campaignSummarySchema,
	listCampaignsResponseSchema,
	listMembersResponseSchema,
	memberSchema,
	type Role,
	type UpdateCampaignSettingsRequest,
} from "@arathos/shared";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { apiRequest } from "./api.ts";

const noContent = z.undefined();

const json = (method: string, body: unknown): RequestInit => ({
	method,
	headers: { "content-type": "application/json" },
	body: JSON.stringify(body),
});
const withId = (correlationId?: CorrelationId) =>
	correlationId === undefined ? {} : { correlationId };

export const campaignsQuery = queryOptions({
	queryKey: ["campaigns"] as const,
	queryFn: () => apiRequest("/api/campaigns", listCampaignsResponseSchema).then((r) => r.campaigns),
});

export const createCampaign = (name: string, correlationId?: CorrelationId) =>
	apiRequest("/api/campaigns", campaignSummarySchema, {
		init: json("POST", { name }),
		...withId(correlationId),
	});

const settingsPath = (id: string) => `/api/campaigns/${encodeURIComponent(id)}/settings`;

export const campaignSettingsQuery = (id: string) =>
	queryOptions({
		queryKey: ["campaigns", id, "settings"] as const,
		queryFn: () => apiRequest(settingsPath(id), campaignSettingsSchema),
	});

export const updateCampaignSettings = (
	id: string,
	changes: UpdateCampaignSettingsRequest,
	correlationId?: CorrelationId,
) =>
	apiRequest(settingsPath(id), campaignSettingsSchema, {
		init: json("PATCH", changes),
		...withId(correlationId),
	});

const base = (id: string) => `/api/campaigns/${encodeURIComponent(id)}`;

export const campaignQuery = (id: string) =>
	queryOptions({
		queryKey: ["campaigns", id] as const,
		queryFn: () => apiRequest(base(id), campaignSummarySchema),
	});

export const membersQuery = (id: string) =>
	queryOptions({
		queryKey: ["campaigns", id, "members"] as const,
		queryFn: () =>
			apiRequest(`${base(id)}/members`, listMembersResponseSchema).then((r) => r.members),
	});

export const accountSearchQuery = (id: string, q: string) =>
	queryOptions({
		queryKey: ["campaigns", id, "account-search", q] as const,
		queryFn: () =>
			apiRequest(
				`${base(id)}/account-search?q=${encodeURIComponent(q)}`,
				accountSearchResponseSchema,
			).then((r) => r.accounts),
		enabled: q.trim() !== "",
	});

export const addMember = (id: string, userId: string, correlationId?: CorrelationId) =>
	apiRequest(`${base(id)}/members`, memberSchema, {
		init: json("POST", { userId }),
		...withId(correlationId),
	});

export const changeRole = (id: string, userId: string, role: Role, correlationId?: CorrelationId) =>
	apiRequest(`${base(id)}/members/${encodeURIComponent(userId)}`, noContent, {
		init: json("PATCH", { role }),
		...withId(correlationId),
	});

export const removeMember = (id: string, userId: string, correlationId?: CorrelationId) =>
	apiRequest(`${base(id)}/members/${encodeURIComponent(userId)}`, noContent, {
		init: { method: "DELETE" },
		...withId(correlationId),
	});
