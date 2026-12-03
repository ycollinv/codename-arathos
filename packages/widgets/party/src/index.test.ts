import { expect, test } from "bun:test";
import { PARTY_MAX_ENTRIES, partyEditSchema, partyStateSchema, partyWidget } from "./index.ts";

test("starts empty, with player controls", () => {
	expect(partyWidget.type).toBe("party");
	expect(partyWidget.hasPlayerControls).toBe(true);
	expect(partyWidget.stateSchema.parse(partyWidget.initialState())).toEqual({ entries: [] });
});

test("texts and entries are bounded", () => {
	const edit = { campaignId: "c", widgetId: "w", entryId: "e", field: "top" };
	expect(partyEditSchema.safeParse({ ...edit, text: "HP 12" }).success).toBe(true);
	expect(partyEditSchema.safeParse({ ...edit, text: "x".repeat(201) }).success).toBe(false);
	expect(partyEditSchema.safeParse({ ...edit, field: "right", text: "" }).success).toBe(false);
	const entry = { id: "e", pageId: "p", top: "", left: "", bottomRight: "" };
	const many = Array.from({ length: PARTY_MAX_ENTRIES + 1 }, () => entry);
	expect(partyStateSchema.safeParse({ entries: many }).success).toBe(false);
});
