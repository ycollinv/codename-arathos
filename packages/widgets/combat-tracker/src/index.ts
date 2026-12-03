import type { WidgetDefinition } from "@arathos/shared";
import { z } from "zod";

// Its state, commands and views arrive in phase 5; until then an instance holds nothing.
const stateSchema = z.object({});

/** Combat tracker: initiative order and the current turn (E9.5). */
export const combatTrackerWidget: WidgetDefinition<z.infer<typeof stateSchema>> = {
	type: "combat-tracker",
	hasPlayerControls: true,
	stateSchema,
	initialState: () => ({}),
};
