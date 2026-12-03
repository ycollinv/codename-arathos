import { expect, test } from "bun:test";
import { partyWidget } from "./index.ts";

test("starts from a valid state", () => {
	expect(partyWidget.type).toBe("party");
	expect(partyWidget.hasPlayerControls).toBe(true);
	expect(partyWidget.stateSchema.parse(partyWidget.initialState())).toEqual({});
});
