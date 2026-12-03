import type { WidgetDefinition } from "@arathos/shared";
import { z } from "zod";

/**
 * Party (E9.4, ADR 0030): entries of wiki pages with three free-text fields around each
 * page's thumbnail. The fields belong to the widget, never to the page.
 */
export const PARTY_MAX_ENTRIES = 30;
export const PARTY_TEXT_MAX = 200;
export const PARTY_FIELDS = ["top", "left", "bottomRight"] as const;
export type PartyField = (typeof PARTY_FIELDS)[number];

const text = z.string().max(PARTY_TEXT_MAX);
export const partyEntrySchema = z.object({
	id: z.string(),
	pageId: z.string(),
	top: text,
	left: text,
	bottomRight: text,
});
export const partyStateSchema = z.object({
	entries: z.array(partyEntrySchema).max(PARTY_MAX_ENTRIES),
});
export type PartyState = z.infer<typeof partyStateSchema>;

export const partyWidget: WidgetDefinition<PartyState> = {
	type: "party",
	hasPlayerControls: true,
	stateSchema: partyStateSchema,
	initialState: () => ({ entries: [] }),
};

/** Commands, registered in the protocol registry by the server (E13.5). */
export const PARTY_ADD = "widget.party.add";
export const PARTY_REMOVE = "widget.party.remove";
export const PARTY_EDIT = "widget.party.edit";
const target = { campaignId: z.string().min(1), widgetId: z.string().min(1) };
export const partyAddSchema = z.object({ ...target, pageId: z.string().min(1) });
export const partyRemoveSchema = z.object({ ...target, entryId: z.string().min(1) });
export const partyEditSchema = z.object({
	...target,
	entryId: z.string().min(1),
	field: z.enum(PARTY_FIELDS),
	text,
});

/**
 * What everyone at the table sees, on dashboards and the display view alike: adding an
 * entry shares its thumbnail and texts with the table. Page ids stay on the server.
 */
export const partyViewSchema = z.object({
	entries: z.array(
		z.object({
			id: z.string(),
			top: z.string(),
			left: z.string(),
			bottomRight: z.string(),
			/** Whether the page has a thumbnail; otherwise the placeholder shows. */
			thumbnail: z.boolean(),
		}),
	),
});
export type PartyView = z.infer<typeof partyViewSchema>;
