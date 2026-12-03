import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { fakeApi, json, player, signedInAs } from "../test/fake-api.ts";
import { FakeSocket } from "../test/fake-socket.ts";
import { renderApp } from "../test/render-app.tsx";

afterEach(() => vi.unstubAllGlobals());

const summary = (name: string, role: "dm" | "player" = "player") => ({
	id: "c1",
	name,
	role,
	live: false,
});
const members = [{ userId: "u-player", username: "mira", role: "player" }];

/** Waits for the tab's socket, then lets the server welcome it. */
async function openSocket() {
	await waitFor(() => expect(FakeSocket.instances.length).toBeGreaterThan(0));
	act(() => FakeSocket.last.open(player.id));
	return FakeSocket.last;
}

async function subscribedTo(socket: FakeSocket, topic: string) {
	// Generous: on a busy CI runner, routing and the first queries can take a while.
	await waitFor(
		() =>
			expect(
				socket.sentOfKind("subscribe").some((m) => (m["topics"] as string[]).includes(topic)),
			).toBe(true),
		{ timeout: 5000 },
	);
	act(() => socket.receive({ v: 1, kind: "snapshot", topic, seq: 0, data: {} }));
}

describe("the tab's connection", () => {
	test("opens as the tab's account once signed in", async () => {
		fakeApi(signedInAs(player));
		renderApp("/");
		const socket = await openSocket();
		expect(socket.url).toBe(`ws://test/api/ws?as=${player.id}`);
	});

	test("says so while reconnecting, and stops once back", async () => {
		fakeApi(signedInAs(player));
		renderApp("/");
		const socket = await openSocket();
		act(() => socket.drop());
		expect(await screen.findByText("Connection lost. Reconnecting…")).toBeTruthy();
		await waitFor(() => expect(FakeSocket.instances.length).toBe(2), { timeout: 2000 });
		act(() => FakeSocket.last.open(player.id));
		await waitFor(() => expect(screen.queryByText("Connection lost. Reconnecting…")).toBeNull());
	});

	test("game controls wait while reconnecting (E12.4)", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json(summary("Ashfall")),
			"GET /api/campaigns/c1/session": () => json({ role: "player", live: false, joined: false }),
		});
		renderApp("/campaigns/c1/game");
		const socket = await openSocket();
		const heading = await screen.findByRole("heading", { name: "Ashfall: game" });
		const game = heading.parentElement as HTMLElement;
		expect(game.hasAttribute("inert")).toBe(false);
		act(() => socket.drop());
		await waitFor(() => expect(game.hasAttribute("inert")).toBe(true));
		expect(game.getAttribute("aria-busy")).toBe("true");
	});

	test("a session ended elsewhere sends the tab to sign-in", async () => {
		let signedIn = true;
		fakeApi({
			...signedInAs(player),
			"GET /api/auth/me": () =>
				signedIn
					? json({ user: player })
					: json({ error: { code: "auth.unauthenticated", correlationId: "c" } }, 401),
		});
		const { router } = renderApp("/");
		const socket = await openSocket();
		signedIn = false;
		act(() => socket.drop(4001));
		await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
	});
});

