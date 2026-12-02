import { MEMBER_SEARCH_LIMIT, type Member, type Role } from "@arathos/shared";
import { and, eq, isNull, like, notInArray } from "drizzle-orm";
import { usernameKey } from "../auth/crypto.ts";
import type { Db } from "../db/client.ts";
import { memberships, users } from "../db/schema.ts";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../logging/logger.ts";
import type { CampaignService } from "./service.ts";

const byName = new Intl.Collator("en", { sensitivity: "base", numeric: true });

export interface MemberServiceDeps {
	db: Db;
	logger: Logger;
	campaigns: CampaignService;
	now?: () => number;
}

/**
 * Membership and roles (stories E3.3–E3.6). Only DMs change membership, nobody joins or
 * leaves on their own, and at least one DM always remains.
 */
export class MemberService {
	private readonly db: Db;
	private readonly logger: Logger;
	private readonly campaigns: CampaignService;
	private readonly now: () => number;

	constructor(deps: MemberServiceDeps) {
		this.db = deps.db;
		this.logger = deps.logger;
		this.campaigns = deps.campaigns;
		this.now = deps.now ?? Date.now;
	}

	/** Every member and their role, for any member (story E3.5); 404 for anyone else. */
	list(campaignId: string, viewerId: string): Member[] {
		if (this.campaigns.roleOf(campaignId, viewerId) === undefined)
			throw new AppError("common.not_found");
		return this.db
			.select({ userId: users.id, username: users.username, role: memberships.role })
			.from(memberships)
			.innerJoin(users, eq(users.id, memberships.userId))
			.where(eq(memberships.campaignId, campaignId))
			.all()
			.sort((a, b) => byName.compare(a.username, b.username));
	}

	/**
	 * Active accounts whose username starts with `prefix`, not already members; up to 10
	 * (story E3.3, ADR 0018). DMs only.
	 */
	search(campaignId: string, dmId: string, prefix: string): { userId: string; username: string }[] {
		this.campaigns.requireDm(campaignId, dmId);
		const key = usernameKey(prefix);
		if (key === "") return [];
		const members = this.db
			.select({ userId: memberships.userId })
			.from(memberships)
			.where(eq(memberships.campaignId, campaignId));
		const escaped = key.replace(/[\\%_]/g, (ch) => `\\${ch}`);
		return this.db
			.select({ userId: users.id, username: users.username })
			.from(users)
			.where(
				and(
					like(users.usernameKey, `${escaped}%`),
					isNull(users.disabledAt),
					notInArray(users.id, members),
				),
			)
			.all()
			.sort((a, b) => byName.compare(a.username, b.username))
			.slice(0, MEMBER_SEARCH_LIMIT);
	}

	/** Adds an active account as a player, at once (story E3.3). */
	add(campaignId: string, dmId: string, userId: string): Member {
		this.campaigns.requireDm(campaignId, dmId);
		const user = this.db.select().from(users).where(eq(users.id, userId)).get();
		if (user === undefined || user.disabledAt !== null) throw new AppError("common.not_found");
		if (this.campaigns.roleOf(campaignId, userId) !== undefined)
			throw new AppError("campaign.already_member");
		this.db
			.insert(memberships)
			.values({ campaignId, userId, role: "player", addedBy: dmId, createdAt: this.now() })
			.run();
		this.logger.info({ campaignId, targetUserId: userId }, "campaign.member_added");
		return { userId, username: user.username, role: "player" };
	}

	/** Promotes a member to DM or demotes another DM to player (story E3.4). */
	setRole(campaignId: string, dmId: string, userId: string, role: Role): void {
		this.campaigns.requireDm(campaignId, dmId);
		if (userId === dmId) throw new AppError("campaign.cannot_change_own_role");
		const current = this.campaigns.roleOf(campaignId, userId);
		if (current === undefined) throw new AppError("common.not_found");
		if (current === role) return;
		this.db.transaction((tx) => {
			if (current === "dm") this.ensureAnotherDm(tx as unknown as Db, campaignId, userId);
			tx.update(memberships)
				.set({ role })
				.where(and(eq(memberships.campaignId, campaignId), eq(memberships.userId, userId)))
				.run();
		});
		this.logger.info({ campaignId, targetUserId: userId, role }, "campaign.role_changed");
	}

	/**
	 * Removes a member: they lose access to the campaign at once (story E3.6). A DM can't
	 * remove themselves, since members can't leave on their own.
	 */
	remove(campaignId: string, dmId: string, userId: string): void {
		this.campaigns.requireDm(campaignId, dmId);
		if (userId === dmId) throw new AppError("campaign.cannot_remove_self");
		const current = this.campaigns.roleOf(campaignId, userId);
		if (current === undefined) throw new AppError("common.not_found");
		this.db.transaction((tx) => {
			if (current === "dm") this.ensureAnotherDm(tx as unknown as Db, campaignId, userId);
			tx.delete(memberships)
				.where(and(eq(memberships.campaignId, campaignId), eq(memberships.userId, userId)))
				.run();
		});
		this.logger.info({ campaignId, targetUserId: userId }, "campaign.member_removed");
	}

	/**
	 * Refuses a change that would leave the campaign without a DM (story E3.4). DMs can't
	 * demote or remove themselves, so the API can't reach this today; it guards the rule
	 * itself, inside the same transaction as the change.
	 */
	private ensureAnotherDm(db: Db, campaignId: string, leavingDmId: string): void {
		const dms = db
			.select({ userId: memberships.userId })
			.from(memberships)
			.where(and(eq(memberships.campaignId, campaignId), eq(memberships.role, "dm")))
			.all();
		if (!dms.some((dm) => dm.userId !== leavingDmId)) throw new AppError("campaign.last_dm");
	}
}
