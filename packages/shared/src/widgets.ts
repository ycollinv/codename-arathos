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

/** The smallest a widget can be on the display view, as a fraction of each side. */
export const MIN_DISPLAY_SIZE = 0.05;
/** A new widget's size on the display view. */
export const NEW_DISPLAY_SIZE = { w: 0.3, h: 0.3 } as const;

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
	/** Goes up with every change to the widget's state (E10.3). */
	version: z.number().int().optional(),
	/** The widget's own view for this viewer, projected by the server (ADR 0029). */
	view: z.unknown().optional(),
});
export type DmWidget = z.infer<typeof dmWidgetSchema>;

/** A widget as a player sees it: only enabled ones put on the player dashboard (E8.3, E8.4). */
export const playerWidgetSchema = dmWidgetSchema.pick({
	id: true,
	type: true,
	number: true,
	version: true,
	view: true,
});
export type PlayerWidget = z.infer<typeof playerWidgetSchema>;

/**
 * One widget's place on the display view (E8.6): fractions of the 16:9 canvas, so every
 * resolution shows the same layout. Later items are drawn on top.
 */
const fraction = z.number().min(0).max(1);
export const displayItemSchema = z
	.object({ i: z.string().min(1).max(64), x: fraction, y: fraction, w: fraction, h: fraction })
	.refine((item) => item.w >= MIN_DISPLAY_SIZE && item.h >= MIN_DISPLAY_SIZE)
	.refine((item) => item.x + item.w <= 1 + 1e-9 && item.y + item.h <= 1 + 1e-9);
export type DisplayItem = z.infer<typeof displayItemSchema>;
export const displayLayoutSchema = z.array(displayItemSchema).max(MAX_WIDGETS_PER_CAMPAIGN);
export type DisplayLayout = z.infer<typeof displayLayoutSchema>;
export const saveDisplayLayoutRequestSchema = z.object({ layout: displayLayoutSchema });

export const dmDashboardSchema = z.object({
	role: z.literal("dm"),
	widgets: z.array(dmWidgetSchema),
	layouts: z.object({
		dm: dashboardLayoutSchema,
		player: dashboardLayoutSchema,
		display: displayLayoutSchema,
	}),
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

/**
 * What every widget command names: the campaign, the widget, and the widget's version as
 * the sender last saw it. A command resent after a drop is refused with
 * `command.conflict` when the widget changed since (E10.3, ADR 0033).
 */
export const widgetTargetShape = {
	campaignId: z.string().min(1),
	widgetId: z.string().min(1),
	version: z.number().int().min(1).optional(),
};

/** Widgets or dashboards changed; clients fetch their own view again. */
export const WIDGETS_CHANGED = "widgets.changed";

/**
 * What a display shows (E8.6): the widgets that are on, where the DM put them. Sent to
 * displays as `display.view`, on connecting and after every change.
 */
export const displayViewSchema = z.object({
	widgets: z.array(playerWidgetSchema),
	layout: displayLayoutSchema,
});
export type DisplayView = z.infer<typeof displayViewSchema>;
export const DISPLAY_VIEW = "display.view";

const overlaps = (a: Omit<DisplayItem, "i">, b: Omit<DisplayItem, "i">) =>
	a.x < b.x + b.w - 1e-9 &&
	b.x < a.x + a.w - 1e-9 &&
	a.y < b.y + b.h - 1e-9 &&
	b.y < a.y + a.h - 1e-9;

/**
 * Where a new widget goes on the display view (E8.6): the first free spot, scanning rows
 * from the top left in steps of 5%; when nothing is free, a cascade from the top left.
 */
export function placeInFreeSpace(layout: DisplayLayout, i: string): DisplayItem {
	const { w, h } = NEW_DISPLAY_SIZE;
	const steps = 20;
	for (let row = 0; row * (1 / steps) + h <= 1 + 1e-9; row++) {
		for (let col = 0; col * (1 / steps) + w <= 1 + 1e-9; col++) {
			const spot = { x: col / steps, y: row / steps, w, h };
			if (!layout.some((item) => overlaps(item, spot))) return { i, ...spot };
		}
	}
	const offset = (layout.length % 10) / steps;
	return { i, x: offset, y: offset, w, h };
}

/** Scenes (E8.7, ADR 0028): named table setups, DMs only. */
export const SCENE_NAME_MAX = 80;
export const MAX_SCENES_PER_CAMPAIGN = 50;
export const sceneNameSchema = z.string().trim().min(1).max(SCENE_NAME_MAX);
export const sceneSchema = z.object({
	id: z.string(),
	name: z.string(),
	/** Widgets the scene turns on. */
	widgets: z.number().int(),
	updatedAt: z.number().int(),
});
export type Scene = z.infer<typeof sceneSchema>;
export const sceneListSchema = z.object({ scenes: z.array(sceneSchema) });
export const createSceneRequestSchema = z.object({ name: sceneNameSchema });
export const renameSceneRequestSchema = z.object({ name: sceneNameSchema });
export const createSceneResponseSchema = z.object({ id: z.string() });
