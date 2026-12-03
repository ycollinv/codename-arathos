import { expect, test } from "bun:test";
import { roomCodeDisplayViewSchema, roomCodeWidget } from "./index.ts";

test("starts from a valid state", () => {
	expect(roomCodeWidget.type).toBe("room-code");
	expect(roomCodeWidget.hasPlayerControls).toBe(false);
	expect(roomCodeWidget.stateSchema.parse(roomCodeWidget.initialState())).toEqual({});
});

test("its display view carries the code or nothing", () => {
	expect(roomCodeDisplayViewSchema.parse({ code: null })).toEqual({ code: null });
});
