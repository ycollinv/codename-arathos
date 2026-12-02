import {
	type AdminPage,
	extractWikiLinks,
	type HiddenInfo,
	type LinkTargets,
	type PageSummary,
	type PageView,
	type SectionView,
	titleKeyOf,
	topic,
	type Visibility,
	WIKI_PAGE_CHANGED,
} from "@arathos/shared";
import { and, eq, inArray, like } from "drizzle-orm";
import type { CampaignService } from "../campaigns/service.ts";
import type { Db } from "../db/client.ts";
import {
	campaigns,
	links,
	memberships,
	type Page,
	pageCampaigns,
	pages,
	type Section,
	sections,
	shares,
	users,
} from "../db/schema.ts";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../logging/logger.ts";
import { noRealtime, type Realtime } from "../realtime/hub.ts";
import {
	canAddToCampaign,
	canEdit,
	canForceUnlock,
	canManage,
	canReadPage,
	canReadSection,
	canReorder,
	type PageFacts,
	type SectionFacts,
	seesOwner,
	type ViewerAccess,
} from "./access.ts";

const byTitle = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** Titles compare ignoring case (ADR 0020). */
export const titleKey = (title: string) => title.trim().toLocaleLowerCase("en");

export type ResourceKind = "page" | "section";

export interface PageServiceDeps {
	db: Db;
	logger: Logger;
	campaigns: CampaignService;
	now?: () => number;
	realtime?: Realtime;
}

interface LoadedPage {
	page: Page;
	facts: PageFacts;
}

/**
 * Wiki pages and sections (E5.1, E5.12, E5.13, E6, E1.8). Every read goes through
 * `view`/`list`, which build what one viewer may see from the rules in access.ts; anything
 * a viewer can't read answers 404, like something that doesn't exist.
 */
export class PageService {
	private readonly db: Db;
	private readonly logger: Logger;
	private readonly campaigns: CampaignService;
	private readonly now: () => number;
	private readonly realtime: Realtime;
	/** Who holds each section's lock (set by SectionLocks). */
	private lockHolder: (sectionId: string) => string | undefined = () => undefined;

	constructor(deps: PageServiceDeps) {
		this.db = deps.db;
		this.logger = deps.logger;
		this.campaigns = deps.campaigns;
		this.now = deps.now ?? Date.now;
		this.realtime = deps.realtime ?? noRealtime;
	}

	setLockHolder(holder: (sectionId: string) => string | undefined): void {
		this.lockHolder = holder;
	}

	// --- Reading ---------------------------------------------------------------------------

	/** The pages of a campaign the viewer may read, by title (E5.1). */
	list(campaignId: string, userId: string): PageSummary[] {
		const viewer = this.viewer(userId);
		if (!viewer.roles.has(campaignId)) throw new AppError("common.not_found");
		const ids = this.db
			.select({ id: pageCampaigns.pageId })
			.from(pageCampaigns)
			.where(eq(pageCampaigns.campaignId, campaignId))
			.all()
			.map((row) => row.id);
		return this.loadPages(ids)
			.filter(({ facts }) => canReadPage(viewer, facts))
			.map(({ page }) => ({ id: page.id, title: page.title, hidden: page.state === "hidden" }))
			.sort((a, b) => byTitle.compare(a.title, b.title));
	}

