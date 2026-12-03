import { describe, expect, test } from "bun:test";
import { combatTrackerWidget, numericValue, sortByValue, step } from "./index.ts";

test("starts as an empty table with no highlight", () => {
	expect(combatTrackerWidget.type).toBe("combat-tracker");
	expect(combatTrackerWidget.hasPlayerControls).toBe(true);
	expect(combatTrackerWidget.stateSchema.parse(combatTrackerWidget.initialState())).toEqual({
		entries: [],
		current: null,
	});
});

describe("quick sort (E9.5)", () => {
	const row = (id: string, value: string) => ({ id, value });
	test("highest first; non-numbers at the bottom in their order; ties keep their order", () => {
		const rows = [
			row("a", "12"),
			row("b", "dead"),
			row("c", "18"),
			row("d", ""),
			row("e", "12"),
			row("f", "-3"),
			row("g", "4,5"),
		];
		expect(sortByValue(rows).map((r) => r.id)).toEqual(["c", "a", "e", "g", "f", "b", "d"]);
	});
	test("only plainly written numbers count", () => {
		expect(numericValue(" 7 ")).toBe(7);
		expect(numericValue("+2")).toBe(2);
		expect(numericValue("7 (dex)")).toBeUndefined();
		expect(numericValue("1e3")).toBeUndefined();
	});
});

describe("next and previous (E9.5)", () => {
	const rows = [{ id: "a" }, { id: "b" }, { id: "c" }];
	test("wrap from last to first and back", () => {
		expect(step(rows, "c", "next")).toBe("a");
		expect(step(rows, "a", "previous")).toBe("c");
		expect(step(rows, "a", "next")).toBe("b");
	});
	test("start at an end, and stop on an empty table", () => {
		expect(step(rows, null, "next")).toBe("a");
		expect(step(rows, "gone", "previous")).toBe("c");
		expect(step([], null, "next")).toBeNull();
	});
});
