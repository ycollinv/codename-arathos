import { z } from "zod";
import { visibilitySchema } from "./campaigns.ts";

export const PAGE_TITLE_MAX = 120;

/** 1–120 characters; unique per campaign, ignoring case (ADR 0020). */
export const pageTitleSchema = z.string().trim().min(1).max(PAGE_TITLE_MAX);

export const SECTION_TITLE_MAX = 120;

/** A page in a campaign's list, as the viewer may see it (story E5.1). */
export const pageSummarySchema = z.object({
	id: z.string(),
	title: z.string(),
	hidden: z.boolean(),
});
export type PageSummary = z.infer<typeof pageSummarySchema>;

export const listPagesResponseSchema = z.object({ pages: z.array(pageSummarySchema) });
export type ListPagesResponse = z.infer<typeof listPagesResponseSchema>;

export const createPageRequestSchema = z.object({ title: pageTitleSchema });
export type CreatePageRequest = z.infer<typeof createPageRequestSchema>;

const ref = z.object({ id: z.string(), name: z.string() });
const person = z.object({ userId: z.string(), username: z.string() });

/**
 * What the viewer may know about a hidden resource (E6.4, E5.13): its home campaign for
 * anyone who reads it; its owner for DMs of that campaign; whether it's the viewer's own.
 */
export const hiddenInfoSchema = z.object({
	homeCampaign: ref,
	owner: person.optional(),
	mine: z.boolean(),
});
export type HiddenInfo = z.infer<typeof hiddenInfoSchema>;

/** What the viewer may do to a page or section. */
export const resourceRightsSchema = z.object({
	/** Hide, reveal and share (owner/author or a DM of the home campaign). */
	manage: z.boolean(),
	/** Move the home campaign: the author, while hidden. */
	moveHome: z.boolean(),
});

export const sectionViewSchema = z.object({
	id: z.string(),
	kind: z.enum(["header", "section"]),
	title: z.string(),
	markdown: z.string(),
	hidden: hiddenInfoSchema.nullable(),
	rights: resourceRightsSchema,
	/** The share list, for those who manage the section. */
	shares: z.array(person).optional(),
});
export type SectionView = z.infer<typeof sectionViewSchema>;

/** A page as one viewer may read it: only what they can read is in it (E6.6). */
export const pageViewSchema = z.object({
	id: z.string(),
	title: z.string(),
	/** Every campaign the page belongs to (E5.12). */
	campaigns: z.array(ref),
	hidden: hiddenInfoSchema.nullable(),
	rights: resourceRightsSchema.extend({
		/** Add the page to another campaign: the owner or a DM of its campaigns. */
		addToCampaign: z.boolean(),
	}),
	shares: z.array(person).optional(),
	sections: z.array(sectionViewSchema),
});
export type PageView = z.infer<typeof pageViewSchema>;

export const setVisibilityRequestSchema = z.object({ visibility: visibilitySchema });
export const shareRequestSchema = z.object({ userId: z.string().min(1) });
export const moveHomeRequestSchema = z.object({ campaignId: z.string().min(1) });
export const addToCampaignRequestSchema = z.object({ campaignId: z.string().min(1) });

/** People a resource can be shared with: members of the page's campaigns (E6.3). */
export const shareCandidatesResponseSchema = z.object({ people: z.array(person) });
export type ShareCandidatesResponse = z.infer<typeof shareCandidatesResponseSchema>;

/** Every campaign on the instance, by name, for adding a page to one (E5.12). */
export const campaignChoicesResponseSchema = z.object({ campaigns: z.array(ref) });
export type CampaignChoicesResponse = z.infer<typeof campaignChoicesResponseSchema>;

/** The admin's list: titles and campaigns only, never content (E1.8). */
export const adminPageSchema = z.object({
	id: z.string(),
	title: z.string(),
	campaigns: z.array(ref),
});
export type AdminPage = z.infer<typeof adminPageSchema>;
export const adminPagesResponseSchema = z.object({ pages: z.array(adminPageSchema) });
export type AdminPagesResponse = z.infer<typeof adminPagesResponseSchema>;