	/** A page as the viewer may read it, opened from one of its campaigns. */
	view(campaignId: string, pageId: string, userId: string): PageView {
		const viewer = this.viewer(userId);
		const { page, facts } = this.readable(campaignId, pageId, viewer);
		const names = this.campaignNames([...facts.campaignIds, facts.homeCampaignId]);
		const people = new Map<string, string>();
		const sectionRows = this.db
			.select()
			.from(sections)
			.where(eq(sections.pageId, page.id))
			.orderBy(sections.position)
			.all();
		const sectionShares = this.shareSets(
			"section",
			sectionRows.map((s) => s.id),
		);
		const readable = sectionRows
			.map((section) => ({ section, facts: sectionFacts(section, sectionShares) }))
			.filter((s) => canReadSection(viewer, facts, s.facts));
		const userIds = new Set<string>([page.ownerId, ...facts.shares]);
		for (const s of readable) {
			userIds.add(s.section.authorId);
			const holder = this.lockHolder(s.section.id);
			if (holder !== undefined) userIds.add(holder);
			for (const id of s.facts.shares) userIds.add(id);
			names.set(s.section.homeCampaignId, "");
		}
		for (const [id, name] of this.campaignNames([...names.keys()])) names.set(id, name);
		for (const [id, name] of this.usernames([...userIds])) people.set(id, name);

		const person = (id: string) => ({ userId: id, username: people.get(id) ?? "" });
		const hiddenInfo = (facts: PageFacts | SectionFacts): HiddenInfo | null =>
			facts.state === "revealed"
				? null
				: {
						homeCampaign: { id: facts.homeCampaignId, name: names.get(facts.homeCampaignId) ?? "" },
						...(seesOwner(viewer, facts) ? { owner: person(facts.ownerId) } : {}),
						mine: facts.ownerId === viewer.userId,
					};
		const shareList = (set: ReadonlySet<string>) =>
			[...set].map(person).sort((a, b) => byTitle.compare(a.username, b.username));

		const pageManage = canManage(viewer, facts);
		return {
			id: page.id,
			title: page.title,
			campaigns: facts.campaignIds
				.map((id) => ({ id, name: names.get(id) ?? "" }))
				.sort((a, b) => byTitle.compare(a.name, b.name)),
			hidden: hiddenInfo(facts),
			rights: {
				manage: pageManage,
				moveHome: facts.ownerId === viewer.userId && facts.state === "hidden",
				addToCampaign: canAddToCampaign(viewer, facts),
			},
			...(pageManage ? { shares: shareList(facts.shares) } : {}),
			sections: readable.map(({ section, facts: sFacts }): SectionView => {
				const header = section.kind === "header";
				const manage = !header && canManage(viewer, sFacts);
				const holder = this.lockHolder(section.id);
				const lockedBy = holder === undefined ? null : person(holder);
				return {
					id: section.id,
					kind: section.kind,
					title: section.title,
					markdown: section.markdown,
					version: section.version,
					hidden: header ? null : hiddenInfo(sFacts),
					rights: {
						manage,
						moveHome: !header && sFacts.ownerId === viewer.userId && sFacts.state === "hidden",
						edit: canEdit(viewer, sFacts),
						reorder: !header && canReorder(viewer, facts, sFacts),
						forceUnlock:
							lockedBy !== null &&
							lockedBy.userId !== viewer.userId &&
							canForceUnlock(viewer, sFacts),
					},
					lockedBy,
					links: this.linkTargets(section, campaignId, viewer),
					...(manage ? { shares: shareList(sFacts.shares) } : {}),
				};
			}),
			backlinks: this.backlinks(page.id, campaignId, viewer),
		};
	}

	/**
	 * Where a section's links lead for this viewer: the saved page when they can read it,
	 * else a page of that title in the current campaign they can read. Pages they can't
	 * read never appear (E5.8, ADR 0023).
	 */
	private linkTargets(section: Section, campaignId: string, viewer: ViewerAccess): LinkTargets {
		const wanted = extractWikiLinks(section.markdown).map((link) => titleKeyOf(link.title));
		if (wanted.length === 0) return {};
		const saved = new Map(
			this.db
				.select()
				.from(links)
				.where(eq(links.fromSectionId, section.id))
				.all()
				.map((row) => [row.targetKey, row.toPageId]),
		);
		const savedFacts = new Map(
			this.loadPages([...saved.values()]).map((l) => [l.page.id, l.facts]),
		);
		const byTitle = this.readablePagesByTitle(campaignId, wanted, viewer);
		const targets: LinkTargets = {};
		for (const key of wanted) {
			const savedId = saved.get(key);
			const savedPage = savedId === undefined ? undefined : savedFacts.get(savedId);
			if (savedId !== undefined && savedPage !== undefined && canReadPage(viewer, savedPage)) {
				targets[key] = { pageId: savedId, campaignId: openThrough(savedPage, campaignId, viewer) };
				continue;
			}
			const found = byTitle.get(key);
			if (found !== undefined) {
				targets[key] = {
					pageId: found.pageId,
					campaignId: openThrough(found.facts, campaignId, viewer),
				};
			}
		}
		return targets;
	}

