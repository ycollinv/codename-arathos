import { CORRELATION_HEADER } from "@arathos/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { requestHeaders } from "../test/fetch.ts";
import { renderApp } from "../test/render-app.tsx";

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("home page", () => {
	test("shows loading, then the server version", async () => {
		let resolve: (response: Response) => void = () => {};
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise<Response>((r) => (resolve = r))),
		);
		renderApp("/");
		expect(await screen.findByRole("status")).toHaveProperty("textContent", "Loading…");
		resolve(json({ status: "ok", version: "1.2.3" }));
		expect(await screen.findByText("Server version 1.2.3")).toBeTruthy();
	});

	test("shows a translated error with a retry that carries the action's correlation ID", async () => {
		const fetch = vi
			.fn()
			.mockResolvedValueOnce(
				json({ error: { code: "common.internal", correlationId: "server-corr-1" } }, 500),
			)
			.mockResolvedValueOnce(json({ status: "ok", version: "1.2.3" }));
		vi.stubGlobal("fetch", fetch);
		const { logger } = renderApp("/");

		const alert = await screen.findByRole("alert");
		expect(alert.textContent).toContain("The server ran into a problem.");
		expect(logger.entries).toContainEqual(
			expect.objectContaining({
				level: "warn",
				event: "api.request_failed",
				meta: { code: "common.internal", status: 500 },
			}),
		);

		await userEvent.click(screen.getByRole("button", { name: "Try again" }));
		expect(await screen.findByText("Server version 1.2.3")).toBeTruthy();

		const retry = logger.entries.find((entry) => entry.event === "ui.retry");
		expect(retry?.correlationId).toBe("action-corr-1");
		const headers = requestHeaders(fetch, 1);
		expect(headers.get(CORRELATION_HEADER)).toBe("action-corr-1");
	});

	test("a network failure has its own message", async () => {
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
		renderApp("/");
		expect((await screen.findByRole("alert")).textContent).toContain("Can't reach the server");
	});
});

describe("routing", () => {
	test("logs each navigation by path", async () => {
		vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ status: "ok", version: "1" })));
		const { logger } = renderApp("/");
		await waitFor(() =>
			expect(logger.entries).toContainEqual(
				expect.objectContaining({ event: "nav.resolved", meta: { to: "/" } }),
			),
		);
	});

	test("an unknown path shows the not-found page with a way home", async () => {
		vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ status: "ok", version: "1" })));
		const { router } = renderApp("/no/such/page");
		expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();

		await userEvent.click(screen.getByRole("link", { name: "Go to the home page" }));
		await waitFor(() => expect(router.state.location.pathname).toBe("/"));
	});

	test("has a skip link to the main content", async () => {
		vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ status: "ok", version: "1" })));
		renderApp("/");
		const skip = await screen.findByRole("link", { name: "Skip to content" });
		expect(skip.getAttribute("href")).toBe("#main");
		expect(document.getElementById("main")).not.toBeNull();
	});
});
