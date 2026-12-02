import { describe, expect, test } from "bun:test";
import {
	campaignNameSchema,
	changeRoleRequestSchema,
	clientLogBatchSchema,
	correlationIdOrNew,
	correlationIdSchema,
	errorResponseSchema,
	invitePath,
	logQuerySchema,
	newCorrelationId,
	resetPasswordPath,
	signUpRequestSchema,
	updateCampaignSettingsRequestSchema,
} from "./index.ts";

describe("correlation IDs", () => {
	test("new IDs are valid", () => {
		expect(correlationIdSchema.safeParse(newCorrelationId()).success).toBe(true);
	});

	test("keeps a valid incoming ID", () => {
		expect(correlationIdOrNew("abc-123_XYZ")).toBe("abc-123_XYZ");
	});

	test.each([null, undefined, "", "short", "has spaces in it", "x".repeat(65), "<script>"])(
		"replaces %p with a new ID",
		(value) => {
			const id = correlationIdOrNew(value);
			expect(id).not.toBe(value);
			expect(correlationIdSchema.safeParse(id).success).toBe(true);
		},
	);
});

describe("error responses", () => {
	test("accept a known code", () => {
		const body = { error: { code: "common.not_found", correlationId: "abcdefgh" } };
		expect(errorResponseSchema.safeParse(body).success).toBe(true);
	});

	test("reject an unknown code or a sentence", () => {
		const body = { error: { code: "Page not found", correlationId: "abcdefgh" } };
		expect(errorResponseSchema.safeParse(body).success).toBe(false);
	});
});

describe("client log batches", () => {
	const entry = { ts: 1, level: "info", event: "nav.resolved", meta: { to: "/wiki" } };

	test("accept a well-formed batch", () => {
		expect(clientLogBatchSchema.safeParse({ entries: [entry] }).success).toBe(true);
	});

	test.each([
		["an empty batch", { entries: [] }],
		["more than 100 entries", { entries: Array.from({ length: 101 }, () => entry) }],
		["an event that is a sentence", { entries: [{ ...entry, event: "User opened Goblins" }] }],
		["a long meta string", { entries: [{ ...entry, meta: { text: "x".repeat(201) } }] }],
		["nested meta", { entries: [{ ...entry, meta: { page: { title: "Secret" } } }] }],
		[
			"more than 20 meta keys",
			{
				entries: [
					{
						...entry,
						meta: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, i])),
					},
				],
			},
		],
	])("reject %s", (_, batch) => {
		expect(clientLogBatchSchema.safeParse(batch).success).toBe(false);
	});
});

describe("accounts", () => {
	test("invite paths escape the token", () => {
		expect(invitePath("a/b c")).toBe("/invite/a%2Fb%20c");
	});

	test.each([
		["mira", "ten-chars!", true],
		["  Mira.D_2-x  ", "ten-chars!", true],
		["ab", "ten-chars!", false],
		["x".repeat(33), "ten-chars!", false],
		["has space", "ten-chars!", false],
		["mira", "nine-char", false],
		["mira", "x".repeat(257), false],
	])("sign-up accepts %p / %p: %p", (username, password, valid) => {
		expect(signUpRequestSchema.safeParse({ username, password }).success).toBe(valid);
	});
});

describe("admin", () => {
	test("reset paths escape the token", () => {
		expect(resetPasswordPath("a/b")).toBe("/reset-password/a%2Fb");
	});

	test("log queries coerce numbers from the query string and cap the page size", () => {
		expect(logQuerySchema.parse({ from: "5", before: "9" })).toEqual({
			from: 5,
			before: 9,
			limit: 100,
		});
		expect(logQuerySchema.safeParse({ limit: "500" }).success).toBe(false);
	});
});

describe("campaigns", () => {
	test.each([
		["Sunken Crown", true],
		["  Été à Montréal  ", true],
		["", false],
		["   ", false],
		["x".repeat(81), false],
	])("name %p is valid: %p", (name, valid) => {
		expect(campaignNameSchema.safeParse(name).success).toBe(valid);
	});

	test("roles are dm or player", () => {
		expect(changeRoleRequestSchema.safeParse({ role: "dm" }).success).toBe(true);
		expect(changeRoleRequestSchema.safeParse({ role: "owner" }).success).toBe(false);
	});

	test("settings changes need at least one field", () => {
		expect(updateCampaignSettingsRequestSchema.safeParse({}).success).toBe(false);
		expect(
			updateCampaignSettingsRequestSchema.safeParse({ newPageVisibility: "hidden" }).success,
		).toBe(true);
	});
});
