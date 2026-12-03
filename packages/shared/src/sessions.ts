import { z } from "zod";

/** Room codes: 6 characters without look-alikes (no I, L, O, 0 or 1) (E7.1). */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 6;

/** What anyone types: case and spaces don't matter. */
export const roomCodeSchema = z
	.string()
	.transform((code) => code.replace(/[\s-]/g, "").toUpperCase())
	.pipe(
		z
			.string()
			.length(ROOM_CODE_LENGTH)
			.regex(new RegExp(`^[${ROOM_CODE_ALPHABET}]+$`)),
	);

export const joinRequestSchema = z.object({ code: z.string() });
export const joinResponseSchema = z.object({ campaignId: z.string() });

const presence = z.enum(["connected", "away"]);

/** A campaign's session as its DMs see it (E7.4). */
export const dmSessionSchema = z.object({
	role: z.literal("dm"),
	live: z.boolean(),
	code: z.string().nullable(),
	members: z.array(z.object({ userId: z.string(), username: z.string(), presence })),
	displays: z.array(z.object({ id: z.string(), number: z.number().int(), presence })),
});

/** A campaign's session as a player sees it: live or not, and whether they joined (E8.1). */
export const playerSessionSchema = z.object({
	role: z.literal("player"),
	live: z.boolean(),
	joined: z.boolean(),
});

export const sessionViewSchema = z.discriminatedUnion("role", [
	dmSessionSchema,
	playerSessionSchema,
]);
export type SessionView = z.infer<typeof sessionViewSchema>;
export type DmSession = z.infer<typeof dmSessionSchema>;

export const startSessionResponseSchema = z.object({ code: z.string() });

/** The session changed (started, joined, presence…); clients fetch it again. */
export const SESSION_CHANGED = "session.changed";

/** Why a display's connection closed (E7.2, E7.5–E7.7). */
export const CLOSE_SESSION_ENDED = 4010;
export const CLOSE_DISPLAY_REMOVED = 4011;
export const CLOSE_CODE_CHANGED = 4012;
