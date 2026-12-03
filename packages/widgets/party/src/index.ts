import type { WidgetDefinition } from "@arathos/shared";
import { z } from "zod";

// Its state, commands and views arrive in phase 5; until then an instance holds nothing.
const stateSchema = z.object({});

/** Party: the characters at the table (E9.4). */
export const partyWidget: WidgetDefinition<z.infer<typeof stateSchema>> = {
	type: "party",
	hasPlayerControls: true,
	stateSchema,
	initialState: () => ({}),
};
