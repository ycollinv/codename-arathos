import { z } from "zod";

/**
 * The widget contract (E8, ADR 0027). Every widget is a workspace package,
 * `@arathos/widget-<type>`, exporting a definition. Phase 5 fills in each widget's state,
 * commands and views; this milestone adds, toggles and arranges instances.
 */
export interface WidgetDefinition<State = unknown> {
	/** Stable identifier, stored with every instance. */
	type: WidgetType;
	/** Whether players have anything to do with it; if not, it never reaches their dashboard. */
	hasPlayerControls: boolean;
	/** Validates the instance's saved state. */
	stateSchema: z.ZodType<State>;
	/** A new instance's state. */
	initialState: () => State;
}

/** The MVP widgets (E8.2), in the order the "add widget" list shows them. */
export const WIDGET_TYPES = ["room-code", "wiki", "party", "combat-tracker"] as const;
export const widgetTypeSchema = z.enum(WIDGET_TYPES);
export type WidgetType = z.infer<typeof widgetTypeSchema>;

/** Instances per campaign: plenty for a table, small enough that a slip can't flood it. */
export const MAX_WIDGETS_PER_CAMPAIGN = 50;

/** Dashboard grid (E8.5): 12 columns; panels snap to columns and rows. */
export const DASHBOARD_COLUMNS = 12;
export const DASHBOARD_MAX_ROWS = 500;
export const DASHBOARD_KINDS = ["dm", "player"] as const;
export const dashboardKindSchema = z.enum(DASHBOARD_KINDS);
export type DashboardKind = z.infer<typeof dashboardKindSchema>;

/** One panel's place on a dashboard grid, keyed by widget instance id. */
export const layoutItemSchema = z
	.object({
		i: z.string().min(1).max(64),
		x: z
			.number()
			.int()
			.min(0)
			.max(DASHBOARD_COLUMNS - 1),
		y: z.number().int().min(0).max(DASHBOARD_MAX_ROWS),
		w: z.number().int().min(1).max(DASHBOARD_COLUMNS),
		h: z.number().int().min(1).max(DASHBOARD_MAX_ROWS),
	})
	.refine((item) => item.x + item.w <= DASHBOARD_COLUMNS);
export type LayoutItem = z.infer<typeof layoutItemSchema>;
export const dashboardLayoutSchema = z.array(layoutItemSchema).max(MAX_WIDGETS_PER_CAMPAIGN);
export type DashboardLayout = z.infer<typeof dashboardLayoutSchema>;

/** A widget instance as its campaign's DMs see it. */
export const dmWidgetSchema = z.object({
	id: z.string(),
	type: widgetTypeSchema,
	/** Shown as "Party 2": counts per type, never reused while the campaign lasts. */
	number: z.number().int().min(1),
	enabled: z.boolean(),
	showOnPlayer: z.boolean(),
});
export type DmWidget = z.infer<typeof dmWidgetSchema>;

/** A widget as a player sees it: only enabled ones put on the player dashboard (E8.3, E8.4). */
export const playerWidgetSchema = dmWidgetSchema.pick({ id: true, type: true, number: true });
export type PlayerWidget = z.infer<typeof playerWidgetSchema>;

export const dmDashboardSchema = z.object({
	role: z.literal("dm"),
	widgets: z.array(dmWidgetSchema),
	layouts: z.object({ dm: dashboardLayoutSchema, player: dashboardLayoutSchema }),
});
export const playerDashboardSchema = z.object({
	role: z.literal("player"),
	widgets: z.array(playerWidgetSchema),
	layout: dashboardLayoutSchema,
});
export const dashboardViewSchema = z.discriminatedUnion("role", [
	dmDashboardSchema,
	playerDashboardSchema,
]);
export type DashboardView = z.infer<typeof dashboardViewSchema>;
export type DmDashboard = z.infer<typeof dmDashboardSchema>;

export const addWidgetRequestSchema = z.object({ type: widgetTypeSchema });
export const addWidgetResponseSchema = z.object({ id: z.string() });
export const updateWidgetRequestSchema = z
	.object({ enabled: z.boolean().optional(), showOnPlayer: z.boolean().optional() })
	.refine((body) => body.enabled !== undefined || body.showOnPlayer !== undefined);
export const saveLayoutRequestSchema = z.object({ layout: dashboardLayoutSchema });

/** Widgets or dashboards changed; clients fetch their own view again. */
export const WIDGETS_CHANGED = "widgets.changed";
