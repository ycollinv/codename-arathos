import {
	addWidgetRequestSchema,
	createSceneRequestSchema,
	dashboardKindSchema,
	renameSceneRequestSchema,
	saveDisplayLayoutRequestSchema,
	saveLayoutRequestSchema,
	updateWidgetRequestSchema,
} from "@arathos/shared";
import { type Context, Hono } from "hono";
import type { SessionService } from "../sessions/service.ts";
import type { WidgetService } from "../widgets/service.ts";
import type { WikiImages } from "../wiki/images.ts";
import { AppError } from "./errors.ts";
import { readJson } from "./security.ts";
import { type AppEnv, currentAuth, requireUser } from "./session.ts";

/** Widgets and dashboards (E8.1–E8.5, ADR 0027), under `/api/campaigns/:id/`. */
export function widgetRoutes(deps: {
	widgets: WidgetService;
	sessions: SessionService;
	images: WikiImages;
}): Hono<AppEnv> {
	const { widgets, sessions, images } = deps;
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

	// Scenes (E8.7): DMs only.
	const scene = (c: Context<AppEnv>) => c.req.param("sceneId") ?? "";
	routes.get("/campaigns/:campaignId/scenes", (c) =>
		c.json({ scenes: widgets.scenes(campaign(c), me(c)) }),
	);
	routes.post("/campaigns/:campaignId/scenes", async (c) => {
		const { name } = await readJson(c, createSceneRequestSchema);
		return c.json(widgets.createScene(campaign(c), me(c), name), 201);
	});
	routes.patch("/campaigns/:campaignId/scenes/:sceneId", async (c) => {
		const { name } = await readJson(c, renameSceneRequestSchema);
		widgets.renameScene(campaign(c), me(c), scene(c), name);
		return c.body(null, 204);
	});
	routes.put("/campaigns/:campaignId/scenes/:sceneId/setup", (c) => {
		widgets.updateScene(campaign(c), me(c), scene(c));
		return c.body(null, 204);
	});
	routes.delete("/campaigns/:campaignId/scenes/:sceneId", (c) => {
		widgets.deleteScene(campaign(c), me(c), scene(c));
		return c.body(null, 204);
	});
	routes.post("/campaigns/:campaignId/scenes/:sceneId/activate", (c) => {
		widgets.activateScene(campaign(c), me(c), scene(c));
		return c.body(null, 204);
	});

	const serve = (c: Context<AppEnv>, image: { hash: string; mime: string }) => {
		const { file, mime } = images.fileOf(image);
		return c.body(file.stream(), 200, {
			"Content-Type": mime,
			// Who may see it depends on the viewer, so nothing shared may cache it.
			"Cache-Control": "private, no-cache",
			"X-Content-Type-Options": "nosniff",
		});
	};

	// Images a widget shows on a dashboard (E9.4), to those who see the widget.
	routes.get("/campaigns/:campaignId/widgets/:widgetId/images/:name", (c) =>
		serve(c, widgets.widgetImage(campaign(c), me(c), c.req.param("widgetId"), c.req.param("name"))),
	);

	// Images on the display view (E9.2, E9.4): displays have no account, so the room code and
	// the widget showing the image stand in for one. Only what the widget shows is served.
	routes.get("/display/images/:code/:widgetId/:name", (c) => {
		const campaignId = sessions.campaignOfCode(c.req.param("code"));
		if (campaignId === undefined) throw new AppError("common.not_found");
		return serve(c, widgets.displayImage(campaignId, c.req.param("widgetId"), c.req.param("name")));
	});

	return routes;
}
