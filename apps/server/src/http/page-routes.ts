import {
	type AdminPagesResponse,
	addToCampaignRequestSchema,
	type CampaignChoicesResponse,
	createPageRequestSchema,
	createSectionRequestSchema,
	type ListPagesResponse,
	moveHomeRequestSchema,
	moveSectionRequestSchema,
	type PageSummary,
	type PageView,
	type ShareCandidatesResponse,
	setVisibilityRequestSchema,
	shareRequestSchema,
	updateSectionRequestSchema,
} from "@arathos/shared";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { SectionLocks } from "../wiki/locks.ts";
import type { PageService, ResourceKind } from "../wiki/pages.ts";
import { AppError } from "./errors.ts";
import { readJson } from "./security.ts";
import { type AppEnv, currentAuth, requireAdmin, requireUser } from "./session.ts";

/**
 * `/api/campaigns/:id/pages/*` and `/api/campaigns/:id/sections/*` (E5.1, E5.12, E5.13, E6)
 * and the admin's `/api/admin/pages/*` (E1.8). The campaign in the path is the current
 * campaign (ADR 0020).
 */
export function pageRoutes(deps: { pages: PageService; locks: SectionLocks }): Hono<AppEnv> {
	const { pages, locks } = deps;
	const routes = new Hono<AppEnv>();
	routes.use("/campaigns/*", requireUser);

	const me = (c: Context<AppEnv>) => currentAuth(c).user.id;
	const kindOf = (c: Context<AppEnv>): ResourceKind =>
		c.req.param("kind") === "sections" ? "section" : "page";
	const resource = "/campaigns/:campaignId/:kind{pages|sections}/:id";

	routes.get("/campaigns/:campaignId/pages", (c) =>
		c.json<ListPagesResponse>({ pages: pages.list(c.req.param("campaignId"), me(c)) }),
	);

	routes.post("/campaigns/:campaignId/pages", async (c) => {
		const { title } = await readJson(c, createPageRequestSchema);
		return c.json<PageSummary>(pages.create(c.req.param("campaignId"), me(c), title), 201);
	});

	routes.get("/campaigns/:campaignId/pages/:id", (c) =>
		c.json<PageView>(pages.view(c.req.param("campaignId"), c.req.param("id"), me(c))),
	);

	// Sections hold up to 100,000 characters; JSON escaping can grow that several times.
	const sectionBody = bodyLimit({
		maxSize: 1024 * 1024,
		onError: () => {
			throw new AppError("common.payload_too_large");
		},
	});

	routes.post("/campaigns/:campaignId/pages/:id/sections", sectionBody, async (c) => {
		const content = await readJson(c, createSectionRequestSchema);
		const id = pages.addSection(c.req.param("campaignId"), c.req.param("id"), me(c), content);
		return c.json({ id }, 201);
	});

	routes.put("/campaigns/:campaignId/sections/:id", sectionBody, async (c) => {
		const content = await readJson(c, updateSectionRequestSchema);
		// Nobody saves over someone else's open editor (E5.6).
		locks.assertCanSave(me(c), c.req.param("id"));
		pages.updateSection(c.req.param("campaignId"), c.req.param("id"), me(c), content);
		locks.saved(me(c), c.req.param("id"));
		return c.body(null, 204);
	});

	routes.put("/campaigns/:campaignId/sections/:id/position", async (c) => {
		const { direction } = await readJson(c, moveSectionRequestSchema);
		pages.moveSection(c.req.param("campaignId"), c.req.param("id"), me(c), direction);
		return c.body(null, 204);
	});

	routes.put(`${resource}/visibility`, async (c) => {
		const { visibility } = await readJson(c, setVisibilityRequestSchema);
		pages.setVisibility(c.req.param("campaignId"), kindOf(c), c.req.param("id"), me(c), visibility);
		return c.body(null, 204);
	});

	routes.put(`${resource}/home`, async (c) => {
		const { campaignId } = await readJson(c, moveHomeRequestSchema);
		pages.moveHome(c.req.param("campaignId"), kindOf(c), c.req.param("id"), me(c), campaignId);
		return c.body(null, 204);
	});

	routes.get(`${resource}/share-candidates`, (c) =>
		c.json<ShareCandidatesResponse>({
			people: pages.shareCandidates(c.req.param("campaignId"), kindOf(c), c.req.param("id"), me(c)),
		}),
	);

	routes.post(`${resource}/shares`, async (c) => {
		const { userId } = await readJson(c, shareRequestSchema);
		pages.share(c.req.param("campaignId"), kindOf(c), c.req.param("id"), me(c), userId);
		return c.body(null, 204);
	});

	routes.delete(`${resource}/shares/:userId`, (c) => {
		pages.unshare(
			c.req.param("campaignId"),
			kindOf(c),
			c.req.param("id"),
			me(c),
			c.req.param("userId"),
		);
		return c.body(null, 204);
	});

	routes.get("/campaigns/:campaignId/pages/:id/campaign-choices", (c) =>
		c.json<CampaignChoicesResponse>({
			campaigns: pages.campaignChoices(c.req.param("campaignId"), c.req.param("id"), me(c)),
		}),
	);

	routes.post("/campaigns/:campaignId/pages/:id/campaigns", async (c) => {
		const { campaignId } = await readJson(c, addToCampaignRequestSchema);
		pages.addToCampaign(c.req.param("campaignId"), c.req.param("id"), me(c), campaignId);
		return c.body(null, 204);
	});

	routes.get("/admin/pages", requireAdmin, (c) =>
		c.json<AdminPagesResponse>({ pages: pages.adminList() }),
	);

	routes.delete("/admin/pages/:id/campaigns/:campaignId", requireAdmin, (c) => {
		pages.adminRemoveCampaign(c.req.param("id"), c.req.param("campaignId"));
		return c.body(null, 204);
	});

	return routes;
}
