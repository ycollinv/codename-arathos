import { describe, expect, test } from "bun:test";
import {
	DASHBOARD_COLUMNS,
	dashboardLayoutSchema,
	MAX_WIDGETS_PER_CAMPAIGN,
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
