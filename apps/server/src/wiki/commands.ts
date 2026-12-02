import {
	draftCommandSchema,
	type LockResult,
	lockCommandSchema,
	unlockCommandSchema,
	WIKI_DRAFT,
	WIKI_FORCE_UNLOCK,
	WIKI_LOCK,
	WIKI_UNLOCK,
} from "@arathos/shared";
import type { RealtimeHub } from "../realtime/hub.ts";
import type { SectionLocks } from "./locks.ts";

/**
 * Locks and drafts travel over the live connection, so a dropped editor is noticed
 * (ADR 0024). Saving a section stays an HTTP request.
 */
export function registerWikiCommands(hub: RealtimeHub, locks: SectionLocks): void {
	hub.registerCommand({
		type: WIKI_LOCK,
		payload: lockCommandSchema,
		handle: ({ viewer, connectionId }, { campaignId, sectionId }): LockResult =>
			locks.acquire({ userId: viewer.userId, connectionId }, campaignId, sectionId),
	});
	hub.registerCommand({
		type: WIKI_UNLOCK,
		payload: unlockCommandSchema,
		handle: ({ viewer }, { campaignId, sectionId, discard }) => {
			locks.release(viewer.userId, campaignId, sectionId, discard);
			return {};
		},
	});
	hub.registerCommand({
		type: WIKI_DRAFT,
		payload: draftCommandSchema,
		handle: ({ viewer }, { sectionId, title, markdown }) => {
			locks.saveDraft(viewer.userId, sectionId, { title, markdown });
			return {};
		},
	});
	hub.registerCommand({
		type: WIKI_FORCE_UNLOCK,
		payload: lockCommandSchema,
		handle: ({ viewer }, { campaignId, sectionId }) => {
			locks.forceRelease(viewer.userId, campaignId, sectionId);
			return {};
		},
	});
	hub.onDisconnect((connectionId) => locks.connectionClosed(connectionId));
}