	/** Pages linking here, from sections the viewer can read, by title. */
	private backlinks(pageId: string, campaignId: string, viewer: ViewerAccess) {
		const rows = this.db
			.select({ section: sections })
			.from(links)
			.innerJoin(sections, eq(sections.id, links.fromSectionId))
			.where(eq(links.toPageId, pageId))
			.all();
		const fromPages = new Map(
			this.loadPages([...new Set(rows.map((r) => r.section.pageId))]).map((l) => [l.page.id, l]),
		);
		const shareSets = this.shareSets(
			"section",
			rows.map((r) => r.section.id),
		);
		const result = new Map<string, { pageId: string; title: string; campaignId: string }>();
		for (const { section } of rows) {
			const from = fromPages.get(section.pageId);
			if (from === undefined || from.page.id === pageId || result.has(from.page.id)) continue;
			if (!canReadSection(viewer, from.facts, sectionFacts(section, shareSets))) continue;
			result.set(from.page.id, {
				pageId: from.page.id,
				title: from.page.title,
				campaignId: openThrough(from.facts, campaignId, viewer),
			});
		}
		return [...result.values()].sort((a, b) => byTitle.compare(a.title, b.title));
	}

	/**
	 * Pages of a campaign by title key that the viewer can read. Titles are unique only
	 * among pages a person can read, so each key has at most one (ADR 0023).
	 */
	private readablePagesByTitle(
		campaignId: string,
		keys: readonly string[],
		viewer: ViewerAccess,
	): Map<string, { pageId: string; facts: PageFacts }> {
		const result = new Map<string, { pageId: string; facts: PageFacts }>();
		if (keys.length === 0) return result;
		const ids = this.db
			.select({ id: pages.id })
			.from(pages)
			.innerJoin(pageCampaigns, eq(pageCampaigns.pageId, pages.id))
			.where(and(eq(pageCampaigns.campaignId, campaignId), inArray(pages.titleKey, [...keys])))
			.all()
			.map((row) => row.id);
		// Someone who reads two pages of one title gets the older one.
		const loaded = this.loadPages(ids).sort((a, b) => a.page.createdAt - b.page.createdAt);
		for (const { page, facts } of loaded) {
			if (canReadPage(viewer, facts) && !result.has(page.titleKey)) {
				result.set(page.titleKey, { pageId: page.id, facts });
			}
		}
		return result;
	}

	/**
	 * Saves where a section's links lead. Links already saved keep their page, so a renamed
	 * page stays linked; new ones are looked up by title in the current campaign, among
	 * pages the writer can read.
	 */
	private storeLinks(
		sectionId: string,
		markdown: string,
		campaignId: string,
		viewer: ViewerAccess,
	): void {
		const wanted = new Set(extractWikiLinks(markdown).map((link) => titleKeyOf(link.title)));
		const saved = this.db.select().from(links).where(eq(links.fromSectionId, sectionId)).all();
		for (const row of saved) {
			if (!wanted.has(row.targetKey)) {
				this.db
					.delete(links)
					.where(and(eq(links.fromSectionId, sectionId), eq(links.targetKey, row.targetKey)))
					.run();
			}
		}
		const known = new Set(saved.map((row) => row.targetKey));
		// Only pages the writer can read: a hidden page can't be linked by someone who can't see it.
		const found = this.readablePagesByTitle(
			campaignId,
			[...wanted].filter((key) => !known.has(key)),
			viewer,
		);
		for (const [targetKey, { pageId }] of found) {
			this.db.insert(links).values({ fromSectionId: sectionId, targetKey, toPageId: pageId }).run();
		}
	}

	/**
	 * A new page picks up links already written to its title in its campaign, so its
	 * backlinks are complete from the start.
	 */
	private linkExisting(pageId: string, campaignId: string, key: string): void {
		const candidates = this.db
			.select({ id: sections.id, markdown: sections.markdown })
			.from(sections)
			.innerJoin(pageCampaigns, eq(pageCampaigns.pageId, sections.pageId))
			.where(and(eq(pageCampaigns.campaignId, campaignId), like(sections.markdown, "%[[%")))
			.all();
		for (const section of candidates) {
			if (!extractWikiLinks(section.markdown).some((link) => titleKeyOf(link.title) === key))
				continue;
			this.db
				.insert(links)
				.values({ fromSectionId: section.id, targetKey: key, toPageId: pageId })
				.onConflictDoNothing()
				.run();
		}
	}

	// --- Creating --------------------------------------------------------------------------

