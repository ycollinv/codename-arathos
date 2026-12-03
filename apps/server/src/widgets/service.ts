import {
	type DashboardKind,
	type DashboardLayout,
	type DashboardView,
	type DisplayLayout,
	type DisplayView,
	type DmWidget,
	dashboardLayoutSchema,
	displayLayoutSchema,
	MAX_SCENES_PER_CAMPAIGN,
	MAX_WIDGETS_PER_CAMPAIGN,
	placeInFreeSpace,
	type Scene,
	topic,
	WIDGETS_CHANGED,
	type WidgetType,
} from "@arathos/shared";
import { and, eq, max, sql } from "drizzle-orm";
import type { CampaignService } from "../campaigns/service.ts";
import type { Db } from "../db/client.ts";
import { dashboardLayouts, scenes, widgetInstances } from "../db/schema.ts";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../logging/logger.ts";
import { WIDGETS } from "./registry.ts";

export interface WidgetRealtime {
	publish(topic: string, type: string, payload?: unknown): void;
}

export interface WidgetServiceDeps {
	db: Db;
	logger: Logger;
	campaigns: CampaignService;
	realtime: WidgetRealtime;
	/** Whether this member is at the campaign's live session (joined, session running). */
	isAtTable: (campaignId: string, userId: string) => boolean;
	/** Sends displays their view again (E8.6); every change may affect it. */
	onDisplayChange?: (campaignId: string) => void;
	now?: () => number;
}

type Row = typeof widgetInstances.$inferSelect;
interface Snapshot {
	widgets: { id: string; state: unknown }[];
	display: DisplayLayout;
}
type LayoutKind = DashboardKind | "display";
/** The database, or a transaction on it. */
type Tx = Pick<Db, "select" | "insert">;

/**
 * Widget instances and dashboards (E8.2–E8.5, ADR 0027). DMs see and change everything;
 * a player at the live session sees only the widgets that are on and put on the player
 * dashboard, and only their places on its grid. Changes are announced without content.
 */
export class WidgetService {
	private readonly db: Db;
	private readonly logger: Logger;
	private readonly campaigns: CampaignService;
	private readonly realtime: WidgetRealtime;
	private readonly isAtTable: WidgetServiceDeps["isAtTable"];
	private readonly onDisplayChange: (campaignId: string) => void;
	private readonly now: () => number;

	constructor(deps: WidgetServiceDeps) {
		this.db = deps.db;
		this.logger = deps.logger;
		this.campaigns = deps.campaigns;
		this.realtime = deps.realtime;
		this.isAtTable = deps.isAtTable;
		this.onDisplayChange = deps.onDisplayChange ?? (() => {});
		this.now = deps.now ?? Date.now;
	}

	/** The dashboard for the viewer's role (E8.1). */
	dashboard(campaignId: string, userId: string): DashboardView {
		const role = this.campaigns.roleOf(campaignId, userId);
		if (role === undefined) throw new AppError("common.not_found");
		const rows = this.rows(campaignId);
		if (role === "dm") {
			const ids = new Set(rows.map((row) => row.id));
			return {
				role,
				widgets: rows.map(toDmWidget),
				layouts: {
					dm: this.layout(campaignId, "dm", ids),
					player: this.layout(campaignId, "player", ids),
					display: this.displayLayout(campaignId, ids),
				},
			};
		}
		const visible = this.isAtTable(campaignId, userId) ? rows.filter(onPlayerDashboard) : [];
		return {
			role,
			widgets: visible.map(({ id, type, number }) => ({ id, type: type as WidgetType, number })),
			layout: this.layout(campaignId, "player", new Set(visible.map((row) => row.id))),
		};
	}

	/** What displays show (E8.6): widgets that are on, in their places, drawn in order. */
	displayView(campaignId: string): DisplayView {
		const on = this.rows(campaignId).filter((row) => row.enabled);
		return {
			widgets: on.map(({ id, type, number }) => ({ id, type: type as WidgetType, number })),
			layout: this.displayLayout(campaignId, new Set(on.map((row) => row.id))),
		};
	}

