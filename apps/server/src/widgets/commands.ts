import {
	COMBAT_ADD,
	COMBAT_EDIT,
	COMBAT_HIGHLIGHT,
	COMBAT_MOVE,
	COMBAT_REMOVE,
	COMBAT_SORT,
	COMBAT_STEP,
	combatAddSchema,
	combatEditSchema,
	combatEntryTargetSchema,
	combatHighlightSchema,
	combatMoveSchema,
	combatStepSchema,
	combatTargetSchema,
} from "@arathos/widget-combat-tracker";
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
	const done = () => ({});
	hub.registerCommand({
		type: COMBAT_ADD,
		payload: combatAddSchema,
		handle: ({ viewer }, { campaignId, widgetId, name, value }) => ({
			entryId: widgets.combatAdd(campaignId, viewer.userId, widgetId, { name, value }),
		}),
	});
	hub.registerCommand({
		type: COMBAT_REMOVE,
		payload: combatEntryTargetSchema,
		handle: ({ viewer }, { campaignId, widgetId, entryId }) => {
			widgets.combatRemove(campaignId, viewer.userId, widgetId, entryId);
			return done();
		},
	});
	hub.registerCommand({
		type: COMBAT_EDIT,
		payload: combatEditSchema,
		handle: ({ viewer }, { campaignId, widgetId, entryId, field, text }) => {
			widgets.combatEdit(campaignId, viewer.userId, widgetId, entryId, field, text);
			return done();
		},
	});
	hub.registerCommand({
		type: COMBAT_MOVE,
		payload: combatMoveSchema,
		handle: ({ viewer }, { campaignId, widgetId, entryId, direction }) => {
			widgets.combatMove(campaignId, viewer.userId, widgetId, entryId, direction);
			return done();
		},
	});
	hub.registerCommand({
		type: COMBAT_SORT,
		payload: combatTargetSchema,
		handle: ({ viewer }, { campaignId, widgetId }) => {
			widgets.combatSort(campaignId, viewer.userId, widgetId);
			return done();
		},
	});
	hub.registerCommand({
		type: COMBAT_HIGHLIGHT,
		payload: combatHighlightSchema,
		handle: ({ viewer }, { campaignId, widgetId, entryId }) => {
			widgets.combatHighlight(campaignId, viewer.userId, widgetId, entryId);
			return done();
		},
	});
	hub.registerCommand({
		type: COMBAT_STEP,
		payload: combatStepSchema,
		handle: ({ viewer }, { campaignId, widgetId, direction }) => {
			widgets.combatStep(campaignId, viewer.userId, widgetId, direction);
			return done();
		},
	});
}
