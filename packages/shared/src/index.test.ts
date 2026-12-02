import { describe, expect, test } from "bun:test";
import { APP_NAME, appLabel } from "./index.ts";

describe("appLabel", () => {
	test("adds the version after the app name", () => {
		expect(appLabel("0.1.0")).toBe(`${APP_NAME} 0.1.0`);
	});

	test("falls back to the app name when the version is blank", () => {
		expect(appLabel("  ")).toBe(APP_NAME);
	});
});
