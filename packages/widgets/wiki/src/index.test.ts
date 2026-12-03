import { expect, test } from "bun:test";
import { wikiControlViewSchema, wikiSendSchema, wikiWidget } from "./index.ts";

test("starts empty and unpinned", () => {
	expect(wikiWidget.type).toBe("wiki");
	expect(wikiWidget.hasPlayerControls).toBe(true);
	expect(wikiWidget.stateSchema.parse(wikiWidget.initialState())).toEqual({
		current: null,
		pinned: false,
	});
	expect(wikiWidget.stateSchema.safeParse({}).success).toBe(false);
});

test("commands and views are checked", () => {
	expect(wikiSendSchema.safeParse({ campaignId: "c", widgetId: "w" }).success).toBe(false);
	expect(wikiControlViewSchema.parse({ current: null, pinned: true })).toEqual({
		current: null,
		pinned: true,
	});
});
