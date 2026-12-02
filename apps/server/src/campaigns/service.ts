import {
	CAMPAIGN_UPDATED,
	type CampaignSettings,
	type CampaignSummary,
	type Role,
	topic,
	type UpdateCampaignSettingsRequest,
} from "@arathos/shared";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { type Campaign, campaigns, memberships } from "../db/schema.ts";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../logging/logger.ts";
import { noRealtime, type Realtime } from "../realtime/hub.ts";

/** Alphabetical as people expect: ignoring case and accents. */
const byName = new Intl.Collator("en", { sensitivity: "base", numeric: true });

export interface CampaignServiceDeps {
	db: Db;
	logger: Logger;
	now?: () => number;
	/** Whether a campaign has a live session; sessions arrive in milestone 4.1. */
	isLive?: (campaignId: string) => boolean;
	realtime?: Realtime;
}

/**
 * Campaigns and their settings (stories E2.6, E3.1, E3.2). Only members ever learn that a
 * campaign exists: for anyone else every campaign answers 404, the admin included (E1.7).
 */
export class CampaignService {
	private readonly db: Db;
	private readonly logger: Logger;
	private readonly now: () => number;
	private readonly isLive: (campaignId: string) => boolean;
	private readonly realtime: Realtime;

	constructor(deps: CampaignServiceDeps) {
		this.realtime = deps.realtime ?? noRealtime;
		this.db = deps.db;
		this.logger = deps.logger;
		this.now = deps.now ?? Date.now;
		this.isLive = deps.isLive ?? (() => false);
	}

	/** The campaigns a user belongs to, by name, with their role (story E2.6). */
	listFor(userId: string): CampaignSummary[] {
		return this.db
			.select({ id: campaigns.id, name: campaigns.name, role: memberships.role })
			.from(memberships)
			.innerJoin(campaigns, eq(campaigns.id, memberships.campaignId))
			.where(eq(memberships.userId, userId))
			.all()
			.sort((a, b) => byName.compare(a.name, b.name))
			.map((row) => ({ ...row, live: this.isLive(row.id) }));
	}

	/** Creates a campaign; its creator is its first DM and only member (story E3.1). */
	create(userId: string, name: string): CampaignSummary {
		const campaign = {
			id: crypto.randomUUID(),
			name: name.trim(),
			newPageVisibility: "revealed" as const,
			createdBy: userId,
			createdAt: this.now(),
		};
		this.db.transaction((tx) => {
			tx.insert(campaigns).values(campaign).run();
			tx.insert(memberships)
				.values({
					campaignId: campaign.id,
					userId,
					role: "dm",
					addedBy: userId,
					createdAt: campaign.createdAt,
				})
				.run();
		});
		this.logger.info({ campaignId: campaign.id }, "campaign.created");
		return { id: campaign.id, name: campaign.name, role: "dm", live: false };
	}

	/** The user's role in a campaign, or undefined when they aren't a member. */
	roleOf(campaignId: string, userId: string): Role | undefined {
		return this.db
			.select({ role: memberships.role })
			.from(memberships)
			.where(and(eq(memberships.campaignId, campaignId), eq(memberships.userId, userId)))
			.get()?.role;
	}

	/** A campaign as one of its members sees it; 404 for anyone else. */
	summaryFor(campaignId: string, userId: string): CampaignSummary {
		const role = this.roleOf(campaignId, userId);
		const campaign = role === undefined ? undefined : this.find(campaignId);
		if (role === undefined || campaign === undefined) throw new AppError("common.not_found");
		return { id: campaign.id, name: campaign.name, role, live: this.isLive(campaign.id) };
	}

	/** Throws 404 unless the user is a DM of the campaign: players can't see settings (E3.2). */
	requireDm(campaignId: string, userId: string): Campaign {
		const campaign = this.roleOf(campaignId, userId) === "dm" ? this.find(campaignId) : undefined;
		if (campaign === undefined) throw new AppError("common.not_found");
		return campaign;
	}

	settings(campaignId: string, userId: string): CampaignSettings {
		const campaign = this.requireDm(campaignId, userId);
		return { name: campaign.name, newPageVisibility: campaign.newPageVisibility };
	}

	updateSettings(
		campaignId: string,
		userId: string,
		changes: UpdateCampaignSettingsRequest,
	): CampaignSettings {
		this.requireDm(campaignId, userId);
		this.db
			.update(campaigns)
			.set({
				...(changes.name === undefined ? {} : { name: changes.name.trim() }),
				...(changes.newPageVisibility === undefined
					? {}
					: { newPageVisibility: changes.newPageVisibility }),
			})
			.where(eq(campaigns.id, campaignId))
			.run();
		this.logger.info(
			{ campaignId, fields: Object.keys(changes).join(",") },
			"campaign.settings_changed",
		);
		this.realtime.publish(topic("campaign", campaignId), CAMPAIGN_UPDATED);
		return this.settings(campaignId, userId);
	}

	private find(campaignId: string): Campaign | undefined {
		return this.db.select().from(campaigns).where(eq(campaigns.id, campaignId)).get();
	}
}
