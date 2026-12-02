import { CORRELATION_HEADER, healthResponseSchema } from "@arathos/shared";
import { describe, expect, test, vi } from "vitest";
import { requestHeaders } from "../test/fetch.ts";
import { ApiError, apiRequest } from "./api.ts";

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("apiRequest", () => {
	test("sends a correlation ID and returns the validated body", async () => {
		const fetch = vi.fn().mockResolvedValue(json({ status: "ok", version: "1" }));
		const result = await apiRequest("/api/health", healthResponseSchema, {
			correlationId: "given-corr-1",
			init: { headers: { "x-extra": "1" } },
			fetch,
		});
		expect(result).toEqual({ status: "ok", version: "1" });
		const headers = requestHeaders(fetch, 0);
		expect(headers.get(CORRELATION_HEADER)).toBe("given-corr-1");
		expect(headers.get("x-extra")).toBe("1");
	});

	test("makes a correlation ID when none is given", async () => {
		const fetch = vi.fn().mockResolvedValue(json({ status: "ok", version: "1" }));
		await apiRequest("/api/health", healthResponseSchema, { fetch });
		const headers = requestHeaders(fetch, 0);
		expect(headers.get(CORRELATION_HEADER)).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
	});

	async function failure(promise: Promise<unknown>): Promise<ApiError> {
		try {
			await promise;
		} catch (error) {
			if (error instanceof ApiError) return error;
		}
		throw new Error("expected an ApiError");
	}

	test("turns an error response into its code", async () => {
		const fetch = vi
			.fn()
			.mockResolvedValue(
				json({ error: { code: "common.not_found", correlationId: "c-123456" } }, 404),
			);
		const error = await failure(apiRequest("/api/x", healthResponseSchema, { fetch }));
		expect(error.code).toBe("common.not_found");
		expect(error.status).toBe(404);
		expect(error.messageKey).toBe("errors.common.not_found");
	});

	test.each([
		["an error without a code", json({ message: "Sentence" }, 500)],
		["a success that fails the schema", json({ status: "maybe" })],
		["a body that isn't JSON", new Response("<html>", { status: 502 })],
	])("reports %s as a bad response", async (_, response) => {
		const fetch = vi.fn().mockResolvedValue(response);
		expect((await failure(apiRequest("/api/x", healthResponseSchema, { fetch }))).code).toBe(
			"client.bad_response",
		);
	});

	test("reports a network failure", async () => {
		const fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
		const error = await failure(
			apiRequest("/api/x", healthResponseSchema, { fetch, correlationId: "net-corr-1" }),
		);
		expect(error.code).toBe("client.network");
		expect(error.correlationId).toBe("net-corr-1");
	});
});