	/**
	 * A new page with only a header section (E5.1). The creator owns it; the campaign is its
	 * home and first campaign. DMs' pages start as the campaign setting says (E3.2).
	 */
	create(campaignId: string, userId: string, title: string): PageSummary {
		const role = this.campaigns.roleOf(campaignId, userId);
		if (role === undefined) throw new AppError("common.not_found");
		const viewer = this.viewer(userId);
		const state =
			role === "dm" ? this.campaigns.requireDm(campaignId, userId).newPageVisibility : "revealed";
		const now = this.now();
		const page = {
			id: crypto.randomUUID(),
			ownerId: userId,
			homeCampaignId: campaignId,
			state,
			title: title.trim(),
			titleKey: titleKey(title),
			createdAt: now,
			updatedAt: now,
		} as const;
		this.db.transaction((tx) => {
			this.assertTitleFree(campaignId, page.titleKey, viewer);
			tx.insert(pages).values(page).run();
			tx.insert(pageCampaigns)
				.values({ pageId: page.id, campaignId, addedBy: userId, createdAt: now })
				.run();
			tx.insert(sections)
				.values({
					id: crypto.randomUUID(),
					pageId: page.id,
					kind: "header",
					position: 0,
					authorId: userId,
					homeCampaignId: campaignId,
					state: "revealed",
					createdAt: now,
					updatedAt: now,
				})
				.run();
		});
		this.linkExisting(page.id, campaignId, page.titleKey);
		this.logger.info({ campaignId, pageId: page.id, state }, "wiki.page_created");
		this.changed(page.id, new Set());
		return { id: page.id, title: page.title, hidden: state === "hidden" };
	}

	/**
	 * Adds a section at the end of a page the user can read. Its home is the current
	 * campaign. (Editing sections arrives with E5.4; this is the model it will use.)
	 */
	addSection(
		campaignId: string,
		pageId: string,
		userId: string,
		content: { title: string; markdown: string; visibility: Visibility },
	): string {
		const viewer = this.viewer(userId);
		const { page } = this.readable(campaignId, pageId, viewer);
		const last = this.db
			.select({ position: sections.position })
			.from(sections)
			.where(eq(sections.pageId, page.id))
			.orderBy(sections.position)
			.all()
			.at(-1);
		const now = this.now();
		const id = crypto.randomUUID();
		this.db
			.insert(sections)
			.values({
				id,
				pageId: page.id,
				kind: "section",
				position: (last?.position ?? 0) + 1,
				title: content.title.trim(),
				markdown: content.markdown,
				authorId: userId,
				homeCampaignId: campaignId,
				state: content.visibility,
				createdAt: now,
				updatedAt: now,
			})
			.run();
		this.storeLinks(id, content.markdown, campaignId, viewer);
		this.logger.info({ campaignId, pageId, sectionId: id }, "wiki.section_added");
		this.changed(page.id, new Set(), { sectionId: id });
		return id;
	}

	/**
	 * Saves a section's title and Markdown (E5.5): its author, or a DM of its home campaign.
	 * A save based on an older version is refused, so nobody overwrites a newer change.
	 */
	updateSection(
		campaignId: string,
		sectionId: string,
		userId: string,
		content: { title: string; markdown: string; version: number },
	): void {
		const viewer = this.viewer(userId);
		const target = this.locate(campaignId, "section", sectionId, viewer);
		if (!canEdit(viewer, target)) throw new AppError("common.forbidden");
		if (target.version !== content.version) throw new AppError("common.conflict");
		const before = this.readersOf(target.pageId, sectionId);
		this.db
			.update(sections)
			.set({
				title: target.kind === "header" ? "" : content.title.trim(),
				markdown: content.markdown,
				version: target.version + 1,
				updatedAt: this.now(),
			})
			.where(eq(sections.id, sectionId))
			.run();
		this.storeLinks(sectionId, content.markdown, campaignId, viewer);
		this.logger.info({ campaignId, pageId: target.pageId, sectionId }, "wiki.section_saved");
		this.changed(target.pageId, before, { sectionId });
	}

