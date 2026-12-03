import type { WidgetDefinition, WidgetType } from "@arathos/shared";
import { combatTrackerWidget } from "@arathos/widget-combat-tracker";
import { partyWidget } from "@arathos/widget-party";
import { roomCodeWidget } from "@arathos/widget-room-code";
import { wikiWidget } from "@arathos/widget-wiki";

/** Every widget the web app knows (ADR 0027). */
export const WIDGETS: Record<WidgetType, WidgetDefinition> = {
	"room-code": roomCodeWidget,
	wiki: wikiWidget,
	party: partyWidget,
	"combat-tracker": combatTrackerWidget,
};
