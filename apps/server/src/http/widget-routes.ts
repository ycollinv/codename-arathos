import {
	addWidgetRequestSchema,
	dashboardKindSchema,
	saveDisplayLayoutRequestSchema,
	saveLayoutRequestSchema,
	updateWidgetRequestSchema,
} from "@arathos/shared";
import { type Context, Hono } from "hono";
import type { WidgetService } from "../widgets/service.ts";
import { AppError } from "./errors.ts";
import { readJson } from "./security.ts";
import { type AppEnv, currentAuth, requireUser } from "./session.ts";

/** Widgets and dashboards (E8.1–E8.5, ADR 0027), under `/api/campaigns/:id/`. */
export function widgetRoutes(deps: { widgets: WidgetService }): Hono<AppEnv> {
	const { widgets } = deps;
	const routes = new Hono<AppEnv>();
	const me = (c: Context<AppEnv>) => currentAuth(c).user.id;
	const campaign = (c: Context<AppEnv>) => c.req.param("campaignId") ?? "";

	routes.use("/campaigns/*", requireUser);

	routes.get("/campaigns/:campaignId/dashboard", (c) =>
		c.json(widgets.dashboard(campaign(c), me(c))),
	);
	routes.post("/campaigns/:campaignId/widgets", async (c) => {
		const { type } = await readJson(c, addWidgetRequestSchema);
		return c.json(widgets.add(campaign(c), me(c), type), 201);
	});
	routes.patch("/campaigns/:campaignId/widgets/:widgetId", async (c) => {
		const change = await readJson(c, updateWidgetRequestSchema);
		widgets.update(campaign(c), me(c), c.req.param("widgetId"), change);
		return c.body(null, 204);
	});
	routes.delete("/campaigns/:campaignId/widgets/:widgetId", (c) => {
		widgets.remove(campaign(c), me(c), c.req.param("widgetId"));
		return c.body(null, 204);
	});
	routes.put("/campaigns/:campaignId/dashboard/layouts/:kind", async (c) => {
		const kind = dashboardKindSchema.safeParse(c.req.param("kind"));
		if (!kind.success) throw new AppError("common.not_found");
		const { layout } = await readJson(c, saveLayoutRequestSchema);
		widgets.saveLayout(campaign(c), me(c), kind.data, layout);
		return c.body(null, 204);
	});

	routes.put("/campaigns/:campaignId/display/layout", async (c) => {
		const { layout } = await readJson(c, saveDisplayLayoutRequestSchema);
		widgets.saveDisplayLayout(campaign(c), me(c), layout);
		return c.body(null, 204);
	});

	return routes;
}
