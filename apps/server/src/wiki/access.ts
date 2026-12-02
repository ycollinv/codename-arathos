import type { Role } from "@arathos/shared";

/**
 * The visibility model (spec, E6), in one place. Everything that reads wiki content asks
 * these functions; nothing else decides who may read what.
 *
 * A page or section is readable when the viewer belongs to one of the page's campaigns,
 * its parent is readable, and either it is revealed, or the viewer is its owner, on its
 * share list or a DM of its home campaign. The header section follows its page.
 */

export interface ViewerAccess {
	userId: string;
	/** The viewer's role in every campaign they belong to. */
	roles: ReadonlyMap<string, Role>;
}

export interface ResourceFacts {
	ownerId: string;
	homeCampaignId: string;
	state: "revealed" | "hidden";
	shares: ReadonlySet<string>;
}

export interface PageFacts extends ResourceFacts {
	campaignIds: readonly string[];
}

export interface SectionFacts extends ResourceFacts {
	kind: "header" | "section";
}

const isDmOf = (viewer: ViewerAccess, campaignId: string) => viewer.roles.get(campaignId) === "dm";

function canReadResource(viewer: ViewerAccess, resource: ResourceFacts): boolean {
	return (
		resource.state === "revealed" ||
		resource.ownerId === viewer.userId ||
		resource.shares.has(viewer.userId) ||
		isDmOf(viewer, resource.homeCampaignId)
	);
}

/** Whether the viewer belongs to one of the page's campaigns; nobody else sees it at all. */
export function belongsToPage(viewer: ViewerAccess, page: PageFacts): boolean {
	return page.campaignIds.some((id) => viewer.roles.has(id));
}

export function canReadPage(viewer: ViewerAccess, page: PageFacts): boolean {
	return belongsToPage(viewer, page) && canReadResource(viewer, page);
}

export function canReadSection(
	viewer: ViewerAccess,
	page: PageFacts,
	section: SectionFacts,
): boolean {
	if (!canReadPage(viewer, page)) return false;
	return section.kind === "header" || canReadResource(viewer, section);
}

/** Hide, reveal and share: the owner or a DM of the home campaign (E6.1–E6.3). */
export function canManage(viewer: ViewerAccess, resource: ResourceFacts): boolean {
	return resource.ownerId === viewer.userId || isDmOf(viewer, resource.homeCampaignId);
}

/** Add the page to another campaign: its owner or a DM of any of its campaigns (E5.12). */
export function canAddToCampaign(viewer: ViewerAccess, page: PageFacts): boolean {
	return page.ownerId === viewer.userId || page.campaignIds.some((id) => isDmOf(viewer, id));
}

/** DMs of the home campaign see a hidden resource's owner (E6.4). */
export function seesOwner(viewer: ViewerAccess, resource: ResourceFacts): boolean {
	return isDmOf(viewer, resource.homeCampaignId);
}

/** Edit a section: its author or a DM of its home campaign (spec: reading and editing). */
export function canEdit(viewer: ViewerAccess, section: ResourceFacts): boolean {
	return section.ownerId === viewer.userId || isDmOf(viewer, section.homeCampaignId);
}

/** Reorder a section: its author or a DM of the page's home campaign (E5.4). */
export function canReorder(viewer: ViewerAccess, page: PageFacts, section: ResourceFacts): boolean {
	return section.ownerId === viewer.userId || isDmOf(viewer, page.homeCampaignId);
}

/** Release someone else's lock: a DM of the section's home campaign (E5.6). */
export function canForceUnlock(viewer: ViewerAccess, section: ResourceFacts): boolean {
	return isDmOf(viewer, section.homeCampaignId);
}
