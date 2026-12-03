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
import type { CommandDefinition, RealtimeHub } from "../realtime/hub.ts";
import type { WidgetService } from "./service.ts";

/** Widget commands travel over the live connection, like the wiki's (spec, E13.5). */
export function registerWidgetCommands(hub: RealtimeHub, widgets: WidgetService): void {
	// A command resent after a drop goes through only if its widget hasn't changed since the
	// sender saw it; otherwise they are told (E10.3).
	const register = <
		P extends { campaignId: string; widgetId: string; version?: number | undefined },
		R,
	>(
		definition: CommandDefinition<P, R>,
	) =>
		hub.registerCommand<P, R>({
			...definition,
			handle: (context, payload) => {
				if (context.resent && payload.version !== undefined) {
					widgets.assertVersion(payload.campaignId, payload.widgetId, payload.version);
				}
				return definition.handle(context, payload);
			},
		});
	register({
		type: WIKI_WIDGET_SEND,
		payload: wikiSendSchema,
		handle: ({ viewer }, { campaignId, widgetId, sectionId }) => {
			widgets.wikiSend(campaignId, viewer.userId, widgetId, sectionId);
			return {};
		},
	});
	register({
		type: WIKI_WIDGET_CLEAR,
		payload: wikiClearSchema,
		handle: ({ viewer }, { campaignId, widgetId }) => {
			widgets.wikiClear(campaignId, viewer.userId, widgetId);
			return {};
		},
	});
	register({
		type: WIKI_WIDGET_PIN,
		payload: wikiPinSchema,
		handle: ({ viewer }, { campaignId, widgetId, pinned }) => {
			widgets.wikiPin(campaignId, viewer.userId, widgetId, pinned);
			return {};
		},
	});
	register({
		type: PARTY_ADD,
		payload: partyAddSchema,
		handle: ({ viewer }, { campaignId, widgetId, pageId }) => ({
			entryId: widgets.partyAdd(campaignId, viewer.userId, widgetId, pageId),
		}),
	});
	register({
		type: PARTY_REMOVE,
		payload: partyRemoveSchema,
		handle: ({ viewer }, { campaignId, widgetId, entryId }) => {
			widgets.partyRemove(campaignId, viewer.userId, widgetId, entryId);
			return {};
		},
	});
	register({
		type: PARTY_EDIT,
		payload: partyEditSchema,
		handle: ({ viewer }, { campaignId, widgetId, entryId, field, text }) => {
			widgets.partyEdit(campaignId, viewer.userId, widgetId, entryId, field, text);
			return {};
		},
	});
	const done = () => ({});
	register({
		type: COMBAT_ADD,
		payload: combatAddSchema,
		handle: ({ viewer }, { campaignId, widgetId, name, value }) => ({
			entryId: widgets.combatAdd(campaignId, viewer.userId, widgetId, { name, value }),
		}),
	});
	register({
		type: COMBAT_REMOVE,
		payload: combatEntryTargetSchema,
		handle: ({ viewer }, { campaignId, widgetId, entryId }) => {
			widgets.combatRemove(campaignId, viewer.userId, widgetId, entryId);
			return done();
		},
	});
	register({
		type: COMBAT_EDIT,
		payload: combatEditSchema,
		handle: ({ viewer }, { campaignId, widgetId, entryId, field, text }) => {
			widgets.combatEdit(campaignId, viewer.userId, widgetId, entryId, field, text);
			return done();
		},
	});
	register({
		type: COMBAT_MOVE,
		payload: combatMoveSchema,
		handle: ({ viewer }, { campaignId, widgetId, entryId, direction }) => {
			widgets.combatMove(campaignId, viewer.userId, widgetId, entryId, direction);
			return done();
		},
	});
	register({
		type: COMBAT_SORT,
		payload: combatTargetSchema,
		handle: ({ viewer }, { campaignId, widgetId }) => {
			widgets.combatSort(campaignId, viewer.userId, widgetId);
			return done();
		},
	});
	register({
		type: COMBAT_HIGHLIGHT,
		payload: combatHighlightSchema,
		handle: ({ viewer }, { campaignId, widgetId, entryId }) => {
			widgets.combatHighlight(campaignId, viewer.userId, widgetId, entryId);
			return done();
		},
	});
	register({
		type: COMBAT_STEP,
		payload: combatStepSchema,
		handle: ({ viewer }, { campaignId, widgetId, direction }) => {
			widgets.combatStep(campaignId, viewer.userId, widgetId, direction);
			return done();
		},
	});
}
