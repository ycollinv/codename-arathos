import {
	adminPagesResponseSchema,
	type CorrelationId,
	type CreateSectionRequest,
	campaignChoicesResponseSchema,
	listPagesResponseSchema,
	pageSummarySchema,
	pageViewSchema,
	shareCandidatesResponseSchema,
	type UpdateSectionRequest,
	type Visibility,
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
const enc = encodeURIComponent;

/** A page or a section, addressed through the current campaign (ADR 0020). */
export interface ResourceRef {
	campaignId: string;
	kind: "pages" | "sections";
	id: string;
}

const pagesPath = (campaignId: string) => `/api/campaigns/${enc(campaignId)}/pages`;
const resourcePath = (r: ResourceRef) =>
	`/api/campaigns/${enc(r.campaignId)}/${r.kind}/${enc(r.id)}`;

// Page queries live under the campaign's key, so any change to the campaign refreshes them.
export const pagesQuery = (campaignId: string) =>
	queryOptions({
		queryKey: ["campaigns", campaignId, "pages"] as const,
		queryFn: () => apiRequest(pagesPath(campaignId), listPagesResponseSchema).then((r) => r.pages),
	});

export const pageQuery = (campaignId: string, pageId: string) =>
	queryOptions({
		queryKey: ["campaigns", campaignId, "pages", pageId] as const,
		queryFn: () => apiRequest(`${pagesPath(campaignId)}/${enc(pageId)}`, pageViewSchema),
	});

export const shareCandidatesQuery = (r: ResourceRef) =>
	queryOptions({
		queryKey: ["campaigns", r.campaignId, r.kind, r.id, "share-candidates"] as const,
		queryFn: () =>
			apiRequest(`${resourcePath(r)}/share-candidates`, shareCandidatesResponseSchema).then(
				(x) => x.people,
			),
	});

export const campaignChoicesQuery = (campaignId: string, pageId: string) =>
	queryOptions({
		queryKey: ["campaigns", campaignId, "pages", pageId, "campaign-choices"] as const,
		queryFn: () =>
			apiRequest(
				`${pagesPath(campaignId)}/${enc(pageId)}/campaign-choices`,
				campaignChoicesResponseSchema,
			).then((x) => x.campaigns),
	});

export const createPage = (campaignId: string, title: string, correlationId?: CorrelationId) =>
	apiRequest(pagesPath(campaignId), pageSummarySchema, {
		init: json("POST", { title }),
		...withId(correlationId),
	});

export const setVisibility = (
	r: ResourceRef,
	visibility: Visibility,
	correlationId?: CorrelationId,
) =>
	apiRequest(`${resourcePath(r)}/visibility`, noContent, {
		init: json("PUT", { visibility }),
		...withId(correlationId),
	});

export const moveHome = (r: ResourceRef, campaignId: string, correlationId?: CorrelationId) =>
	apiRequest(`${resourcePath(r)}/home`, noContent, {
		init: json("PUT", { campaignId }),
		...withId(correlationId),
	});

export const share = (r: ResourceRef, userId: string, correlationId?: CorrelationId) =>
	apiRequest(`${resourcePath(r)}/shares`, noContent, {
		init: json("POST", { userId }),
		...withId(correlationId),
	});

export const unshare = (r: ResourceRef, userId: string, correlationId?: CorrelationId) =>
	apiRequest(`${resourcePath(r)}/shares/${enc(userId)}`, noContent, {
		init: { method: "DELETE" },
		...withId(correlationId),
	});

export const addToCampaign = (
	campaignId: string,
	pageId: string,
	targetCampaignId: string,
	correlationId?: CorrelationId,
) =>
	apiRequest(`${pagesPath(campaignId)}/${enc(pageId)}/campaigns`, noContent, {
		init: json("POST", { campaignId: targetCampaignId }),
		...withId(correlationId),
	});

export const adminPagesQuery = queryOptions({
	queryKey: ["admin", "pages"] as const,
	queryFn: () => apiRequest("/api/admin/pages", adminPagesResponseSchema).then((r) => r.pages),
});

export const adminRemoveCampaign = (
	pageId: string,
	campaignId: string,
	correlationId?: CorrelationId,
) =>
	apiRequest(`/api/admin/pages/${enc(pageId)}/campaigns/${enc(campaignId)}`, noContent, {
		init: { method: "DELETE" },
		...withId(correlationId),
	});

export const createSection = (
	campaignId: string,
	pageId: string,
	body: CreateSectionRequest,
	correlationId?: CorrelationId,
) =>
	apiRequest(`${pagesPath(campaignId)}/${enc(pageId)}/sections`, z.object({ id: z.string() }), {
		init: json("POST", body),
		...withId(correlationId),
	});

export const updateSection = (
	campaignId: string,
	sectionId: string,
	body: UpdateSectionRequest,
	correlationId?: CorrelationId,
) =>
	apiRequest(`/api/campaigns/${enc(campaignId)}/sections/${enc(sectionId)}`, noContent, {
		init: json("PUT", body),
		...withId(correlationId),
	});

export const moveSection = (
	campaignId: string,
	sectionId: string,
	direction: "up" | "down",
	correlationId?: CorrelationId,
) =>
	apiRequest(`/api/campaigns/${enc(campaignId)}/sections/${enc(sectionId)}/position`, noContent, {
		init: json("PUT", { direction }),
		...withId(correlationId),
	});
