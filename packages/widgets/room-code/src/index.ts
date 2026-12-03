import type { WidgetDefinition } from "@arathos/shared";
import { z } from "zod";

// Its state, commands and views arrive in phase 5; until then an instance holds nothing.
const stateSchema = z.object({});

/** Room code: shows the session's room code on the display view (E9.1). */
export const roomCodeWidget: WidgetDefinition<z.infer<typeof stateSchema>> = {
	type: "room-code",
	hasPlayerControls: false,
	stateSchema,
	initialState: () => ({}),
};
