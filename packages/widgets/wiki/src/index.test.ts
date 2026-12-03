import { expect, test } from "bun:test";
import { wikiWidget } from "./index.ts";

test("starts from a valid state", () => {
	expect(wikiWidget.type).toBe("wiki");
	expect(wikiWidget.hasPlayerControls).toBe(true);
	expect(wikiWidget.stateSchema.parse(wikiWidget.initialState())).toEqual({});
});