	/** A DM adds an instance (E8.2); the same type can be added several times. */
	add(campaignId: string, userId: string, type: WidgetType): { id: string } {
		this.campaigns.requireDm(campaignId, userId);
		const definition = WIDGETS[type];
		const id = crypto.randomUUID();
		this.db.transaction((tx) => {
			const count = tx
				.select({ id: widgetInstances.id })
				.from(widgetInstances)
				.where(eq(widgetInstances.campaignId, campaignId))
				.all().length;
			if (count >= MAX_WIDGETS_PER_CAMPAIGN) throw new AppError("widget.too_many");
			const highest = tx
				.select({ number: max(widgetInstances.number) })
				.from(widgetInstances)
				.where(and(eq(widgetInstances.campaignId, campaignId), eq(widgetInstances.type, type)))
				.get()?.number;
			tx.insert(widgetInstances)
				.values({
					id,
					campaignId,
					type,
					number: (highest ?? 0) + 1,
					enabled: true,
					showOnPlayer: false,
					state: JSON.stringify(definition.initialState()),
					createdAt: this.now(),
				})
				.run();
			// It appears on the display view in free space (E8.6).
			const display = this.readDisplay(tx, campaignId);
			this.writeLayout(tx, campaignId, "display", [...display, placeInFreeSpace(display, id)]);
		});
		this.logger.info({ campaignId, widgetId: id, type }, "widget.added");
		this.changed(campaignId);
		return { id };
	}

	/** A DM turns an instance on or off (E8.3) or puts it on the player dashboard (E8.4). */
	update(
		campaignId: string,
		userId: string,
		widgetId: string,
		change: { enabled?: boolean | undefined; showOnPlayer?: boolean | undefined },
	): void {
		this.campaigns.requireDm(campaignId, userId);
		const row = this.row(campaignId, widgetId);
		if (change.showOnPlayer === true && !WIDGETS[row.type as WidgetType].hasPlayerControls) {
			throw new AppError("widget.no_player_controls");
		}
		this.db
			.update(widgetInstances)
			.set({
				...(change.enabled === undefined ? {} : { enabled: change.enabled }),
				...(change.showOnPlayer === undefined ? {} : { showOnPlayer: change.showOnPlayer }),
			})
			.where(eq(widgetInstances.id, widgetId))
			.run();
		this.logger.info(
			{ campaignId, widgetId, enabled: change.enabled, showOnPlayer: change.showOnPlayer },
			"widget.updated",
		);
		this.changed(campaignId);
	}

	/** A DM removes an instance and its state (E8.2); it leaves both dashboards. */
	remove(campaignId: string, userId: string, widgetId: string): void {
		this.campaigns.requireDm(campaignId, userId);
		this.row(campaignId, widgetId);
		this.db.transaction((tx) => {
			tx.delete(widgetInstances).where(eq(widgetInstances.id, widgetId)).run();
			for (const saved of tx
				.select()
				.from(dashboardLayouts)
				.where(eq(dashboardLayouts.campaignId, campaignId))
				.all()) {
				const items = JSON.parse(saved.layout) as { i: string }[];
				const layout = items.filter((item) => item.i !== widgetId);
				tx.update(dashboardLayouts)
					.set({ layout: JSON.stringify(layout) })
					.where(
						and(eq(dashboardLayouts.campaignId, campaignId), eq(dashboardLayouts.kind, saved.kind)),
					)
					.run();
			}
		});
		this.logger.info({ campaignId, widgetId }, "widget.removed");
		this.changed(campaignId);
	}

	/** A DM saves a dashboard's grid (E8.5); places of unknown widgets are dropped. */
	saveLayout(
		campaignId: string,
		userId: string,
		kind: DashboardKind,
		layout: DashboardLayout,
	): void {
		this.campaigns.requireDm(campaignId, userId);
		const kept = this.known(campaignId, layout);
		this.writeLayout(this.db, campaignId, kind, kept);
		this.logger.info({ campaignId, kind, panels: kept.length }, "dashboard.layout_saved");
		this.changed(campaignId);
	}

	/** A DM saves the display view's layout (E8.6); displays follow at once. */
	saveDisplayLayout(campaignId: string, userId: string, layout: DisplayLayout): void {
		this.campaigns.requireDm(campaignId, userId);
		this.writeLayout(this.db, campaignId, "display", this.known(campaignId, layout));
		this.logger.info({ campaignId, panels: layout.length }, "display.layout_saved");
		this.changed(campaignId);
	}

