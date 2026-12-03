import { describe, expect, test } from "bun:test";
import {
	DASHBOARD_COLUMNS,
	dashboardLayoutSchema,
	displayLayoutSchema,
	MAX_WIDGETS_PER_CAMPAIGN,
	placeInFreeSpace,
	updateWidgetRequestSchema,
	WIDGET_TYPES,
} from "./widgets.ts";

describe("widget contract (E8)", () => {
	test("lists the MVP widgets", () => {
		expect(WIDGET_TYPES).toEqual(["room-code", "wiki", "party", "combat-tracker"]);
	});

	test("layouts stay inside the grid", () => {
		const item = { i: "w1", x: 0, y: 0, w: DASHBOARD_COLUMNS, h: 3 };
		expect(dashboardLayoutSchema.safeParse([item]).success).toBe(true);
		expect(dashboardLayoutSchema.safeParse([{ ...item, x: 1 }]).success).toBe(false);
		expect(dashboardLayoutSchema.safeParse([{ ...item, w: 0 }]).success).toBe(false);
		expect(dashboardLayoutSchema.safeParse([{ ...item, y: -1 }]).success).toBe(false);
		const many = Array.from({ length: MAX_WIDGETS_PER_CAMPAIGN + 1 }, (_, n) => ({
			...item,
			i: `w${n}`,
		}));
		expect(dashboardLayoutSchema.safeParse(many).success).toBe(false);
	});

	test("an update changes something", () => {
		expect(updateWidgetRequestSchema.safeParse({}).success).toBe(false);
		expect(updateWidgetRequestSchema.safeParse({ enabled: false }).success).toBe(true);
	});
});

describe("display view layout (E8.6)", () => {
	test("new widgets go to the first free spot, then cascade", () => {
		expect(placeInFreeSpace([], "a")).toEqual({ i: "a", x: 0, y: 0, w: 0.3, h: 0.3 });
		const first = placeInFreeSpace([], "a");
		expect(placeInFreeSpace([first], "b")).toEqual({ i: "b", x: 0.3, y: 0, w: 0.3, h: 0.3 });
		const full = [{ i: "big", x: 0, y: 0, w: 1, h: 1 }];
		expect(placeInFreeSpace(full, "c")).toEqual({ i: "c", x: 0.05, y: 0.05, w: 0.3, h: 0.3 });
	});

	test("places are fractions inside the canvas, not too small", () => {
		const item = { i: "a", x: 0.5, y: 0.5, w: 0.5, h: 0.5 };
		expect(displayLayoutSchema.safeParse([item]).success).toBe(true);
		expect(displayLayoutSchema.safeParse([{ ...item, x: 0.6 }]).success).toBe(false);
		expect(displayLayoutSchema.safeParse([{ ...item, w: 0.01 }]).success).toBe(false);
		expect(displayLayoutSchema.safeParse([{ ...item, y: -0.1 }]).success).toBe(false);
	});
});
