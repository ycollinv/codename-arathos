import { describe, expect, test } from "bun:test";
import { updatePageDetailsRequestSchema } from "./pages.ts";

describe("page details requests (E5.3)", () => {
	test("take any subset of title, tags, metadata and thumbnail, but not nothing", () => {
		expect(updatePageDetailsRequestSchema.safeParse({ tags: ["ruin"] }).success).toBe(true);
		expect(updatePageDetailsRequestSchema.safeParse({ thumbnail: null }).success).toBe(true);
		expect(updatePageDetailsRequestSchema.safeParse({}).success).toBe(false);
	});

	test("enforce the limits", () => {
		const parse = (body: unknown) => updatePageDetailsRequestSchema.safeParse(body).success;
		expect(parse({ tags: ["x".repeat(41)] })).toBe(false);
		expect(parse({ tags: Array.from({ length: 21 }, (_, i) => `t${i}`) })).toBe(false);
		expect(parse({ metadata: [{ key: "k".repeat(61), value: "" }] })).toBe(false);
		expect(parse({ metadata: [{ key: "k", value: "v".repeat(501) }] })).toBe(false);
		expect(parse({ title: "x".repeat(121) })).toBe(false);
	});
});
