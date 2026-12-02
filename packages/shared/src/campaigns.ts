import { z } from "zod";

export const CAMPAIGN_NAME_MAX = 80;

/** 1–80 characters of free text; names needn't be unique (ADR 0018). */
export const campaignNameSchema = z.string().trim().min(1).max(CAMPAIGN_NAME_MAX);

export const ROLES = ["dm", "player"] as const;
export const roleSchema = z.enum(ROLES);
export type Role = z.infer<typeof roleSchema>;

export const VISIBILITIES = ["revealed", "hidden"] as const;
export const visibilitySchema = z.enum(VISIBILITIES);
export type Visibility = z.infer<typeof visibilitySchema>;

/** A campaign as its member sees it on the home page (story E2.6). */
export const campaignSummarySchema = z.object({
	id: z.string(),
	name: z.string(),
	role: roleSchema,
	/** Whether a live session is running; sessions arrive in milestone 4.1. */
	live: z.boolean(),
});
export type CampaignSummary = z.infer<typeof campaignSummarySchema>;

export const listCampaignsResponseSchema = z.object({ campaigns: z.array(campaignSummarySchema) });
export type ListCampaignsResponse = z.infer<typeof listCampaignsResponseSchema>;

export const createCampaignRequestSchema = z.object({ name: campaignNameSchema });
export type CreateCampaignRequest = z.infer<typeof createCampaignRequestSchema>;

/** What DMs can change (story E3.2). */
export const campaignSettingsSchema = z.object({
	name: z.string(),
	/** Where pages created by DMs start (default revealed). */
	newPageVisibility: visibilitySchema,
});
export type CampaignSettings = z.infer<typeof campaignSettingsSchema>;

export const updateCampaignSettingsRequestSchema = z
	.object({ name: campaignNameSchema, newPageVisibility: visibilitySchema })
	.partial()
	.refine((body) => Object.keys(body).length > 0, { message: "nothing to change" });
export type UpdateCampaignSettingsRequest = z.infer<typeof updateCampaignSettingsRequestSchema>;

/** A campaign member as every member sees them (story E3.5). */
export const memberSchema = z.object({
	userId: z.string(),
	username: z.string(),
	role: roleSchema,
});
export type Member = z.infer<typeof memberSchema>;

export const listMembersResponseSchema = z.object({ members: z.array(memberSchema) });
export type ListMembersResponse = z.infer<typeof listMembersResponseSchema>;

/** Up to this many accounts answer a member search (ADR 0018). */
export const MEMBER_SEARCH_LIMIT = 10;

export const accountSearchResponseSchema = z.object({
	accounts: z.array(z.object({ userId: z.string(), username: z.string() })),
});
export type AccountSearchResponse = z.infer<typeof accountSearchResponseSchema>;

export const addMemberRequestSchema = z.object({ userId: z.string().min(1) });
export const changeRoleRequestSchema = z.object({ role: roleSchema });
