import { z } from "zod";
import { visibilitySchema } from "./campaigns.ts";

export const PAGE_TITLE_MAX = 120;

/** 1–120 characters; unique per campaign, ignoring case (ADR 0020). */
export const pageTitleSchema = z.string().trim().min(1).max(PAGE_TITLE_MAX);

export const SECTION_TITLE_MAX = 120;
/** A section's Markdown is at most this many characters (ADR 0021). */
export const SECTION_MARKDOWN_MAX = 100_000;

export const sectionTitleSchema = z.string().trim().max(SECTION_TITLE_MAX);
export const sectionMarkdownSchema = z.string().max(SECTION_MARKDOWN_MAX);

/** A new section (E5.4): it can start hidden, so a secret is never visible to others. */
export const createSectionRequestSchema = z.object({
	title: sectionTitleSchema,
	markdown: sectionMarkdownSchema,
	visibility: visibilitySchema,
});
export type CreateSectionRequest = z.infer<typeof createSectionRequestSchema>;

/** Saving a section; `version` is the one the editor started from. */
export const updateSectionRequestSchema = z.object({
	title: sectionTitleSchema,
	markdown: sectionMarkdownSchema,
	version: z.number().int().positive(),
});
export type UpdateSectionRequest = z.infer<typeof updateSectionRequestSchema>;

export const moveSectionRequestSchema = z.object({ direction: z.enum(["up", "down"]) });

export const TAG_MAX = 40;
export const TAGS_PER_PAGE = 20;
export const METADATA_KEY_MAX = 60;
export const METADATA_VALUE_MAX = 500;
export const METADATA_ENTRIES_MAX = 50;
/** Uploaded images: at most 10 MB, PNG, JPEG, WebP or GIF (ADR 0025). */
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

export const tagSchema = z.string().trim().min(1).max(TAG_MAX);
export const metadataEntrySchema = z.object({
	key: z.string().trim().min(1).max(METADATA_KEY_MAX),
	value: z.string().max(METADATA_VALUE_MAX),
});
export type MetadataEntry = z.infer<typeof metadataEntrySchema>;

/** A page in a campaign's list, as the viewer may see it (story E5.1, E5.2). */
export const pageSummarySchema = z.object({
	id: z.string(),
	title: z.string(),
	hidden: z.boolean(),
	tags: z.array(z.string()).default([]),
	/** When the page or any of its sections last changed (timestamps aren't masked). */
	updatedAt: z.number().default(0),
});
export type PageSummary = z.infer<typeof pageSummarySchema>;

export const listPagesResponseSchema = z.object({ pages: z.array(pageSummarySchema) });
export type ListPagesResponse = z.infer<typeof listPagesResponseSchema>;

export const createPageRequestSchema = z.object({ title: pageTitleSchema });

/** Page details (E5.3): any subset; owner or a DM of the home campaign. */
export const updatePageDetailsRequestSchema = z
	.object({
		title: pageTitleSchema,
		tags: z.array(tagSchema).max(TAGS_PER_PAGE),
		metadata: z.array(metadataEntrySchema).max(METADATA_ENTRIES_MAX),
		/** An image already uploaded to the page, or null for the placeholder. */
		thumbnail: z.string().min(1).nullable(),
	})
	.partial()
	.refine((body) => Object.keys(body).length > 0, { message: "nothing to change" });
export type UpdatePageDetailsRequest = z.infer<typeof updatePageDetailsRequestSchema>;

export const uploadImageResponseSchema = z.object({ name: z.string() });

/** One search hit: a page, or a section of it, that the viewer can read (E5.10). */
export const searchResultSchema = z.object({
	pageId: z.string(),
	pageTitle: z.string(),
	campaignId: z.string(),
	sectionId: z.string().nullable(),
	sectionTitle: z.string().nullable(),
	snippet: z.string(),
});
export type SearchResult = z.infer<typeof searchResultSchema>;
export const searchResponseSchema = z.object({ results: z.array(searchResultSchema) });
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

/**
 * Where this section's `[[links]]` lead, by page title key: only pages the viewer can read.
 * A link missing here renders as "not created yet", whether or not such a page exists.
 */
export const linkTargetsSchema = z.record(
	z.string(),
	z.object({ pageId: z.string(), campaignId: z.string() }),
);
export type LinkTargets = z.infer<typeof linkTargetsSchema>;

export const sectionViewSchema = z.object({
	id: z.string(),
	kind: z.enum(["header", "section"]),
	title: z.string(),
	markdown: z.string(),
	version: z.number().int(),
	hidden: hiddenInfoSchema.nullable(),
	rights: resourceRightsSchema.extend({
		/** The author, or a DM of the section's home campaign (E5.5). */
		edit: z.boolean(),
		/** The author, or a DM of the page's home campaign (E5.4). */
		reorder: z.boolean(),
		/** Release someone else's lock: DMs of the section's home campaign (E5.6). */
		forceUnlock: z.boolean(),
		/** Delete it: the author or a DM of its home campaign (E5.11). */
		delete: z.boolean().default(false),
	}),
	links: linkTargetsSchema,
	/** Who is editing it, for anyone who can read it (E5.6). */
	lockedBy: z.object({ userId: z.string(), username: z.string() }).nullable(),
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
		/** Rename and set thumbnail, tags and metadata; delete (E5.3, E5.11). */
		editDetails: z.boolean().default(false),
	}),
	tags: z.array(z.string()).default([]),
	metadata: z.array(metadataEntrySchema).default([]),
	/** The thumbnail image's name, or null for the placeholder. */
	thumbnail: z.string().nullable().default(null),
	updatedAt: z.number().default(0),
	shares: z.array(person).optional(),
	sections: z.array(sectionViewSchema),
	/** Pages linking here, from sections the viewer can read (E5.8). */
	backlinks: z.array(z.object({ pageId: z.string(), title: z.string(), campaignId: z.string() })),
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

// --- Locks and drafts over the live connection (E5.6, E5.7, ADR 0024) ------------------

export const WIKI_LOCK = "wiki.lock";
export const WIKI_UNLOCK = "wiki.unlock";
export const WIKI_DRAFT = "wiki.draft";
export const WIKI_FORCE_UNLOCK = "wiki.force_unlock";

const sectionRef = { campaignId: z.string().min(1), sectionId: z.string().min(1) };

export const lockCommandSchema = z.object(sectionRef);
/** Stop editing: the draft is kept unless `discard`. */
export const unlockCommandSchema = z.object({ ...sectionRef, discard: z.boolean() });
export const draftCommandSchema = z.object({
	...sectionRef,
	title: sectionTitleSchema,
	markdown: sectionMarkdownSchema,
});

export const draftSchema = z.object({
	title: z.string(),
	markdown: z.string(),
	baseVersion: z.number().int(),
});
export type Draft = z.infer<typeof draftSchema>;

/** Taking a lock answers with the editor's own draft, if any, to resume. */
export const lockResultSchema = z.object({ draft: draftSchema.nullable() });
export type LockResult = z.infer<typeof lockResultSchema>;
