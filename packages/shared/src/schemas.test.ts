import { describe, expect, test } from "bun:test";
import {
	clientLogBatchSchema,
	correlationIdOrNew,
	correlationIdSchema,
	errorResponseSchema,
	newCorrelationId,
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
