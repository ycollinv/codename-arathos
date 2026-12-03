import { CLOSE_CODE_CHANGED, CLOSE_DISPLAY_REMOVED, CLOSE_SESSION_ENDED } from "@arathos/shared";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { apiError, fakeApi, json, noContent, player, signedInAs } from "../test/fake-api.ts";
import { FakeSocket } from "../test/fake-socket.ts";
import { renderApp } from "../test/render-app.tsx";
import { displaySocket } from "./Display.tsx";

const original = { ...displaySocket };
beforeEach(() => {
	displaySocket.WebSocket = FakeSocket as unknown as new (url: string) => WebSocket;
	displaySocket.url = (code, id) => `ws://test/api/display/ws?code=${code}&display=${id}`;
});
afterEach(() => {
	Object.assign(displaySocket, original);
	vi.unstubAllGlobals();
	localStorage.clear();
});

const campaign = { id: "c1", name: "Ashfall", role: "dm", live: true };
const dmSession = {
	role: "dm",
	live: true,
	code: "ABCDEF",
	members: [{ userId: "u2", username: "sable", presence: "away" }],
	displays: [{ id: "d1", number: 1, presence: "connected" }],
};

describe("joining (E7.3)", () => {
	test("/join/<code> joins at once and lands in the game view", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"POST /api/sessions/join": () => json({ campaignId: "c1" }),
			"GET /api/campaigns/c1": () => json({ ...campaign, role: "player" }),
			"GET /api/campaigns/c1/session": () => json({ role: "player", live: true, joined: true }),
			"GET /api/campaigns/c1/dashboard": () => json({ role: "player", widgets: [], layout: [] }),
		});
		const { router } = renderApp("/join/abcdef");
		expect(await screen.findByRole("heading", { name: "Your dashboard" })).toBeTruthy();
		expect(router.state.location.pathname).toBe("/campaigns/c1/game");
		expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({ code: "abcdef" });
	});

	test("a wrong code is explained and can be typed again", async () => {
		fakeApi({
			...signedInAs(player),
			"POST /api/sessions/join": () => apiError("session.invalid_code", 404),
		});
		renderApp("/join");
		await userEvent.type(await screen.findByLabelText("Room code"), "zzzzzz");
		await userEvent.click(screen.getByRole("button", { name: "Join" }));
		expect((await screen.findByRole("alert")).textContent).toContain(
			"doesn't match a running session",
		);
	});
});

describe("displays (E7.2)", () => {
	test("no header; a valid code connects, and the display shows it is connected", async () => {
		fakeApi({ "GET /api/display/check/ABCDEF": () => noContent() });
		const { router } = renderApp("/display");
		expect(screen.queryByRole("banner")).toBeNull();
		await userEvent.type(await screen.findByLabelText("Room code"), "abc def");
		await userEvent.click(screen.getByRole("button", { name: "Connect" }));
		await waitFor(() => expect(router.state.location.pathname).toBe("/display/ABCDEF"));
		await waitFor(() => expect(FakeSocket.instances.length).toBe(1));
		expect(FakeSocket.last.url).toMatch(/code=ABCDEF&display=.+/);
		const id = localStorage.getItem("arathos.displayId");
		expect(FakeSocket.last.url).toContain(`display=${id}`);
		act(() => FakeSocket.last.receive({ type: "display.ready" } as never));
		expect(await screen.findByText("Connected")).toBeTruthy();
		// Nothing turned on yet: the display says so (E12.2).
		expect(screen.getByText(/Nothing on the display yet/)).toBeTruthy();
	});

	test("shows the widgets that are on where the DM placed them, following changes (E8.6)", async () => {
		fakeApi({ "GET /api/display/check/ABCDEF": () => noContent() });
		renderApp("/display/ABCDEF");
		await waitFor(() => expect(FakeSocket.instances.length).toBe(1));
		const view = (widgets: object[], layout: object[]) =>
			act(() => FakeSocket.last.receive({ type: "display.view", widgets, layout } as never));
		view(
			[
				{ id: "w1", type: "party", number: 1 },
				{ id: "w2", type: "wiki", number: 2 },
			],
			[
				{ i: "w2", x: 0.5, y: 0.25, w: 0.5, h: 0.5 },
				{ i: "w1", x: 0, y: 0, w: 0.3, h: 0.3 },
			],
		);
		const canvas = await screen.findByRole("region", { name: "Widgets" });
		const wiki = within(canvas).getByRole("region", { name: "Wiki 2" });
		expect(wiki.style.left).toBe("50%");
		expect(wiki.style.width).toBe("50%");
		expect(within(canvas).getByRole("region", { name: "Party" }).style.zIndex).toBe("2");
		view([{ id: "w1", type: "party", number: 1 }], [{ i: "w1", x: 0, y: 0, w: 0.3, h: 0.3 }]);
		await waitFor(() =>
			expect(within(canvas).queryByRole("region", { name: "Wiki 2" })).toBeNull(),
		);
		// Anything malformed is ignored.
		act(() => FakeSocket.last.receive("not json" as never));
		expect(within(canvas).getByRole("region", { name: "Party" })).toBeTruthy();
	});

	test("an invalid code says so and keeps the prompt", async () => {
		fakeApi({ "GET /api/display/check/ZZZZZZ": () => apiError("session.invalid_code", 404) });
		renderApp("/display");
		await userEvent.type(await screen.findByLabelText("Room code"), "ZZZZZZ");
		await userEvent.click(screen.getByRole("button", { name: "Connect" }));
		expect((await screen.findByRole("alert")).textContent).toContain("doesn't match");
	});

	test.each([
		[CLOSE_SESSION_ENDED, "Session ended, enter a code."],
		[CLOSE_DISPLAY_REMOVED, "This display was removed"],
		[CLOSE_CODE_CHANGED, "The room code changed"],
	])("closing with %i returns to the code prompt", async (code, message) => {
		fakeApi({ "GET /api/display/check/ABCDEF": () => noContent() });
		renderApp("/display/ABCDEF");
		await waitFor(() => expect(FakeSocket.instances.length).toBe(1));
		act(() => FakeSocket.last.drop(code));
		expect((await screen.findByRole("status")).textContent).toContain(message);
		expect(screen.getByLabelText("Room code")).toBeTruthy();
	});

	test("a dropped connection reconnects by itself; an ended code goes back to the prompt", async () => {
		let valid = true;
		fakeApi({
			"GET /api/display/check/ABCDEF": () =>
				valid ? noContent() : apiError("session.invalid_code", 404),
		});
		renderApp("/display/ABCDEF");
		await waitFor(() => expect(FakeSocket.instances.length).toBe(1));
		act(() => FakeSocket.last.drop(1006));
		expect(await screen.findByText("Connection lost. Reconnecting…")).toBeTruthy();
		await waitFor(() => expect(FakeSocket.instances.length).toBe(2), { timeout: 2000 });
		valid = false;
		act(() => FakeSocket.last.drop(1006));
		expect(
			await screen.findByText("That code doesn't match a running session.", {}, { timeout: 3000 }),
		).toBeTruthy();
	});
});

