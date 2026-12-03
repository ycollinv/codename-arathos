import type { WidgetDefinition } from "@arathos/shared";
import { z } from "zod";

// The code belongs to the live session, so the widget itself keeps nothing.
const stateSchema = z.object({});

/** Room code (E9.1): shows the session's room code and join link on the display view. */
export const roomCodeWidget: WidgetDefinition<z.infer<typeof stateSchema>> = {
	type: "room-code",
	hasPlayerControls: false,
	stateSchema,
	initialState: () => ({}),
};

/** What the display view shows: the live session's code, if one is running. */
export const roomCodeDisplayViewSchema = z.object({ code: z.string().nullable() });
export type RoomCodeDisplayView = z.infer<typeof roomCodeDisplayViewSchema>;
