import {
	type DashboardKind,
	type DashboardLayout,
	type DashboardView,
	type DmWidget,
	dashboardLayoutSchema,
	MAX_WIDGETS_PER_CAMPAIGN,
	topic,
	WIDGETS_CHANGED,
	type WidgetType,
} from "@arathos/shared";
import { and, eq, max, sql } from "drizzle-orm";
import type { CampaignService } from "../campaigns/service.ts";
import type { Db } from "../db/client.ts";
import { dashboardLayouts, widgetInstances } from "../db/schema.ts";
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
	now?: () => number;
}

type Row = typeof widgetInstances.$inferSelect;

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
	private readonly now: () => number;

	constructor(deps: WidgetServiceDeps) {
		this.db = deps.db;
		this.logger = deps.logger;
		this.campaigns = deps.campaigns;
		this.realtime = deps.realtime;
		this.isAtTable = deps.isAtTable;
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
				const layout = parseLayout(saved.layout).filter((item) => item.i !== widgetId);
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
		const ids = new Set(this.rows(campaignId).map((row) => row.id));
		const seen = new Set<string>();
		const kept = layout.filter((item) => {
			if (!ids.has(item.i) || seen.has(item.i)) return false;
			seen.add(item.i);
			return true;
		});
		this.db
			.insert(dashboardLayouts)
			.values({ campaignId, kind, layout: JSON.stringify(kept) })
			.onConflictDoUpdate({
				target: [dashboardLayouts.campaignId, dashboardLayouts.kind],
				set: { layout: JSON.stringify(kept) },
			})
			.run();
		this.logger.info({ campaignId, kind, panels: kept.length }, "dashboard.layout_saved");
		this.changed(campaignId);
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

	private changed(campaignId: string): void {
		this.realtime.publish(topic("campaign", campaignId), WIDGETS_CHANGED, {});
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