describe("the game view (E7, E8.1)", () => {
	test("a DM starts a session when none runs", async () => {
		let live = false;
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json(campaign),
			"GET /api/campaigns/c1/session": () =>
				json(live ? dmSession : { role: "dm", live: false, code: null, members: [], displays: [] }),
			"POST /api/campaigns/c1/session": () => {
				live = true;
				return json({ code: "ABCDEF" }, 201);
			},
		});
		renderApp("/campaigns/c1/game");
		await userEvent.click(await screen.findByRole("button", { name: "Start session" }));
		expect(await screen.findByText("ABCDEF")).toBeTruthy();
		expect(api.calls.some((c) => c.method === "POST")).toBe(true);
	});

	test("the DM sees who is at the table, removes them, regenerates and ends", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json(campaign),
			"GET /api/campaigns/c1/session": () => json(dmSession),
			"DELETE /api/campaigns/c1/session/displays/d1": () => noContent(),
			"DELETE /api/campaigns/c1/session/members/u2": () => noContent(),
			"POST /api/campaigns/c1/session/code": () => json({ code: "GHJKMN" }),
			"DELETE /api/campaigns/c1/session": () => noContent(),
		});
		renderApp("/campaigns/c1/game");
		const displays = await screen.findByRole("list", { name: "Displays" });
		expect(displays.textContent).toContain("Display 1");
		expect(displays.textContent).toContain("connected");
		expect(screen.getByRole("list", { name: "Players" }).textContent).toContain("sable");
		expect(screen.getByRole("list", { name: "Players" }).textContent).toContain("away");

		await userEvent.click(screen.getByRole("button", { name: "Remove Display 1" }));
		await userEvent.click(screen.getByRole("button", { name: "Remove sable" }));
		await userEvent.click(screen.getByRole("button", { name: "New code" }));
		await userEvent.click(
			within(await screen.findByRole("alertdialog")).getByRole("button", { name: "New code" }),
		);
		await userEvent.click(screen.getByRole("button", { name: "End session" }));
		const dialog = await screen.findByRole("alertdialog");
		expect(dialog.textContent).toContain("Everything stays saved");
		await userEvent.click(within(dialog).getByRole("button", { name: "End session" }));
		await waitFor(() =>
			expect(
				api.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`),
			).toEqual([
				"DELETE /api/campaigns/c1/session/displays/d1",
				"DELETE /api/campaigns/c1/session/members/u2",
				"POST /api/campaigns/c1/session/code",
				"DELETE /api/campaigns/c1/session",
			]),
		);
	});

	test.each([
		[{ live: false, joined: false }, "No session running."],
		[{ live: true, joined: false }, "A session is running."],
	])("players: %o shows the right message", async (state, message) => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json({ ...campaign, role: "player" }),
			"GET /api/campaigns/c1/session": () => json({ role: "player", ...state }),
		});
		renderApp("/campaigns/c1/game");
		expect(await screen.findByText(message)).toBeTruthy();
	});

	test("non-members get the 404 page", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => apiError("common.not_found", 404),
			"GET /api/campaigns/c1/session": () => apiError("common.not_found", 404),
		});
		renderApp("/campaigns/c1/game");
		expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
	});
});