	/** A campaign's scenes, by name (E8.7). */
	scenes(campaignId: string, userId: string): Scene[] {
		this.campaigns.requireDm(campaignId, userId);
		return this.db
			.select()
			.from(scenes)
			.where(eq(scenes.campaignId, campaignId))
			.all()
			.map((row) => ({
				id: row.id,
				name: row.name,
				widgets: parseSnapshot(row.snapshot).widgets.length,
				updatedAt: row.updatedAt,
			}))
			.sort((a, b) => a.name.localeCompare(b.name) || a.updatedAt - b.updatedAt);
	}

	/** A DM saves the current setup as a new scene (E8.7), any time. */
	createScene(campaignId: string, userId: string, name: string): { id: string } {
		this.campaigns.requireDm(campaignId, userId);
		const id = crypto.randomUUID();
		this.db.transaction((tx) => {
			const count = tx
				.select({ id: scenes.id })
				.from(scenes)
				.where(eq(scenes.campaignId, campaignId))
				.all().length;
			if (count >= MAX_SCENES_PER_CAMPAIGN) throw new AppError("scene.too_many");
			const now = this.now();
			tx.insert(scenes)
				.values({
					id,
					campaignId,
					name,
					snapshot: JSON.stringify(this.snapshot(campaignId)),
					createdAt: now,
					updatedAt: now,
				})
				.run();
		});
		this.logger.info({ campaignId, sceneId: id }, "scene.created");
		this.changed(campaignId, false);
		return { id };
	}

	renameScene(campaignId: string, userId: string, sceneId: string, name: string): void {
		this.scene(campaignId, userId, sceneId);
		this.db.update(scenes).set({ name, updatedAt: this.now() }).where(eq(scenes.id, sceneId)).run();
		this.logger.info({ campaignId, sceneId }, "scene.renamed");
		this.changed(campaignId, false);
	}

	/** Replaces a scene's setup with the current one. */
	updateScene(campaignId: string, userId: string, sceneId: string): void {
		this.scene(campaignId, userId, sceneId);
		this.db
			.update(scenes)
			.set({ snapshot: JSON.stringify(this.snapshot(campaignId)), updatedAt: this.now() })
			.where(eq(scenes.id, sceneId))
			.run();
		this.logger.info({ campaignId, sceneId }, "scene.updated");
		this.changed(campaignId, false);
	}

	deleteScene(campaignId: string, userId: string, sceneId: string): void {
		this.scene(campaignId, userId, sceneId);
		this.db.delete(scenes).where(eq(scenes.id, sceneId)).run();
		this.logger.info({ campaignId, sceneId }, "scene.deleted");
		this.changed(campaignId, false);
	}

	/**
	 * Applies a scene in one transaction (E8.7): its widgets are turned on with their saved
	 * state, every other widget is turned off (keeping its state), and the display view takes
	 * the scene's layout. Displays and dashboards then update together.
	 */
	activateScene(campaignId: string, userId: string, sceneId: string): void {
		const scene = parseSnapshot(this.scene(campaignId, userId, sceneId).snapshot);
		const saved = new Map(scene.widgets.map((widget) => [widget.id, widget.state]));
		this.db.transaction((tx) => {
			for (const row of this.rows(campaignId)) {
				const state = saved.get(row.id);
				const definition = WIDGETS[row.type as WidgetType];
				const valid = state === undefined ? undefined : definition.stateSchema.safeParse(state);
				tx.update(widgetInstances)
					.set(
						valid === undefined
							? { enabled: false }
							: {
									enabled: true,
									state: JSON.stringify(valid.success ? valid.data : definition.initialState()),
								},
					)
					.where(eq(widgetInstances.id, row.id))
					.run();
			}
			// Widgets the scene doesn't place keep their current place, behind the others.
			const placed = new Set(scene.display.map((item) => item.i));
			const others = this.readDisplay(tx, campaignId).filter((item) => !placed.has(item.i));
			this.writeLayout(tx, campaignId, "display", [...others, ...scene.display]);
		});
		this.logger.info({ campaignId, sceneId }, "scene.activated");
		this.changed(campaignId);
	}

	private scene(campaignId: string, userId: string, sceneId: string) {
		this.campaigns.requireDm(campaignId, userId);
		const row = this.db
			.select()
			.from(scenes)
			.where(and(eq(scenes.id, sceneId), eq(scenes.campaignId, campaignId)))
			.get();
		if (row === undefined) throw new AppError("common.not_found");
		return row;
	}

