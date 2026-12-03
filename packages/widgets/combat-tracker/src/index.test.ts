import { expect, test } from "bun:test";
import { combatTrackerWidget } from "./index.ts";

test("starts from a valid state", () => {
	expect(combatTrackerWidget.type).toBe("combat-tracker");
	expect(combatTrackerWidget.hasPlayerControls).toBe(true);
	expect(combatTrackerWidget.stateSchema.parse(combatTrackerWidget.initialState())).toEqual({});
});