	/**
	 * Moves a section one place up or down among the sections the viewer can read (E5.4):
	 * its author, or a DM of the page's home campaign. The header stays first.
	 */
	moveSection(campaignId: string, sectionId: string, userId: string, direction: "up" | "down") {
		const viewer = this.viewer(userId);
		const target = this.locate(campaignId, "section", sectionId, viewer);
		const { facts: pageFacts } = this.readable(campaignId, target.pageId, viewer);
		if (target.kind === "header" || !canReorder(viewer, pageFacts, target))
			throw new AppError("common.forbidden");
		const all = this.db
			.select()
			.from(sections)
			.where(and(eq(sections.pageId, target.pageId), eq(sections.kind, "section")))
			.orderBy(sections.position)
			.all();
		const shareSets = this.shareSets(
			"section",
			all.map((s) => s.id),
		);
		const visible = all.filter((s) =>
			canReadSection(viewer, pageFacts, sectionFacts(s, shareSets)),
		);
		const index = visible.findIndex((s) => s.id === sectionId);
		const other = visible[direction === "up" ? index - 1 : index + 1];
		const self = visible[index];
		if (other === undefined || self === undefined) return;
		this.db.transaction((tx) => {
			tx.update(sections).set({ position: other.position }).where(eq(sections.id, self.id)).run();
			tx.update(sections).set({ position: self.position }).where(eq(sections.id, other.id)).run();
		});
		this.logger.info(
			{ campaignId, pageId: target.pageId, sectionId, direction },
			"wiki.section_moved",
		);
		this.changed(target.pageId, this.readersOf(target.pageId, sectionId), { sectionId });
	}

	/** A section the user may edit through this campaign: 404 if unreadable, 403 if not theirs. */
	editable(campaignId: string, sectionId: string, userId: string) {
		const viewer = this.viewer(userId);
		const target = this.locate(campaignId, "section", sectionId, viewer);
		if (!canEdit(viewer, target)) throw new AppError("common.forbidden");
		return { pageId: target.pageId, version: target.version };
	}

	assertCanForceUnlock(campaignId: string, sectionId: string, userId: string): void {
		const viewer = this.viewer(userId);
		const target = this.locate(campaignId, "section", sectionId, viewer);
		if (!canForceUnlock(viewer, target)) throw new AppError("common.forbidden");
	}

	sectionVersion(sectionId: string): number {
		return (
			this.db
				.select({ version: sections.version })
				.from(sections)
				.where(eq(sections.id, sectionId))
				.get()?.version ?? 0
		);
	}

	/** Tells the section's readers that it changed (a lock taken or released). */
	sectionChanged(pageId: string, sectionId: string): void {
		this.changed(pageId, this.readersOf(pageId, sectionId), { sectionId });
	}

	// --- Visibility ------------------------------------------------------------------------

	/** Hide or reveal (E6.1, E6.2); any number of times. The header follows its page. */
	setVisibility(
		campaignId: string,
		kind: ResourceKind,
		id: string,
		userId: string,
		visibility: Visibility,
	): void {
		const target = this.managed(campaignId, kind, id, userId);
		const before = this.readersOf(target.pageId, sectionOf(kind, id));
		const table = kind === "page" ? pages : sections;
		this.db
			.update(table)
			.set({ state: visibility, updatedAt: this.now(), version: target.version + 1 })
			.where(eq(table.id, id))
			.run();
		this.logger.info({ campaignId, kind, resourceId: id, visibility }, "wiki.visibility_changed");
		this.changed(target.pageId, before, { sectionId: sectionOf(kind, id) });
	}

	/** Adds someone to the share list (E6.3): only members of the page's campaigns. */
	share(campaignId: string, kind: ResourceKind, id: string, userId: string, targetUserId: string) {
		const target = this.managed(campaignId, kind, id, userId);
		const eligible = this.shareCandidateIds(target.pageId);
		if (!eligible.has(targetUserId)) throw new AppError("page.share_not_allowed");
		const before = this.readersOf(target.pageId, sectionOf(kind, id));
		this.db
			.insert(shares)
			.values({
				resourceKind: kind,
				resourceId: id,
				userId: targetUserId,
				addedBy: userId,
				createdAt: this.now(),
			})
			.onConflictDoNothing()
			.run();
		this.logger.info({ campaignId, kind, resourceId: id, targetUserId }, "wiki.shared");
		this.changed(target.pageId, before, { sectionId: sectionOf(kind, id) });
	}

	unshare(
		campaignId: string,
		kind: ResourceKind,
		id: string,
		userId: string,
		targetUserId: string,
	) {
		const target = this.managed(campaignId, kind, id, userId);
		const before = this.readersOf(target.pageId, sectionOf(kind, id));
		this.db
			.delete(shares)
			.where(
				and(
					eq(shares.resourceKind, kind),
					eq(shares.resourceId, id),
					eq(shares.userId, targetUserId),
				),
			)
			.run();
		this.logger.info({ campaignId, kind, resourceId: id, targetUserId }, "wiki.unshared");
		this.changed(target.pageId, before, { sectionId: sectionOf(kind, id) });
	}

