import {
	PARTY_ADD,
	PARTY_EDIT,
	PARTY_REMOVE,
	partyAddSchema,
	partyEditSchema,
	partyRemoveSchema,
} from "@arathos/widget-party";
import {
	WIKI_WIDGET_CLEAR,
	WIKI_WIDGET_PIN,
	WIKI_WIDGET_SEND,
	wikiClearSchema,
	wikiPinSchema,
	wikiSendSchema,
} from "@arathos/widget-wiki";
import type { RealtimeHub } from "../realtime/hub.ts";
import type { WidgetService } from "./service.ts";

/** Widget commands travel over the live connection, like the wiki's (spec, E13.5). */
export function registerWidgetCommands(hub: RealtimeHub, widgets: WidgetService): void {
	hub.registerCommand({
		type: WIKI_WIDGET_SEND,
		payload: wikiSendSchema,
		handle: ({ viewer }, { campaignId, widgetId, sectionId }) => {
			widgets.wikiSend(campaignId, viewer.userId, widgetId, sectionId);
			return {};
		},
	});
	hub.registerCommand({
		type: WIKI_WIDGET_CLEAR,
		payload: wikiClearSchema,
		handle: ({ viewer }, { campaignId, widgetId }) => {
			widgets.wikiClear(campaignId, viewer.userId, widgetId);
			return {};
		},
	});
	hub.registerCommand({
		type: WIKI_WIDGET_PIN,
		payload: wikiPinSchema,
		handle: ({ viewer }, { campaignId, widgetId, pinned }) => {
			widgets.wikiPin(campaignId, viewer.userId, widgetId, pinned);
			return {};
		},
	});
	hub.registerCommand({
		type: PARTY_ADD,
		payload: partyAddSchema,
		handle: ({ viewer }, { campaignId, widgetId, pageId }) => ({
			entryId: widgets.partyAdd(campaignId, viewer.userId, widgetId, pageId),
		}),
	});
	hub.registerCommand({
		type: PARTY_REMOVE,
		payload: partyRemoveSchema,
		handle: ({ viewer }, { campaignId, widgetId, entryId }) => {
			widgets.partyRemove(campaignId, viewer.userId, widgetId, entryId);
			return {};
		},
	});
	hub.registerCommand({
		type: PARTY_EDIT,
		payload: partyEditSchema,
		handle: ({ viewer }, { campaignId, widgetId, entryId, field, text }) => {
			widgets.partyEdit(campaignId, viewer.userId, widgetId, entryId, field, text);
			return {};
		},
	});
}
