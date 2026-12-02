import type { MemberService } from "../campaigns/members.ts";
import type { CampaignService } from "../campaigns/service.ts";
import type { RealtimeHub } from "./hub.ts";

/**
 * The first topics (milestone 3.1). Their events carry no content: they say what changed,
 * and clients fetch it again through the same checks as any request.
 *
 * - `campaign:<id>`: members only. Snapshot: the campaign as the viewer sees it, and its
 *   members. Events: `campaign.updated`, `campaign.members_changed`.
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
	});

	hub.registerTopic({
		kind: "user",
		canRead: (viewer, id) => viewer.userId === id,
		snapshot: (viewer) => ({ campaigns: deps.campaigns.listFor(viewer.userId) }),
	});
}
