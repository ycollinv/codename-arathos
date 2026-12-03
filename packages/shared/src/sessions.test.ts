import { describe, expect, test } from "bun:test";
import { ROOM_CODE_ALPHABET, roomCodeSchema } from "./sessions.ts";

describe("room codes (E7.1)", () => {
	test("have no look-alike characters", () => {
		for (const ch of "IL01O") expect(ROOM_CODE_ALPHABET).not.toContain(ch);
	});

	test("are read ignoring case, spaces and dashes", () => {
		expect(roomCodeSchema.parse(" abc-def ")).toBe("ABCDEF");
		expect(roomCodeSchema.safeParse("ABCDE").success).toBe(false);
		expect(roomCodeSchema.safeParse("ABCDE0").success).toBe(false);
	});
});
