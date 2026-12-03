import type { WidgetDefinition } from "@arathos/shared";
import { z } from "zod";

/**
 * Wiki widget (E9.2, E9.3, ADR 0029): shows the last section sent to it on the display
 * view. DMs can pin it, so players can't replace it, and clear it.
 */
export const wikiStateSchema = z.object({
	current: z.object({ pageId: z.string(), sectionId: z.string(), sentBy: z.string() }).nullable(),
	pinned: z.boolean(),
});
export type WikiState = z.infer<typeof wikiStateSchema>;

export const wikiWidget: WidgetDefinition<WikiState> = {
	type: "wiki",
	hasPlayerControls: true,
	stateSchema: wikiStateSchema,
	initialState: () => ({ current: null, pinned: false }),
};

/** Commands, registered in the protocol registry by the server (E13.5). */
export const WIKI_WIDGET_SEND = "widget.wiki.send";
export const WIKI_WIDGET_CLEAR = "widget.wiki.clear";
export const WIKI_WIDGET_PIN = "widget.wiki.pin";
const target = { campaignId: z.string().min(1), widgetId: z.string().min(1) };
export const wikiSendSchema = z.object({ ...target, sectionId: z.string().min(1) });
export const wikiClearSchema = z.object(target);
export const wikiPinSchema = z.object({ ...target, pinned: z.boolean() });

/** What a dashboard shows: the current section only for those who can read it. */
export const wikiControlViewSchema = z.object({
	current: z
		.object({
			pageId: z.string(),
			pageTitle: z.string(),
			sectionId: z.string(),
			sectionTitle: z.string(),
			thumbnail: z.string().nullable(),
		})
		.nullable(),
	pinned: z.boolean(),
});
export type WikiControlView = z.infer<typeof wikiControlViewSchema>;

/** What the display view shows: the section sent to it, whoever can read it. */
export const wikiDisplayViewSchema = z.object({
	section: z
		.object({
			pageId: z.string(),
			pageTitle: z.string(),
			thumbnail: z.string().nullable(),
			title: z.string(),
			markdown: z.string(),
		})
		.nullable(),
});
export type WikiDisplayView = z.infer<typeof wikiDisplayViewSchema>;
