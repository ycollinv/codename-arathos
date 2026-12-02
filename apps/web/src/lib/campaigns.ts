import {
	type CorrelationId,
	campaignSettingsSchema,
	campaignSummarySchema,
	listCampaignsResponseSchema,
	type UpdateCampaignSettingsRequest,
} from "@arathos/shared";
import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./api.ts";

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