	/** Who the resource could be shared with: members of the page's campaigns but the owner. */
	shareCandidates(campaignId: string, kind: ResourceKind, id: string, userId: string) {
		const target = this.managed(campaignId, kind, id, userId);
		const ids = [...this.shareCandidateIds(target.pageId)].filter((u) => u !== target.ownerId);
		return [...this.usernames(ids)]
			.map(([id, username]) => ({ userId: id, username }))
			.sort((a, b) => byTitle.compare(a.username, b.username));
	}

	/**
	 * While hidden, its author moves the home to another of the page's campaigns they belong
	 * to (E5.13). A home outside the page's campaigns would leave its DMs unable to read it.
	 */
	moveHome(
		campaignId: string,
		kind: ResourceKind,
		id: string,
		userId: string,
		homeCampaignId: string,
	): void {
		const target = this.locate(campaignId, kind, id, this.viewer(userId));
		if (target.ownerId !== userId || target.kind === "header")
			throw new AppError("common.forbidden");
		if (target.state !== "hidden") throw new AppError("page.not_hidden");
		const facts = this.loadPages([target.pageId])[0]?.facts;
		if (
			facts === undefined ||
			!facts.campaignIds.includes(homeCampaignId) ||
			this.campaigns.roleOf(homeCampaignId, userId) === undefined
		) {
			throw new AppError("page.home_not_allowed");
		}
		const before = this.readersOf(target.pageId, sectionOf(kind, id));
		const table = kind === "page" ? pages : sections;
		this.db
			.update(table)
			.set({ homeCampaignId, updatedAt: this.now(), version: target.version + 1 })
			.where(eq(table.id, id))
			.run();
		this.logger.info({ campaignId, kind, resourceId: id, homeCampaignId }, "wiki.home_moved");
		this.changed(target.pageId, before, { sectionId: sectionOf(kind, id) });
	}

	// --- Campaigns of a page ---------------------------------------------------------------

	/** Every campaign on the instance the page isn't in yet, for adding it (E5.12). */
	campaignChoices(campaignId: string, pageId: string, userId: string) {
		const viewer = this.viewer(userId);
		const { facts } = this.readable(campaignId, pageId, viewer);
		if (!canAddToCampaign(viewer, facts)) throw new AppError("common.forbidden");
		return this.db
			.select({ id: campaigns.id, name: campaigns.name })
			.from(campaigns)
			.all()
			.filter((c) => !facts.campaignIds.includes(c.id))
			.sort((a, b) => byTitle.compare(a.name, b.name));
	}

	/**
	 * Adds the page to another campaign. Its members get the revealed content only; hidden
	 * content stays with its home campaign (E5.12, E6.7).
	 */
	addToCampaign(campaignId: string, pageId: string, userId: string, targetCampaignId: string) {
		const viewer = this.viewer(userId);
		const { page, facts } = this.readable(campaignId, pageId, viewer);
		if (!canAddToCampaign(viewer, facts)) throw new AppError("common.forbidden");
		if (facts.campaignIds.includes(targetCampaignId))
			throw new AppError("page.already_in_campaign");
		const exists = this.db
			.select({ id: campaigns.id })
			.from(campaigns)
			.where(eq(campaigns.id, targetCampaignId))
			.get();
		if (exists === undefined) throw new AppError("common.not_found");
		const before = this.readersOf(page.id);
		this.db.transaction((tx) => {
			this.assertTitleFree(targetCampaignId, page.titleKey, viewer);
			tx.insert(pageCampaigns)
				.values({ pageId, campaignId: targetCampaignId, addedBy: userId, createdAt: this.now() })
				.run();
		});
		this.logger.info({ campaignId, pageId, targetCampaignId }, "wiki.page_added_to_campaign");
		this.changed(page.id, before);
	}

	/** The admin's list: titles and campaigns only (E1.8). */
	adminList(): AdminPage[] {
		const rows = this.db.select({ id: pages.id, title: pages.title }).from(pages).all();
		const links = this.db
			.select({ pageId: pageCampaigns.pageId, id: campaigns.id, name: campaigns.name })
			.from(pageCampaigns)
			.innerJoin(campaigns, eq(campaigns.id, pageCampaigns.campaignId))
			.all();
		return rows
			.map((page) => ({
				...page,
				campaigns: links
					.filter((link) => link.pageId === page.id)
					.map(({ id, name }) => ({ id, name }))
					.sort((a, b) => byTitle.compare(a.name, b.name)),
			}))
			.sort((a, b) => byTitle.compare(a.title, b.title));
	}

