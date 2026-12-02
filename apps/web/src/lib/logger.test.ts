import { clientLogBatchSchema } from "@arathos/shared";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { attachGlobalLogging, createClientLogger } from "./logger.ts";

const ok: typeof fetch = () => Promise.resolve(new Response(null, { status: 204 }));

function sentBatches(fetch: { mock: { calls: unknown[][] } }) {
	return fetch.mock.calls.map((call) =>
		clientLogBatchSchema.parse(JSON.parse(String((call[1] as RequestInit).body))),
	);
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createClientLogger", () => {
	test("sends buffered entries on the flush interval, in the server's batch format", async () => {
		const fetch = vi.fn(ok);
		const logger = createClientLogger({ fetch, flushIntervalMs: 1000, now: () => 42 });
		logger.log("info", "nav.resolved", { to: "/" });
		expect(fetch).not.toHaveBeenCalled();

		await vi.advanceTimersByTimeAsync(1000);
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(fetch.mock.calls[0]?.[0]).toBe("/api/logs");
		expect(sentBatches(fetch)[0]?.entries).toEqual([
			{ ts: 42, level: "info", event: "nav.resolved", meta: { to: "/" } },
		]);
		logger.stop();
	});

	test("sends at once when the batch is full", async () => {
		const fetch = vi.fn(ok);
		const logger = createClientLogger({ fetch, batchSize: 3 });
		for (let i = 0; i < 3; i++) logger.log("debug", "tick");
		await vi.advanceTimersByTimeAsync(0);
		expect(sentBatches(fetch)[0]?.entries).toHaveLength(3);
		logger.stop();
	});

	test("does nothing when there is nothing to send", async () => {
		const fetch = vi.fn(ok);
		const logger = createClientLogger({ fetch });
		await logger.flush();
		logger.flushNow();
		expect(fetch).not.toHaveBeenCalled();
		logger.stop();
	});

	test("action records the event and returns its correlation ID", async () => {
		const fetch = vi.fn(ok);
		const logger = createClientLogger({ fetch });
		const id = logger.action("ui.click", { target: "save" });
		await logger.flush();
		expect(sentBatches(fetch)[0]?.entries[0]).toMatchObject({
			event: "ui.click",
			correlationId: id,
		});
		logger.stop();
	});

	test("error records the error type, never its message", async () => {
		const fetch = vi.fn(ok);
		const logger = createClientLogger({ fetch });
		logger.error("app.uncaught_error", new RangeError("Secret page title"), "err-corr-1");
		logger.error("app.unhandled_rejection", "just a string");
		await logger.flush();
		const entries = sentBatches(fetch)[0]?.entries;
		expect(entries?.[0]).toMatchObject({
			level: "error",
			meta: { errorName: "RangeError" },
			correlationId: "err-corr-1",
		});
		expect(entries?.[1]).toMatchObject({ meta: { errorName: "string" } });
		expect(JSON.stringify(entries)).not.toContain("Secret page title");
		logger.stop();
	});

	test("keeps entries when the server is unreachable or failing, and retries later", async () => {
		const fetch = vi
			.fn()
			.mockRejectedValueOnce(new TypeError("offline"))
			.mockResolvedValueOnce(new Response(null, { status: 503 }))
			.mockImplementation(ok);
		const logger = createClientLogger({ fetch });
		logger.log("info", "a");
		await logger.flush();
		await logger.flush();
		await logger.flush();
		expect(fetch).toHaveBeenCalledTimes(3);
		expect(sentBatches(fetch)[2]?.entries.map((e) => e.event)).toEqual(["a"]);
		logger.stop();
	});

	test("drops a batch the server rejects as invalid instead of retrying forever", async () => {
		const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 400 }));
		const logger = createClientLogger({ fetch });
		logger.log("info", "a");
		await logger.flush();
		await logger.flush();
		expect(fetch).toHaveBeenCalledTimes(1);
		logger.stop();
	});

	test("keeps only the newest entries while offline", async () => {
		const fetch = vi.fn().mockRejectedValue(new TypeError("offline"));
		const logger = createClientLogger({ fetch, maxBuffered: 3, batchSize: 100 });
		for (const event of ["e1", "e2", "e3", "e4", "e5"]) logger.log("info", event);
		fetch.mockImplementation(ok);
		await logger.flush();
		expect(
			sentBatches(fetch)
				.at(-1)
				?.entries.map((e) => e.event),
		).toEqual(["e3", "e4", "e5"]);
		logger.stop();
	});

	test("sends at most 100 entries per request", async () => {
		const fetch = vi.fn(ok);
		const logger = createClientLogger({ fetch, batchSize: 1000, maxBuffered: 1000 });
		for (let i = 0; i < 150; i++) logger.log("debug", "tick");
		await logger.flush();
		await logger.flush();
		expect(sentBatches(fetch).map((batch) => batch.entries.length)).toEqual([100, 50]);
		logger.stop();
	});

	test("waits for a send in progress before starting another", async () => {
		let release: () => void = () => {};
		const fetch = vi
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise<Response>((r) => (release = () => r(new Response(null, { status: 204 })))),
			)
			.mockImplementation(ok);
		const logger = createClientLogger({ fetch });
		logger.log("info", "first");
		const first = logger.flush();
		logger.log("info", "second");
		const second = logger.flush();
		expect(fetch).toHaveBeenCalledTimes(1);
		release();
		await Promise.all([first, second]);
		expect(sentBatches(fetch).map((b) => b.entries.map((e) => e.event))).toEqual([
			["first"],
			["second"],
		]);
		logger.stop();
	});

	test("flushNow uses sendBeacon, and falls back to fetch when it refuses", async () => {
		const fetch = vi.fn(ok);
		const sendBeacon = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
		const logger = createClientLogger({ fetch, sendBeacon });
		logger.log("info", "a");
		logger.flushNow();
		expect(sendBeacon).toHaveBeenCalledWith("/api/logs", expect.any(Blob));
		expect(fetch).not.toHaveBeenCalled();

		logger.log("info", "b");
		logger.flushNow();
		await vi.advanceTimersByTimeAsync(0);
		expect(fetch).toHaveBeenCalledTimes(1);
		logger.stop();
	});

	test("flushNow uses the browser's sendBeacon by default", () => {
		const beacon = vi.fn().mockReturnValue(true);
		vi.stubGlobal("navigator", { sendBeacon: beacon });
		const logger = createClientLogger({ fetch: vi.fn(ok) });
		logger.log("info", "a");
		logger.flushNow();
		expect(beacon).toHaveBeenCalled();
		logger.stop();
		vi.unstubAllGlobals();
	});
});

describe("attachGlobalLogging", () => {
	test("logs uncaught errors and rejections, and flushes when the page is hidden", () => {
		const logger = {
			log: vi.fn(),
			action: vi.fn(),
			error: vi.fn(),
			flush: vi.fn(),
			flushNow: vi.fn(),
			stop: vi.fn(),
		};
		const detach = attachGlobalLogging(logger);

		window.dispatchEvent(new ErrorEvent("error", { error: new TypeError("x") }));
		const rejection = new Event("unhandledrejection") as Event & { reason?: unknown };
		rejection.reason = new Error("y");
		window.dispatchEvent(rejection);
		expect(logger.error).toHaveBeenCalledWith("app.uncaught_error", expect.any(TypeError));
		expect(logger.error).toHaveBeenCalledWith("app.unhandled_rejection", expect.any(Error));

		window.dispatchEvent(new Event("pagehide"));
		Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
		document.dispatchEvent(new Event("visibilitychange"));
		Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
		document.dispatchEvent(new Event("visibilitychange"));
		expect(logger.flushNow).toHaveBeenCalledTimes(2);

		detach();
		window.dispatchEvent(new Event("pagehide"));
		expect(logger.flushNow).toHaveBeenCalledTimes(2);
	});
});
