import type { MemberService } from "../campaigns/members.ts";
import type { CampaignService } from "../campaigns/service.ts";
import type { RealtimeHub } from "./hub.ts";

/**
 * The first topics (milestone 3.1). Their events carry no content: they say what changed,
 * and clients fetch it again through the same checks as any request.
 *
 * - `campaign:<id>`: members only. Snapshot: the campaign as the viewer sees it, and its
 *   members. Events: `campaign.updated`, `campaign.members_changed`, and
 *   `wiki.page_changed` ({ pageId }), which reaches only those who could read the change
 *   before or after it (ADR 0020).
 * - `user:<id>`: only that user. Snapshot: their campaigns. Event: `user.campaigns_changed`.
 */
export function registerCoreTopics(
	hub: RealtimeHub,
	deps: { campaigns: CampaignService; members: MemberService },
): void {
	hub.registerTopic({
		kind: "campaign",
		canRead: (viewer, id) => deps.campaigns.roleOf(id, viewer.userId) !== undefined,
		snapshot: (viewer, id) => ({
			campaign: deps.campaigns.summaryFor(id, viewer.userId),
			members: deps.members.list(id, viewer.userId),
		}),
		project: (viewer, _id, _type, payload) => projectNotify(viewer.userId, payload),
	});

	hub.registerTopic({
		kind: "user",
		canRead: (viewer, id) => viewer.userId === id,
		snapshot: (viewer) => ({ campaigns: deps.campaigns.listFor(viewer.userId) }),
	});
}

/**
 * Events that name their audience (`notify`) reach only those users, without the list:
 * someone who can't read a page never learns that it changed.
 */
export function projectNotify(userId: string, payload: unknown): unknown {
	if (typeof payload !== "object" || payload === null || !("notify" in payload)) return payload;
	const { notify, ...rest } = payload as { notify: unknown };
	return Array.isArray(notify) && notify.includes(userId) ? rest : undefined;
}