	/**
	 * The admin detaches a campaign from a page that keeps at least one other (E1.8). Home
	 * campaigns don't move: secrets stay with their campaign (ADR 0020).
	 */
	adminRemoveCampaign(pageId: string, campaignId: string): void {
		const loaded = this.loadPages([pageId])[0];
		if (loaded === undefined || !loaded.facts.campaignIds.includes(campaignId))
			throw new AppError("common.not_found");
		if (loaded.facts.campaignIds.length < 2) throw new AppError("page.last_campaign");
		const before = this.readersOf(pageId);
		this.db
			.delete(pageCampaigns)
			.where(and(eq(pageCampaigns.pageId, pageId), eq(pageCampaigns.campaignId, campaignId)))
			.run();
		this.logger.info({ pageId, campaignId }, "admin.page_campaign_removed");
		this.changed(pageId, before, { formerCampaigns: [campaignId] });
	}

	// --- Internals -------------------------------------------------------------------------

	viewer(userId: string): ViewerAccess {
		const rows = this.db
			.select({ campaignId: memberships.campaignId, role: memberships.role })
			.from(memberships)
			.where(eq(memberships.userId, userId))
			.all();
		return { userId, roles: new Map(rows.map((r) => [r.campaignId, r.role])) };
	}

	/** The page, opened from a campaign the viewer is in and the page belongs to; else 404. */
	private readable(campaignId: string, pageId: string, viewer: ViewerAccess): LoadedPage {
		const loaded = this.loadPages([pageId])[0];
		if (
			loaded === undefined ||
			!viewer.roles.has(campaignId) ||
			!loaded.facts.campaignIds.includes(campaignId) ||
			!canReadPage(viewer, loaded.facts)
		) {
			throw new AppError("common.not_found");
		}
		return loaded;
	}

	/** A page or section the viewer can read through this campaign; else 404. */
	private locate(campaignId: string, kind: ResourceKind, id: string, viewer: ViewerAccess) {
		if (kind === "page") {
			const { page, facts } = this.readable(campaignId, id, viewer);
			return { ...facts, pageId: page.id, kind: "page" as const, version: page.version };
		}
		const section = this.db.select().from(sections).where(eq(sections.id, id)).get();
		if (section === undefined) throw new AppError("common.not_found");
		const { facts: pageFacts } = this.readable(campaignId, section.pageId, viewer);
		const facts = sectionFacts(section, this.shareSets("section", [section.id]));
		if (!canReadSection(viewer, pageFacts, facts)) throw new AppError("common.not_found");
		return { ...facts, pageId: section.pageId, kind: section.kind, version: section.version };
	}

	/** A resource the viewer may hide, reveal and share: 404 if unreadable, 403 if not theirs. */
	private managed(campaignId: string, kind: ResourceKind, id: string, userId: string) {
		const target = this.locate(campaignId, kind, id, this.viewer(userId));
		if (target.kind === "header") throw new AppError("page.header_follows_page");
		if (!canManage(this.viewer(userId), target)) throw new AppError("common.forbidden");
		return target;
	}

	private loadPages(ids: readonly string[]): LoadedPage[] {
		if (ids.length === 0) return [];
		const rows = this.db
			.select()
			.from(pages)
			.where(inArray(pages.id, [...ids]))
			.all();
		const links = this.db
			.select()
			.from(pageCampaigns)
			.where(inArray(pageCampaigns.pageId, [...ids]))
			.all();
		const pageShares = this.shareSets("page", ids);
		return rows.map((page) => ({
			page,
			facts: {
				ownerId: page.ownerId,
				homeCampaignId: page.homeCampaignId,
				state: page.state,
				shares: pageShares.get(page.id) ?? new Set(),
				campaignIds: links.filter((l) => l.pageId === page.id).map((l) => l.campaignId),
			},
		}));
	}

	private shareSets(kind: ResourceKind, ids: readonly string[]): Map<string, Set<string>> {
		const result = new Map<string, Set<string>>();
		if (ids.length === 0) return result;
		const rows = this.db
			.select()
			.from(shares)
			.where(and(eq(shares.resourceKind, kind), inArray(shares.resourceId, [...ids])))
			.all();
		for (const row of rows) {
			const set = result.get(row.resourceId) ?? new Set<string>();
			set.add(row.userId);
			result.set(row.resourceId, set);
		}
		return result;
	}

