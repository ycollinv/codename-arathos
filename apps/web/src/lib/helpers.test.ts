import type { TFunction } from "i18next";
import { describe, expect, test } from "vitest";
import { createI18n } from "../i18n/i18n.ts";
import { safeRedirect } from "./auth.ts";
import { formatDateTime } from "./format.ts";
import { formValues, validateNewPassword, validateUsername } from "./validation.ts";

const t = createI18n().t as TFunction;

describe("safeRedirect", () => {
	test.each([
		[undefined, "/"],
		["/account", "/account"],
		["/wiki/1?x=2", "/wiki/1?x=2"],
		["//evil.example", "/"],
		["https://evil.example", "/"],
		["account", "/"],
	])("%p → %p", (target, expected) => {
		expect(safeRedirect(target)).toBe(expected);
	});
});

describe("validation", () => {
	test.each([
		["", "This field is required."],
		["ab", "Use at least 3 characters."],
		["x".repeat(33), "Use at most 32 characters."],
		["no spaces", "Use only letters, digits, dots, underscores and hyphens."],
		[" Mira.D_2-x ", undefined],
	])("username %p", (value, message) => {
		expect(validateUsername(t, value)).toBe(message);
	});

	test.each([
		["", "This field is required."],
		["short", "Use at least 10 characters."],
		["x".repeat(257), "Use at most 256 characters."],
		["long-enough", undefined],
	])("new password %p", (value, message) => {
		expect(validateNewPassword(t, value)).toBe(message);
	});

	test("formValues reads named fields, missing ones as empty", () => {
		const form = document.createElement("form");
		form.innerHTML = '<input name="a" value="1">';
		expect(formValues(form, "a", "b")).toEqual({ a: "1", b: "" });
	});
});

describe("formatDateTime", () => {
	test("uses Intl in the given locale", () => {
		expect(formatDateTime(Date.UTC(2026, 11, 2, 12, 0), "en")).toContain("2026");
	});
});
