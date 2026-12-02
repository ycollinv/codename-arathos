import {
	type CampaignSettings,
	type CampaignSummary,
	createCampaignRequestSchema,
	type ListCampaignsResponse,
	updateCampaignSettingsRequestSchema,
} from "@arathos/shared";
import { Hono } from "hono";
import type { CampaignService } from "../campaigns/service.ts";
import { readJson } from "./security.ts";
import { type AppEnv, currentAuth, requireUser } from "./session.ts";

/** `/api/campaigns/*` (stories E2.6, E3.1, E3.2). */
export function campaignRoutes(deps: { campaigns: CampaignService }): Hono<AppEnv> {
	const { campaigns } = deps;
	const routes = new Hono<AppEnv>();
	routes.use("/campaigns/*", requireUser);
	routes.use("/campaigns", requireUser);

	routes.get("/campaigns", (c) =>
		c.json<ListCampaignsResponse>({ campaigns: campaigns.listFor(currentAuth(c).user.id) }),
	);

	routes.post("/campaigns", async (c) => {
		const { name } = await readJson(c, createCampaignRequestSchema);
		return c.json<CampaignSummary>(campaigns.create(currentAuth(c).user.id, name), 201);
	});

	routes.get("/campaigns/:id", (c) =>
		c.json<CampaignSummary>(campaigns.summaryFor(c.req.param("id"), currentAuth(c).user.id)),
	);

	routes.get("/campaigns/:id/settings", (c) =>
		c.json<CampaignSettings>(campaigns.settings(c.req.param("id"), currentAuth(c).user.id)),
	);

	routes.patch("/campaigns/:id/settings", async (c) => {
		const userId = currentAuth(c).user.id;
		// 404 for players and strangers before the body is even read.
		campaigns.requireDm(c.req.param("id"), userId);
		const changes = await readJson(c, updateCampaignSettingsRequestSchema);
		return c.json<CampaignSettings>(campaigns.updateSettings(c.req.param("id"), userId, changes));
	});

	return routes;
}