	private shareCandidateIds(pageId: string): Set<string> {
		const campaignIds = this.loadPages([pageId])[0]?.facts.campaignIds ?? [];
		if (campaignIds.length === 0) return new Set();
		return new Set(
			this.db
				.select({ userId: memberships.userId })
				.from(memberships)
				.where(inArray(memberships.campaignId, campaignIds))
				.all()
				.map((r) => r.userId),
		);
	}

	/**
	 * A title is taken only by a page the person can read in that campaign: a hidden page
	 * never blocks a title, so a refusal never reveals it (ADR 0023).
	 */
	private assertTitleFree(campaignId: string, key: string, viewer: ViewerAccess) {
		if (this.readablePagesByTitle(campaignId, [key], viewer).has(key))
			throw new AppError("page.title_taken");
	}

	private campaignNames(ids: readonly string[]): Map<string, string> {
		const unique = [...new Set(ids)];
		if (unique.length === 0) return new Map();
		return new Map(
			this.db
				.select({ id: campaigns.id, name: campaigns.name })
				.from(campaigns)
				.where(inArray(campaigns.id, unique))
				.all()
				.map((c) => [c.id, c.name]),
		);
	}

	private usernames(ids: readonly string[]): Map<string, string> {
		const unique = [...new Set(ids)];
		if (unique.length === 0) return new Map();
		return new Map(
			this.db
				.select({ id: users.id, username: users.username })
				.from(users)
				.where(inArray(users.id, unique))
				.all()
				.map((u) => [u.id, u.username]),
		);
	}

	/**
	 * Everyone who can read the page (or, given one, the section) right now: the people a
	 * change may concern. Others hear nothing, not even that something changed (E6.1).
	 */
	readersOf(pageId: string, sectionId?: string): Set<string> {
		const loaded = this.loadPages([pageId])[0];
		if (loaded === undefined) return new Set();
		const section =
			sectionId === undefined
				? undefined
				: this.db.select().from(sections).where(eq(sections.id, sectionId)).get();
		const facts =
			section === undefined
				? undefined
				: sectionFacts(section, this.shareSets("section", [section.id]));
		const readers = new Set<string>();
		const members = this.db
			.select({ userId: memberships.userId })
			.from(memberships)
			.where(inArray(memberships.campaignId, [...loaded.facts.campaignIds]))
			.all();
		for (const { userId } of members) {
			if (readers.has(userId)) continue;
			const viewer = this.viewer(userId);
			const reads =
				facts === undefined
					? canReadPage(viewer, loaded.facts)
					: canReadSection(viewer, loaded.facts, facts);
			if (reads) readers.add(userId);
		}
		return readers;
	}

	/**
	 * Tells readers before and after a change that the page changed, on the topic of every
	 * campaign it is (or was) in. The event holds the page id only; clients fetch again.
	 */
	private changed(
		pageId: string,
		before: ReadonlySet<string>,
		options: { sectionId?: string | undefined; formerCampaigns?: string[] } = {},
	) {
		const after = this.readersOf(pageId, options.sectionId);
		const formerCampaigns = options.formerCampaigns ?? [];
		const notify = [...new Set([...before, ...after])];
		const campaignIds = [
			...new Set([...(this.loadPages([pageId])[0]?.facts.campaignIds ?? []), ...formerCampaigns]),
		];
		for (const id of campaignIds) {
			this.realtime.publish(topic("campaign", id), WIKI_PAGE_CHANGED, { pageId, notify });
		}
	}
}

/** The campaign to open a page through: the current one if it's there, else one the viewer is in. */
function openThrough(page: PageFacts, current: string, viewer: ViewerAccess): string {
	if (page.campaignIds.includes(current)) return current;
	return page.campaignIds.find((id) => viewer.roles.has(id)) ?? current;
}

const sectionOf = (kind: ResourceKind, id: string) => (kind === "section" ? id : undefined);

function sectionFacts(section: Section, shareSets: Map<string, Set<string>>): SectionFacts {
	return {
		kind: section.kind,
		ownerId: section.authorId,
		homeCampaignId: section.homeCampaignId,
		state: section.state,
		shares: shareSets.get(section.id) ?? new Set(),
	};
}