	/** The current setup: widgets that are on, with their state, and the display layout. */
	private snapshot(campaignId: string): Snapshot {
		const on = this.rows(campaignId).filter((row) => row.enabled);
		return {
			widgets: on.map((row) => ({ id: row.id, state: JSON.parse(row.state) as unknown })),
			display: this.displayLayout(campaignId, new Set(on.map((row) => row.id))),
		};
	}

	/** Items of this campaign's widgets, each once. */
	private known<T extends { i: string }>(campaignId: string, layout: readonly T[]): T[] {
		const ids = new Set(this.rows(campaignId).map((row) => row.id));
		const seen = new Set<string>();
		return layout.filter((item) => {
			if (!ids.has(item.i) || seen.has(item.i)) return false;
			seen.add(item.i);
			return true;
		});
	}

	private writeLayout(db: Tx, campaignId: string, kind: LayoutKind, layout: unknown[]): void {
		const json = JSON.stringify(layout);
		db.insert(dashboardLayouts)
			.values({ campaignId, kind, layout: json })
			.onConflictDoUpdate({
				target: [dashboardLayouts.campaignId, dashboardLayouts.kind],
				set: { layout: json },
			})
			.run();
	}

	private readDisplay(db: Tx, campaignId: string): DisplayLayout {
		const saved = db
			.select({ layout: dashboardLayouts.layout })
			.from(dashboardLayouts)
			.where(and(eq(dashboardLayouts.campaignId, campaignId), eq(dashboardLayouts.kind, "display")))
			.get();
		if (saved === undefined) return [];
		const parsed = displayLayoutSchema.safeParse(JSON.parse(saved.layout));
		return parsed.success ? parsed.data : [];
	}

	private displayLayout(campaignId: string, ids: Set<string>): DisplayLayout {
		return this.readDisplay(this.db, campaignId).filter((item) => ids.has(item.i));
	}

	private rows(campaignId: string): Row[] {
		return (
			this.db
				.select()
				.from(widgetInstances)
				.where(eq(widgetInstances.campaignId, campaignId))
				// Insertion order: the order they were added in.
				.orderBy(sql`rowid`)
				.all()
				.filter((row) => row.type in WIDGETS)
		);
	}

	private row(campaignId: string, widgetId: string): Row {
		const row = this.rows(campaignId).find((candidate) => candidate.id === widgetId);
		if (row === undefined) throw new AppError("common.not_found");
		return row;
	}

	/** A saved grid, keeping only the given widgets. */
	private layout(campaignId: string, kind: DashboardKind, ids: Set<string>): DashboardLayout {
		const saved = this.db
			.select({ layout: dashboardLayouts.layout })
			.from(dashboardLayouts)
			.where(and(eq(dashboardLayouts.campaignId, campaignId), eq(dashboardLayouts.kind, kind)))
			.get();
		return saved === undefined ? [] : parseLayout(saved.layout).filter((item) => ids.has(item.i));
	}

	private changed(campaignId: string, display = true): void {
		this.realtime.publish(topic("campaign", campaignId), WIDGETS_CHANGED, {});
		if (display) this.onDisplayChange(campaignId);
	}
}

function toDmWidget(row: Row): DmWidget {
	return {
		id: row.id,
		type: row.type as WidgetType,
		number: row.number,
		enabled: row.enabled,
		showOnPlayer: row.showOnPlayer,
	};
}

/** On, put on the player dashboard, and with something for players to do (E8.3, E8.4). */
function onPlayerDashboard(row: Row): boolean {
	return row.enabled && row.showOnPlayer && WIDGETS[row.type as WidgetType].hasPlayerControls;
}

function parseLayout(json: string): DashboardLayout {
	const parsed = dashboardLayoutSchema.safeParse(JSON.parse(json));
	return parsed.success ? parsed.data : [];
}

function parseSnapshot(json: string): Snapshot {
	const parsed = JSON.parse(json) as Partial<Snapshot>;
	const display = displayLayoutSchema.safeParse(parsed.display);
	return {
		widgets: Array.isArray(parsed.widgets) ? parsed.widgets : [],
		display: display.success ? display.data : [],
	};
}
