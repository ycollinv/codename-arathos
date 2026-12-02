import {
	type AccountSearchResponse,
	addMemberRequestSchema,
	type CampaignSettings,
	type CampaignSummary,
	changeRoleRequestSchema,
	createCampaignRequestSchema,
	type ListCampaignsResponse,
	type ListMembersResponse,
	type Member,
	updateCampaignSettingsRequestSchema,
} from "@arathos/shared";
import { Hono } from "hono";
import type { MemberService } from "../campaigns/members.ts";
import type { CampaignService } from "../campaigns/service.ts";
import { readJson } from "./security.ts";
import { type AppEnv, currentAuth, requireUser } from "./session.ts";

/** `/api/campaigns/*` (stories E2.6, E3.1–E3.6). */
export function campaignRoutes(deps: {
	campaigns: CampaignService;
	members: MemberService;
}): Hono<AppEnv> {
	const { campaigns, members } = deps;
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

	// --- Members (E3.3–E3.6) --------------------------------------------------------------

	routes.get("/campaigns/:id/members", (c) =>
		c.json<ListMembersResponse>({
			members: members.list(c.req.param("id"), currentAuth(c).user.id),
		}),
	);

	routes.get("/campaigns/:id/account-search", (c) =>
		c.json<AccountSearchResponse>({
			accounts: members.search(c.req.param("id"), currentAuth(c).user.id, c.req.query("q") ?? ""),
		}),
	);

	routes.post("/campaigns/:id/members", async (c) => {
		const dmId = currentAuth(c).user.id;
		campaigns.requireDm(c.req.param("id"), dmId);
		const { userId } = await readJson(c, addMemberRequestSchema);
		return c.json<Member>(members.add(c.req.param("id"), dmId, userId), 201);
	});

	routes.patch("/campaigns/:id/members/:userId", async (c) => {
		const dmId = currentAuth(c).user.id;
		campaigns.requireDm(c.req.param("id"), dmId);
		const { role } = await readJson(c, changeRoleRequestSchema);
		members.setRole(c.req.param("id"), dmId, c.req.param("userId"), role);
		return c.body(null, 204);
	});

	routes.delete("/campaigns/:id/members/:userId", (c) => {
		members.remove(c.req.param("id"), currentAuth(c).user.id, c.req.param("userId"));
		return c.body(null, 204);
	});

	return routes;
}