describe("live pages", () => {
	test("the home list follows my campaigns (added, removed, role changed)", async () => {
		const list = vi
			.fn()
			.mockResolvedValueOnce(json({ campaigns: [] }))
			.mockResolvedValue(json({ campaigns: [summary("Sunken Crown")] }));
		fakeApi({ ...signedInAs(player), "GET /api/campaigns": list });
		renderApp("/");
		expect(await screen.findByText(/not in any campaign yet/)).toBeTruthy();
		const socket = await openSocket();
		await subscribedTo(socket, `user:${player.id}`);
		act(() =>
			socket.receive({
				v: 1,
				kind: "event",
				topic: `user:${player.id}`,
				seq: 1,
				type: "user.campaigns_changed",
				payload: {},
			}),
		);
		expect(await screen.findByRole("link", { name: "Sunken Crown" })).toBeTruthy();
	});

	test("the campaign page refetches on changes and becomes 404 when access ends", async () => {
		const get = vi
			.fn()
			.mockResolvedValueOnce(json(summary("Sunken Crown")))
			.mockResolvedValue(json(summary("Risen Crown", "dm")));
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": get,
			"GET /api/campaigns/c1/members": () => json({ members }),
		});
		renderApp("/campaigns/c1");
		expect(await screen.findByRole("heading", { name: "Sunken Crown" })).toBeTruthy();
		const socket = await openSocket();
		await subscribedTo(socket, "campaign:c1");
		act(() =>
			socket.receive({
				v: 1,
				kind: "event",
				topic: "campaign:c1",
				seq: 1,
				type: "campaign.members_changed",
				payload: {},
			}),
		);
		expect(await screen.findByRole("heading", { name: "Risen Crown" })).toBeTruthy();
		expect(screen.getByText("You are: DM")).toBeTruthy();

		act(() => socket.receive({ v: 1, kind: "revoked", topic: "campaign:c1" }));
		expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
	});

	test("settings become 404 at once for a DM who loses access", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/settings": () => json({ name: "Old", newPageVisibility: "revealed" }),
		});
		renderApp("/campaigns/c1/settings");
		expect(await screen.findByLabelText("Campaign name")).toBeTruthy();
		const socket = await openSocket();
		await subscribedTo(socket, "campaign:c1");
		act(() => socket.receive({ v: 1, kind: "revoked", topic: "campaign:c1" }));
		expect(await screen.findByRole("heading", { name: "Page not found" })).toBeTruthy();
	});

	test("only one campaign is open at a time: leaving one stops following it (E8.1)", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json(summary("Ashfall")),
			"GET /api/campaigns/c2": () => json({ ...summary("Brightwater"), id: "c2" }),
			"GET /api/campaigns/c1/members": () => json({ members }),
			"GET /api/campaigns/c2/members": () => json({ members }),
			"GET /api/campaigns/c1/pages": () => json({ pages: [] }),
			"GET /api/campaigns/c2/pages": () => json({ pages: [] }),
		});
		const { router } = renderApp("/campaigns/c1");
		const socket = await openSocket();
		await subscribedTo(socket, "campaign:c1");
		await act(() =>
			router.navigate({ to: "/campaigns/$campaignId", params: { campaignId: "c2" } }),
		);
		await screen.findByRole("heading", { name: "Brightwater" });
		await subscribedTo(socket, "campaign:c2");
		await waitFor(() =>
			expect(
				socket
					.sentOfKind("unsubscribe")
					.some((m) => (m["topics"] as string[]).includes("campaign:c1")),
			).toBe(true),
		);
	});

	test("a role change switches the open game view between dashboards (E3.4)", async () => {
		let role: "dm" | "player" = "player";
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": () => json(summary("Ashfall", role)),
			"GET /api/campaigns/c1/session": () =>
				json(
					role === "dm"
						? { role, live: true, code: "K7MQ2X", members: [], displays: [] }
						: { role, live: true, joined: true },
				),
			"GET /api/campaigns/c1/dashboard": () =>
				json(
					role === "dm"
						? { role, widgets: [], layouts: { dm: [], player: [], display: [] } }
						: { role, widgets: [], layout: [] },
				),
			"GET /api/campaigns/c1/scenes": () => json({ scenes: [] }),
		});
		renderApp("/campaigns/c1/game");
		expect(await screen.findByText("Nothing here yet. Your DM chooses what appears.")).toBeTruthy();
		const socket = await openSocket();
		await subscribedTo(socket, "campaign:c1");
		role = "dm";
		act(() =>
			socket.receive({
				v: 1,
				kind: "event",
				topic: "campaign:c1",
				seq: 1,
				type: "campaign.members_changed",
				payload: {},
			}),
		);
		expect(await screen.findByRole("button", { name: "Add widget" })).toBeTruthy();
		expect(screen.queryByText("Nothing here yet. Your DM chooses what appears.")).toBeNull();
	});

	test("a later snapshot (after a reconnect) refetches what may have been missed", async () => {
		const get = vi.fn().mockResolvedValue(json(summary("Sunken Crown")));
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1": get,
			"GET /api/campaigns/c1/members": () => json({ members }),
		});
		renderApp("/campaigns/c1");
		await screen.findByRole("heading", { name: "Sunken Crown" });
		const socket = await openSocket();
		await subscribedTo(socket, "campaign:c1");
		const before = get.mock.calls.length;
		act(() => socket.receive({ v: 1, kind: "snapshot", topic: "campaign:c1", seq: 0, data: {} }));
		await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(before));
	});
});
