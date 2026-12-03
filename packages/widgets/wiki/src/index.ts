import type { WidgetDefinition } from "@arathos/shared";
import { z } from "zod";

// Its state, commands and views arrive in phase 5; until then an instance holds nothing.
const stateSchema = z.object({});

/** Wiki: shows a wiki section on the display view (E9.2, E9.3). */
export const wikiWidget: WidgetDefinition<z.infer<typeof stateSchema>> = {
	type: "wiki",
	hasPlayerControls: true,
	stateSchema,
	initialState: () => ({}),
};
