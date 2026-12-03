import {
	addWidgetResponseSchema,
	type CorrelationId,
	createSceneResponseSchema,
	type DashboardKind,
	type DashboardLayout,
	type DisplayLayout,
	dashboardViewSchema,
	sceneListSchema,
	type WidgetType,
} from "@arathos/shared";
import { queryOptions } from "@tanstack/react-query";
import { z } from "zod";
import { apiRequest } from "./api.ts";

const enc = encodeURIComponent;
const noContent = z.undefined();
const withId = (correlationId?: CorrelationId) =>
	correlationId === undefined ? {} : { correlationId };
const base = (campaignId: string) => `/api/campaigns/${enc(campaignId)}`;
const jsonInit = (method: string, body: unknown): RequestInit => ({
	method,
	headers: { "content-type": "application/json" },
	body: JSON.stringify(body),
});

// Under the campaign's key: any change to the campaign refreshes it (E10.1).
export const dashboardQuery = (campaignId: string) =>
	queryOptions({
		queryKey: ["campaigns", campaignId, "dashboard"] as const,
		queryFn: () => apiRequest(`${base(campaignId)}/dashboard`, dashboardViewSchema),
	});

export const addWidget = (campaignId: string, type: WidgetType, correlationId?: CorrelationId) =>
	apiRequest(`${base(campaignId)}/widgets`, addWidgetResponseSchema, {
		init: jsonInit("POST", { type }),
		...withId(correlationId),
	});

export const updateWidget = (
	campaignId: string,
	widgetId: string,
	change: { enabled?: boolean; showOnPlayer?: boolean },
	correlationId?: CorrelationId,
) =>
	apiRequest(`${base(campaignId)}/widgets/${enc(widgetId)}`, noContent, {
		init: jsonInit("PATCH", change),
		...withId(correlationId),
	});

export const removeWidget = (campaignId: string, widgetId: string, correlationId?: CorrelationId) =>
	apiRequest(`${base(campaignId)}/widgets/${enc(widgetId)}`, noContent, {
		init: { method: "DELETE" },
		...withId(correlationId),
	});

export const saveLayout = (
	campaignId: string,
	kind: DashboardKind,
	layout: DashboardLayout,
	correlationId?: CorrelationId,
) =>
	apiRequest(`${base(campaignId)}/dashboard/layouts/${kind}`, noContent, {
		init: jsonInit("PUT", { layout }),
		...withId(correlationId),
	});

/** Layouts are saved this long after the last drag, resize or move. */
export const SAVE_DELAY_MS = 400;

export const saveDisplayLayout = (
	campaignId: string,
	layout: DisplayLayout,
	correlationId?: CorrelationId,
) =>
	apiRequest(`${base(campaignId)}/display/layout`, noContent, {
		init: jsonInit("PUT", { layout }),
		...withId(correlationId),
	});

const scenePath = (campaignId: string, sceneId: string) =>
	`${base(campaignId)}/scenes/${enc(sceneId)}`;

export const scenesQuery = (campaignId: string) =>
	queryOptions({
		queryKey: ["campaigns", campaignId, "scenes"] as const,
		queryFn: () => apiRequest(`${base(campaignId)}/scenes`, sceneListSchema),
	});

export const createScene = (campaignId: string, name: string, correlationId?: CorrelationId) =>
	apiRequest(`${base(campaignId)}/scenes`, createSceneResponseSchema, {
		init: jsonInit("POST", { name }),
		...withId(correlationId),
	});

export const renameScene = (
	campaignId: string,
	sceneId: string,
	name: string,
	correlationId?: CorrelationId,
) =>
	apiRequest(scenePath(campaignId, sceneId), noContent, {
		init: jsonInit("PATCH", { name }),
		...withId(correlationId),
	});

/** Replaces the scene's setup with the current one. */
export const updateScene = (campaignId: string, sceneId: string, correlationId?: CorrelationId) =>
	apiRequest(`${scenePath(campaignId, sceneId)}/setup`, noContent, {
		init: { method: "PUT" },
		...withId(correlationId),
	});

export const deleteScene = (campaignId: string, sceneId: string, correlationId?: CorrelationId) =>
	apiRequest(scenePath(campaignId, sceneId), noContent, {
		init: { method: "DELETE" },
		...withId(correlationId),
	});

export const activateScene = (campaignId: string, sceneId: string, correlationId?: CorrelationId) =>
	apiRequest(`${scenePath(campaignId, sceneId)}/activate`, noContent, {
		init: { method: "POST" },
		...withId(correlationId),
	});
