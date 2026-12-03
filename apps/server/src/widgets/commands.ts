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
}
