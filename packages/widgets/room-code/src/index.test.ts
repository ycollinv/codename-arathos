import { expect, test } from "bun:test";
import { roomCodeWidget } from "./index.ts";

test("starts from a valid state", () => {
	expect(roomCodeWidget.type).toBe("room-code");
	expect(roomCodeWidget.hasPlayerControls).toBe(false);
	expect(roomCodeWidget.stateSchema.parse(roomCodeWidget.initialState())).toEqual({});
});
