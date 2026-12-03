import {
	type AdminPage,
	extractWikiLinks,
	type HiddenInfo,
	type LinkTargets,
	type MetadataEntry,
	metadataEntrySchema,
	type PageSummary,
	type PageView,
	type SearchResult,
	type SectionView,
	titleKeyOf,
	topic,
	type UpdatePageDetailsRequest,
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
	pageImages,
	pages,
	pageTags,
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
import { SearchIndex, snippetOf } from "./search.ts";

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
	private readonly index: SearchIndex;

	constructor(deps: PageServiceDeps) {
		this.index = new SearchIndex(deps.db);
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
		const readable = this.loadPages(ids).filter(({ facts }) => canReadPage(viewer, facts));
		const tags = this.tagsOf(readable.map(({ page }) => page.id));
		return readable
			.map(({ page }) => ({
				id: page.id,
				title: page.title,
				hidden: page.state === "hidden",
				tags: tags.get(page.id) ?? [],
				updatedAt: page.updatedAt,
			}))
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
				editDetails: pageManage,
			},
			tags: this.tagsOf([page.id]).get(page.id) ?? [],
			metadata: metadataOf(page),
			thumbnail: page.thumbnailHash,
			updatedAt: page.updatedAt,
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
						delete: manage,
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
		this.index.putPage(page.id, page.title);
		this.logger.info({ campaignId, pageId: page.id, state }, "wiki.page_created");
		this.changed(page.id, new Set());
		return {
			id: page.id,
			title: page.title,
			hidden: state === "hidden",
			tags: [],
			updatedAt: now,
		};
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
		this.index.putSection(id, page.id, `${content.title} ${content.markdown}`);
		this.touch(page.id);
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
		this.index.putSection(sectionId, target.pageId, `${content.title} ${content.markdown}`);
		this.touch(target.pageId);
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

	// --- Details, deletion, images, search (E5.3, E5.9–E5.11) -----------------------------

	/**
	 * Renames the page and sets its thumbnail, tags and metadata: its owner or a DM of its
	 * home campaign (E5.3, ADR 0025). A new title must be free among pages they can read.
	 */
	updateDetails(
		campaignId: string,
		pageId: string,
		userId: string,
		changes: UpdatePageDetailsRequest,
	): void {
		const viewer = this.viewer(userId);
		const { page, facts } = this.readable(campaignId, pageId, viewer);
		if (!canManage(viewer, facts)) throw new AppError("common.forbidden");
		const before = this.readersOf(pageId);
		const set: Partial<Page> = { version: page.version + 1, updatedAt: this.now() };
		if (changes.title !== undefined && titleKey(changes.title) !== page.titleKey) {
			for (const id of facts.campaignIds) this.assertTitleFree(id, titleKey(changes.title), viewer);
		}
		if (changes.title !== undefined) {
			set.title = changes.title.trim();
			set.titleKey = titleKey(changes.title);
		}
		if (changes.metadata !== undefined) {
			set.metadataJson = JSON.stringify(
				changes.metadata.map((entry) => ({ key: entry.key.trim(), value: entry.value })),
			);
		}
		if (changes.thumbnail !== undefined) {
			if (changes.thumbnail !== null && this.image(pageId, changes.thumbnail) === undefined)
				throw new AppError("common.validation_failed");
			set.thumbnailHash = changes.thumbnail;
		}
		this.db.transaction((tx) => {
			tx.update(pages).set(set).where(eq(pages.id, pageId)).run();
			if (changes.tags !== undefined) {
				tx.delete(pageTags).where(eq(pageTags.pageId, pageId)).run();
				const seen = new Set<string>();
				changes.tags.forEach((tag, position) => {
					const key = titleKey(tag);
					if (seen.has(key)) return;
					seen.add(key);
					tx.insert(pageTags).values({ pageId, tag: tag.trim(), tagKey: key, position }).run();
				});
			}
		});
		this.indexPage(pageId);
		this.logger.info(
			{ campaignId, pageId, fields: Object.keys(changes).join(",") },
			"wiki.page_details_changed",
		);
		this.changed(pageId, before);
	}

	/** Deletes a page for good, in every campaign (E5.11): its owner or a DM of its home. */
	deletePage(campaignId: string, pageId: string, userId: string): void {
		const viewer = this.viewer(userId);
		const { facts } = this.readable(campaignId, pageId, viewer);
		if (!canManage(viewer, facts)) throw new AppError("common.forbidden");
		const before = this.readersOf(pageId);
		const sectionIds = this.db
			.select({ id: sections.id })
			.from(sections)
			.where(eq(sections.pageId, pageId))
			.all()
			.map((row) => row.id);
		const hashes = this.imageHashes(pageId);
		this.db.transaction((tx) => {
			tx.delete(shares)
				.where(and(eq(shares.resourceKind, "page"), eq(shares.resourceId, pageId)))
				.run();
			if (sectionIds.length > 0) {
				tx.delete(shares)
					.where(and(eq(shares.resourceKind, "section"), inArray(shares.resourceId, sectionIds)))
					.run();
			}
			tx.delete(pages).where(eq(pages.id, pageId)).run();
		});
		this.index.removePage(pageId);
		this.onImagesReleased(hashes);
		this.logger.info({ campaignId, pageId, sections: sectionIds.length }, "wiki.page_deleted");
		this.changed(pageId, before, { formerCampaigns: [...facts.campaignIds], gone: true });
	}

	/** Deletes a section for good (E5.11): its author or a DM of its home campaign. */
	deleteSection(campaignId: string, sectionId: string, userId: string): void {
		const viewer = this.viewer(userId);
		const target = this.locate(campaignId, "section", sectionId, viewer);
		if (target.kind === "header") throw new AppError("page.header_follows_page");
		if (!canManage(viewer, target)) throw new AppError("common.forbidden");
		const before = this.readersOf(target.pageId, sectionId);
		this.db.transaction((tx) => {
			tx.delete(shares)
				.where(and(eq(shares.resourceKind, "section"), eq(shares.resourceId, sectionId)))
				.run();
			tx.delete(sections).where(eq(sections.id, sectionId)).run();
		});
		this.index.removeSection(sectionId);
		this.touch(target.pageId);
		this.logger.info({ campaignId, pageId: target.pageId, sectionId }, "wiki.section_deleted");
		this.changed(target.pageId, before, { sectionId, gone: true });
	}

	/** Called with content hashes a deleted page no longer uses (files may go). */
	private onImagesReleased: (hashes: string[]) => void = () => undefined;
	private onPageChanged: (pageId: string) => void = () => undefined;
	/** Called with the page id after any change to a page or its sections (ADR 0029). */
	setPageWatcher(watcher: (pageId: string) => void): void {
		this.onPageChanged = watcher;
	}

	/**
	 * A section the viewer can read through this campaign, with its page, for widgets
	 * (E9.2); undefined when it is gone or unreadable.
	 */
	readableSection(campaignId: string, sectionId: string, userId: string) {
		try {
			this.locate(campaignId, "section", sectionId, this.viewer(userId));
		} catch {
			return undefined;
		}
		return this.sectionContent(sectionId);
	}

	/** A page the viewer can read through this campaign, for widgets (E9.4); else undefined. */
	readablePage(campaignId: string, pageId: string, userId: string): Page | undefined {
		try {
			return this.readable(campaignId, pageId, this.viewer(userId)).page;
		} catch {
			return undefined;
		}
	}

	/** A page's thumbnail image, if it has one (E9.4). */
	thumbnailImage(pageId: string) {
		const page = this.db.select().from(pages).where(eq(pages.id, pageId)).get();
		return page?.thumbnailHash == null ? undefined : this.image(pageId, page.thumbnailHash);
	}

	/** A section and its page as they are, for the display view (ADR 0029); undefined if gone. */
	sectionContent(sectionId: string) {
		const section = this.db.select().from(sections).where(eq(sections.id, sectionId)).get();
		if (section === undefined) return undefined;
		const page = this.db.select().from(pages).where(eq(pages.id, section.pageId)).get();
		return page === undefined ? undefined : { page, section };
	}

	/**
	 * An image the display view may show (E9.2): its page's thumbnail, or one embedded in the
	 * section on show. Anything else is a 404.
	 */
	displayImage(sectionId: string, name: string) {
		const content = this.sectionContent(sectionId);
		if (content === undefined) throw new AppError("common.not_found");
		const shown =
			content.page.thumbnailHash === name || content.section.markdown.includes(`![[${name}]]`);
		const image = shown ? this.image(content.page.id, name) : undefined;
		if (image === undefined) throw new AppError("common.not_found");
		return image;
	}

	setImagesReleased(handler: (hashes: string[]) => void): void {
		this.onImagesReleased = handler;
	}

	/** Anyone who can read the page may upload to it, as they may add a section. */
	assertCanUpload(campaignId: string, pageId: string, userId: string): void {
		this.readable(campaignId, pageId, this.viewer(userId));
	}

	image(pageId: string, name: string) {
		return this.db
			.select()
			.from(pageImages)
			.where(and(eq(pageImages.pageId, pageId), eq(pageImages.name, name)))
			.get();
	}

	private imageHashes(pageId: string): string[] {
		return this.db
			.select({ hash: pageImages.hash })
			.from(pageImages)
			.where(eq(pageImages.pageId, pageId))
			.all()
			.map((row) => row.hash);
	}

	/**
	 * An image the viewer may see (E5.9): the thumbnail of a page they can read, or one
	 * embedded in a section they can read. Anything else is a 404.
	 */
	readableImage(campaignId: string, pageId: string, name: string, userId: string) {
		const viewer = this.viewer(userId);
		const { page, facts } = this.readable(campaignId, pageId, viewer);
		const image = this.image(pageId, name);
		if (image === undefined) throw new AppError("common.not_found");
		if (page.thumbnailHash === name) return image;
		const rows = this.db.select().from(sections).where(eq(sections.pageId, pageId)).all();
		const shareSets = this.shareSets(
			"section",
			rows.map((r) => r.id),
		);
		const embed = `![[${name}]]`;
		const used = rows.some(
			(section) =>
				section.markdown.includes(embed) &&
				canReadSection(viewer, facts, sectionFacts(section, shareSets)),
		);
		if (!used) throw new AppError("common.not_found");
		return image;
	}

	/**
	 * Full-text search in a campaign (E5.10): only pages and sections the viewer can read,
	 * so results never include or hint at anything else.
	 */
	search(campaignId: string, userId: string, query: string): SearchResult[] {
		const viewer = this.viewer(userId);
		if (!viewer.roles.has(campaignId)) throw new AppError("common.not_found");
		const rows = this.index.query(query);
		const loaded = new Map(
			this.loadPages([...new Set(rows.map((r) => r.page_id))]).map((l) => [l.page.id, l]),
		);
		const sectionRows = new Map(
			rows.some((r) => r.kind === "section")
				? this.db
						.select()
						.from(sections)
						.where(
							inArray(
								sections.id,
								rows.filter((r) => r.kind === "section").map((r) => r.resource_id),
							),
						)
						.all()
						.map((s) => [s.id, s])
				: [],
		);
		const shareSets = this.shareSets("section", [...sectionRows.keys()]);
		const results: SearchResult[] = [];
		for (const row of rows) {
			const page = loaded.get(row.page_id);
			if (page === undefined || !page.facts.campaignIds.includes(campaignId)) continue;
			if (!canReadPage(viewer, page.facts)) continue;
			let section: Section | undefined;
			if (row.kind === "section") {
				section = sectionRows.get(row.resource_id);
				if (section === undefined) continue;
				if (!canReadSection(viewer, page.facts, sectionFacts(section, shareSets))) continue;
			}
			results.push({
				pageId: page.page.id,
				pageTitle: page.page.title,
				campaignId,
				sectionId: section?.id ?? null,
				sectionTitle: section === undefined ? null : section.title,
				snippet: snippetOf(row.body, query),
			});
			if (results.length >= 50) break;
		}
		this.logger.info({ campaignId, results: results.length }, "wiki.searched");
		return results;
	}

	private tagsOf(pageIds: readonly string[]): Map<string, string[]> {
		const result = new Map<string, string[]>();
		if (pageIds.length === 0) return result;
		const rows = this.db
			.select()
			.from(pageTags)
			.where(inArray(pageTags.pageId, [...pageIds]))
			.orderBy(pageTags.position)
			.all();
		for (const row of rows) result.set(row.pageId, [...(result.get(row.pageId) ?? []), row.tag]);
		return result;
	}

	/** The page's own search row: title, tags and metadata. */
	private indexPage(pageId: string): void {
		const page = this.db.select().from(pages).where(eq(pages.id, pageId)).get();
		if (page === undefined) return;
		const tags = this.tagsOf([pageId]).get(pageId) ?? [];
		const metadata = metadataOf(page).flatMap((entry) => [entry.key, entry.value]);
		this.index.putPage(pageId, [page.title, ...tags, ...metadata].join(" "));
	}

	/** Any change to a page or its sections makes it "last updated" now. */
	private touch(pageId: string): void {
		this.db.update(pages).set({ updatedAt: this.now() }).where(eq(pages.id, pageId)).run();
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
		options: { sectionId?: string | undefined; formerCampaigns?: string[]; gone?: boolean } = {},
	) {
		// Something deleted concerns only those who could read it.
		const after = options.gone ? new Set<string>() : this.readersOf(pageId, options.sectionId);
		const formerCampaigns = options.formerCampaigns ?? [];
		const notify = [...new Set([...before, ...after])];
		const campaignIds = [
			...new Set([...(this.loadPages([pageId])[0]?.facts.campaignIds ?? []), ...formerCampaigns]),
		];
		for (const id of campaignIds) {
			this.realtime.publish(topic("campaign", id), WIKI_PAGE_CHANGED, { pageId, notify });
		}
		this.onPageChanged(pageId);
	}
}

/** The campaign to open a page through: the current one if it's there, else one the viewer is in. */
function openThrough(page: PageFacts, current: string, viewer: ViewerAccess): string {
	if (page.campaignIds.includes(current)) return current;
	return page.campaignIds.find((id) => viewer.roles.has(id)) ?? current;
}

function metadataOf(page: Page): MetadataEntry[] {
	try {
		const parsed = metadataEntrySchema.array().safeParse(JSON.parse(page.metadataJson));
		return parsed.success ? parsed.data : [];
	} catch {
		return [];
	}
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
