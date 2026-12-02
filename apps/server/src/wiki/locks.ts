import type { Draft } from "@arathos/shared";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { drafts } from "../db/schema.ts";
import { AppError } from "../http/errors.ts";
import type { Logger } from "../logging/logger.ts";
import type { PageService } from "./pages.ts";

/** A lock outlives its editor's connection by this long (E5.6). */
export const LOCK_GRACE_MS = 60_000;

interface Lock {
	userId: string;
	connectionId: string;
	pageId: string;
	release?: ReturnType<typeof setTimeout>;
}

export interface SectionLocksDeps {
	db: Db;
	logger: Logger;
	pages: PageService;
	now?: () => number;
	graceMs?: number;
	setTimer?: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
	clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
}

/**
 * Section locks and private drafts (E5.6, E5.7, ADR 0024). Locks live in memory and are
 * tied to the editor's connection: they end on save, on cancel, when a DM of the
 * section's home campaign releases them, or 60 seconds after the connection drops. Drafts
 * are in the database and only ever read by their writer.
 */
export class SectionLocks {
	private readonly locks = new Map<string, Lock>();
	private readonly db: Db;
	private readonly logger: Logger;
	private readonly pages: PageService;
	private readonly now: () => number;
	private readonly graceMs: number;
	private readonly setTimer: NonNullable<SectionLocksDeps["setTimer"]>;
	private readonly clearTimer: NonNullable<SectionLocksDeps["clearTimer"]>;

	constructor(deps: SectionLocksDeps) {
		this.db = deps.db;
		this.logger = deps.logger;
		this.pages = deps.pages;
		this.now = deps.now ?? Date.now;
		this.graceMs = deps.graceMs ?? LOCK_GRACE_MS;
		this.setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms));
		this.clearTimer = deps.clearTimer ?? ((timer) => clearTimeout(timer));
		this.pages.setLockHolder((sectionId) => this.locks.get(sectionId)?.userId);
	}

	/**
	 * Starts editing. Someone else's lock refuses; the editor's own lock (another tab or
	 * device, or a reconnect) moves to this connection. Answers with their draft, if any.
	 */
	acquire(
		user: { userId: string; connectionId: string },
		campaignId: string,
		sectionId: string,
	): { draft: Draft | null } {
		const target = this.pages.editable(campaignId, sectionId, user.userId);
		const existing = this.locks.get(sectionId);
		if (existing !== undefined && existing.userId !== user.userId) {
			throw new AppError("section.locked");
		}
		if (existing?.release !== undefined) this.clearTimer(existing.release);
		this.locks.set(sectionId, {
			userId: user.userId,
			connectionId: user.connectionId,
			pageId: target.pageId,
		});
		this.logger.info({ campaignId, sectionId, resumed: existing !== undefined }, "wiki.lock_taken");
		if (existing === undefined) this.pages.sectionChanged(target.pageId, sectionId);
		return { draft: this.draft(sectionId, user.userId) };
	}

	/** Stops editing (cancel). The draft is kept unless discarded. */
	release(userId: string, campaignId: string, sectionId: string, discard: boolean): void {
		const lock = this.locks.get(sectionId);
		if (discard) this.discardDraft(sectionId, userId);
		if (lock === undefined || lock.userId !== userId) return;
		this.drop(sectionId, lock);
		this.logger.info({ campaignId, sectionId, discard }, "wiki.lock_released");
	}

	/** A DM of the section's home campaign ends someone's lock; their draft stays theirs. */
	forceRelease(userId: string, campaignId: string, sectionId: string): void {
		this.pages.assertCanForceUnlock(campaignId, sectionId, userId);
		const lock = this.locks.get(sectionId);
		if (lock === undefined) return;
		this.drop(sectionId, lock);
		this.logger.info({ campaignId, sectionId, targetUserId: lock.userId }, "wiki.lock_forced");
	}

	/** Autosave while editing: only the lock holder writes a draft. */
	saveDraft(userId: string, sectionId: string, content: { title: string; markdown: string }) {
		const lock = this.locks.get(sectionId);
		if (lock === undefined || lock.userId !== userId) throw new AppError("section.not_locked");
		const baseVersion = this.pages.sectionVersion(sectionId);
		this.db
			.insert(drafts)
			.values({ sectionId, userId, ...content, baseVersion, updatedAt: this.now() })
			.onConflictDoUpdate({
				target: [drafts.sectionId, drafts.userId],
				set: { title: content.title, markdown: content.markdown, updatedAt: this.now() },
			})
			.run();
	}

	/** Saving is refused while someone else edits the section. */
	assertCanSave(userId: string, sectionId: string): void {
		const lock = this.locks.get(sectionId);
		if (lock !== undefined && lock.userId !== userId) throw new AppError("section.locked");
	}

	/** After a save: the lock ends and the draft is no longer needed. */
	saved(userId: string, sectionId: string): void {
		this.discardDraft(sectionId, userId);
		const lock = this.locks.get(sectionId);
		if (lock !== undefined && lock.userId === userId) this.drop(sectionId, lock);
	}

	/** A dropped connection keeps its locks for the grace period, then lets them go. */
	connectionClosed(connectionId: string): void {
		for (const [sectionId, lock] of this.locks) {
			if (lock.connectionId !== connectionId || lock.release !== undefined) continue;
			lock.release = this.setTimer(() => {
				if (this.locks.get(sectionId) !== lock) return;
				this.drop(sectionId, lock);
				this.logger.info({ sectionId }, "wiki.lock_expired");
			}, this.graceMs);
		}
	}

	holder(sectionId: string): string | undefined {
		return this.locks.get(sectionId)?.userId;
	}

	private drop(sectionId: string, lock: Lock): void {
		if (lock.release !== undefined) this.clearTimer(lock.release);
		this.locks.delete(sectionId);
		this.pages.sectionChanged(lock.pageId, sectionId);
	}

	private draft(sectionId: string, userId: string): Draft | null {
		const row = this.db
			.select()
			.from(drafts)
			.where(and(eq(drafts.sectionId, sectionId), eq(drafts.userId, userId)))
			.get();
		return row === undefined
			? null
			: { title: row.title, markdown: row.markdown, baseVersion: row.baseVersion };
	}

	private discardDraft(sectionId: string, userId: string): void {
		this.db
			.delete(drafts)
			.where(and(eq(drafts.sectionId, sectionId), eq(drafts.userId, userId)))
			.run();
	}
}
