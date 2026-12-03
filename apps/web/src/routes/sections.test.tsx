import type { PageView } from "@arathos/shared";
import { EditorView } from "@codemirror/view";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { apiError, fakeApi, json, noContent, player, signedInAs } from "../test/fake-api.ts";
import { FakeSocket, liveSocket } from "../test/fake-socket.ts";
import { renderApp } from "../test/render-app.tsx";

afterEach(() => vi.unstubAllGlobals());

const rights = {
	manage: false,
	moveHome: false,
	edit: false,
	reorder: false,
	forceUnlock: false,
	delete: false,
};
const section = (o: Partial<PageView["sections"][number]>): PageView["sections"][number] => ({
	id: "s1",
	kind: "section",
	title: "",
	markdown: "",
	version: 1,
	hidden: null,
	links: {},
	lockedBy: null,
	...o,
	rights: { ...rights, ...o.rights },
});
const page = (sections: PageView["sections"], backlinks: PageView["backlinks"] = []): PageView => ({
	id: "p1",
	title: "Mill",
	campaigns: [{ id: "c1", name: "Ashfall" }],
	hidden: null,
	rights: { manage: false, moveHome: false, addToCampaign: false, editDetails: false },
	tags: [],
	metadata: [],
	thumbnail: null,
	updatedAt: 0,
	sections,
	backlinks,
});

/** Types into the CodeMirror editor of a region. */
async function typeMarkdown(region: HTMLElement, text: string) {
	await waitFor(() => expect(region.querySelector(".cm-content")).not.toBeNull());
	const content = region.querySelector(".cm-content") as HTMLElement;
	const view = EditorView.findFromDOM(content);
	act(() => {
		view?.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
	});
}

describe("sections (E5.4, E5.5)", () => {
	test("renders Markdown with live links, missing pages offered for creation", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page(
						[
							section({
								id: "s0",
								kind: "header",
								markdown: "**Old** mill by [[Tower]] and [[Ghost]].",
								links: { tower: { pageId: "p2", campaignId: "c1" } },
							}),
						],
						[{ pageId: "p3", title: "Journal", campaignId: "c1" }],
					),
				),
		});
		const { router } = renderApp("/campaigns/c1/pages/p1");
		const intro = await screen.findByRole("region", { name: "Introduction" });
		expect(within(intro).getByText("Old").tagName).toBe("STRONG");
		expect(intro.textContent).toContain("Ghost (not created yet)");
		const backlinks = screen.getByRole("region", { name: "Linked from" });
		expect(within(backlinks).getByRole("link", { name: "Journal" }).getAttribute("href")).toBe(
			"/campaigns/c1/pages/p3",
		);
		await userEvent.click(within(intro).getByRole("link", { name: "Ghost" }));
		expect(await screen.findByRole("heading", { name: "Create “Ghost”?" })).toBeTruthy();
		expect(router.state.location.pathname).toBe("/campaigns/c1/new-page");
	});

	test("anyone who reads the page adds a section, optionally hidden, with a preview", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () => json(page([section({ id: "s0", kind: "header" })])),
			"GET /api/campaigns/c1/pages": () =>
				json({ pages: [{ id: "p2", title: "Tower", hidden: false }] }),
			"POST /api/campaigns/c1/pages/p1/sections": () => json({ id: "s9" }, 201),
		});
		const { logger } = renderApp("/campaigns/c1/pages/p1");
		await userEvent.click(await screen.findByRole("button", { name: "Add a section" }));
		const editor = screen.getByRole("region", { name: "New section" });
		await userEvent.type(within(editor).getByLabelText("Section title"), "Rumours");
		await userEvent.click(within(editor).getByRole("checkbox", { name: /Hidden/ }));
		await typeMarkdown(editor, "See [[Tower]]");
		const preview = within(editor).getByRole("region", { name: "Preview" });
		expect(within(preview).getByRole("link", { name: "Tower" }).getAttribute("href")).toBe(
			"/campaigns/c1/pages/p2",
		);
		await userEvent.click(within(editor).getByRole("button", { name: "Save" }));
		await waitFor(() =>
			expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({
				title: "Rumours",
				markdown: "See [[Tower]]",
				visibility: "hidden",
			}),
		);
		await waitFor(() => expect(screen.queryByRole("region", { name: "New section" })).toBeNull());
		expect(logger.entries.some((e) => e.event === "wiki.section_add_saved")).toBe(true);
	});

	test("editing saves with the version it started from; a conflict is explained; cancel closes", async () => {
		let saved = 0;
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page([
						section({
							title: "Notes",
							markdown: "old",
							version: 4,
							rights: { ...rights, edit: true },
						}),
					]),
				),
			"PUT /api/campaigns/c1/sections/s1": () => {
				saved += 1;
				return saved === 1 ? apiError("common.conflict", 409) : noContent();
			},
		});
		renderApp("/campaigns/c1/pages/p1");
		const socket = await act(() => liveSocket(player.id, { "wiki.lock": { draft: null } }));
		await userEvent.click(await screen.findByRole("button", { name: "Edit Notes" }));
		const editor = await screen.findByRole("region", { name: "Editing Notes" });
		await typeMarkdown(editor, "new");
		await userEvent.click(within(editor).getByRole("button", { name: "Save" }));
		expect((await within(editor).findByRole("alert")).textContent).toContain(
			"changed this at the same time",
		);
		await userEvent.click(within(editor).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(screen.queryByRole("region", { name: "Editing Notes" })).toBeNull());
		expect(api.calls.filter((c) => c.method === "PUT").map((c) => c.body)).toEqual([
			{ title: "Notes", markdown: "new", version: 4 },
			{ title: "Notes", markdown: "new", version: 4 },
		]);
		await userEvent.click(screen.getByRole("button", { name: "Edit Notes" }));
		await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
		// Cancelling releases the lock and drops the draft.
		await waitFor(() =>
			expect(
				socket
					.sentOfKind("command")
					.map((c) => [c["type"], (c["payload"] as { discard?: boolean }).discard]),
			).toContainEqual(["wiki.unlock", true]),
		);
		expect(screen.queryByRole("region", { name: "Editing Notes" })).toBeNull();
	});

	test("sections move up and down for those allowed; the header has no title field", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page([
						section({ id: "s0", kind: "header", rights: { ...rights, edit: true } }),
						section({ id: "s1", title: "One", rights: { ...rights, reorder: true } }),
						section({ id: "s2", title: "Two", rights: { ...rights, reorder: true } }),
					]),
				),
			"PUT /api/campaigns/c1/sections/s2/position": () => noContent(),
		});
		renderApp("/campaigns/c1/pages/p1");
		expect(await screen.findByRole("button", { name: "Move One down" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Move One up" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Move Two down" })).toBeNull();
		await userEvent.click(screen.getByRole("button", { name: "Move Two up" }));
		await waitFor(() =>
			expect(api.calls.find((c) => c.method === "PUT")?.body).toEqual({ direction: "up" }),
		);
		await act(() => liveSocket(player.id, { "wiki.lock": { draft: null } }));
		await userEvent.click(screen.getByRole("button", { name: "Edit Introduction" }));
		const editor = await screen.findByRole("region", { name: "Editing Introduction" });
		expect(within(editor).queryByLabelText("Section title")).toBeNull();
	});
});

describe("creating a page from a link (E5.8)", () => {
	test("creates it in the current campaign and opens it", async () => {
		const api = fakeApi({
			...signedInAs(player),
			"POST /api/campaigns/c1/pages": () => json({ id: "p7", title: "Ghost", hidden: false }, 201),
			"GET /api/campaigns/c1/pages/p7": () => json({ ...page([]), id: "p7", title: "Ghost" }),
		});
		const { router } = renderApp("/campaigns/c1/new-page?title=Ghost");
		await userEvent.click(await screen.findByRole("button", { name: "Create page" }));
		expect(await screen.findByRole("heading", { name: "Ghost", level: 1 })).toBeTruthy();
		expect(router.state.location.pathname).toBe("/campaigns/c1/pages/p7");
		expect(api.calls.find((c) => c.method === "POST")?.body).toEqual({ title: "Ghost" });
	});

	test("a taken title is explained", async () => {
		fakeApi({
			...signedInAs(player),
			"POST /api/campaigns/c1/pages": () => apiError("page.title_taken", 409),
		});
		renderApp("/campaigns/c1/new-page?title=Vault");
		await userEvent.click(await screen.findByRole("button", { name: "Create page" }));
		expect((await screen.findByRole("alert")).textContent).toContain("already has that title");
	});
});

describe("locks and drafts (E5.6, E5.7)", () => {
	const notes = (o: Partial<PageView["sections"][number]> = {}) =>
		section({ title: "Notes", markdown: "saved text", rights: { ...rights, edit: true }, ...o });

	test("someone else's lock: 'being edited', no Edit button; a DM may release it after confirming", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page([
						notes({
							lockedBy: { userId: "u-other", username: "rook" },
							rights: { ...rights, edit: true, forceUnlock: true },
						}),
					]),
				),
		});
		renderApp("/campaigns/c1/pages/p1");
		expect(await screen.findByText("Being edited by rook")).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Edit Notes" })).toBeNull();
		const socket = await act(() => liveSocket(player.id));
		await userEvent.click(screen.getByRole("button", { name: "Release the lock on Notes" }));
		const dialog = await screen.findByRole("alertdialog");
		expect(dialog.textContent).toContain("kept as their private draft");
		await userEvent.click(within(dialog).getByRole("button", { name: "Release lock" }));
		await waitFor(() =>
			expect(socket.sentOfKind("command").map((c) => c["type"])).toContain("wiki.force_unlock"),
		);
	});

	test("a refused lock is explained", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () => json(page([notes()])),
		});
		renderApp("/campaigns/c1/pages/p1");
		await act(() => liveSocket(player.id, { "wiki.lock": "section.locked" }));
		await userEvent.click(await screen.findByRole("button", { name: "Edit Notes" }));
		expect((await screen.findByRole("alert")).textContent).toContain("Someone else is editing");
	});

	test("a resumed draft seeds the editor and can be discarded; typing autosaves a draft", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () => json(page([notes()])),
		});
		renderApp("/campaigns/c1/pages/p1");
		const socket = await act(() =>
			liveSocket(player.id, {
				"wiki.lock": { draft: { title: "Notes", markdown: "my draft", baseVersion: 1 } },
			}),
		);
		await userEvent.click(await screen.findByRole("button", { name: "Edit Notes" }));
		const editor = await screen.findByRole("region", { name: "Editing Notes" });
		expect(within(editor).getByText("Resumed your unsaved draft.")).toBeTruthy();
		await waitFor(() => expect(editor.querySelector(".cm-content")?.textContent).toBe("my draft"));

		await typeMarkdown(editor, "my draft, longer");
		await waitFor(
			() => {
				const draft = socket.sentOfKind("command").find((c) => c["type"] === "wiki.draft");
				expect(draft?.["payload"]).toMatchObject({ sectionId: "s1", markdown: "my draft, longer" });
			},
			{ timeout: 3000 },
		);

		socket.respond = (message) =>
			message["kind"] === "command"
				? {
						v: 1,
						kind: "ack",
						id: String(message["id"]),
						ok: true,
						result: message["type"] === "wiki.lock" ? { draft: null } : {},
					}
				: undefined;
		await userEvent.click(within(editor).getByRole("button", { name: "Discard draft" }));
		const fresh = await screen.findByRole("region", { name: "Editing Notes" });
		await waitFor(() => expect(fresh.querySelector(".cm-content")?.textContent).toBe("saved text"));
		expect(within(fresh).queryByText("Resumed your unsaved draft.")).toBeNull();
	});

	test("losing the lock while editing closes the editor and says the text is kept", async () => {
		let lockedBy: PageView["sections"][number]["lockedBy"] = null;
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () => json(page([notes({ lockedBy })])),
		});
		const { queryClient } = renderApp("/campaigns/c1/pages/p1");
		await act(() => liveSocket(player.id, { "wiki.lock": { draft: null } }));
		await userEvent.click(await screen.findByRole("button", { name: "Edit Notes" }));
		await screen.findByRole("region", { name: "Editing Notes" });
		lockedBy = { userId: player.id, username: player.username };
		await act(() => queryClient.invalidateQueries());
		await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
		lockedBy = null;
		await act(() => queryClient.invalidateQueries());
		expect((await screen.findByRole("alert")).textContent).toContain("kept as a draft");
		expect(screen.queryByRole("region", { name: "Editing Notes" })).toBeNull();
	});
});

describe("images in the editor (E5.9)", () => {
	test("uploading inserts ![[name]] at the cursor; the preview shows it", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page([section({ title: "Notes", markdown: "Map: ", rights: { ...rights, edit: true } })]),
				),
			"POST /api/campaigns/c1/pages/p1/images": () => json({ name: "keep.png" }, 201),
		});
		renderApp("/campaigns/c1/pages/p1");
		await act(() => liveSocket(player.id, { "wiki.lock": { draft: null } }));
		await userEvent.click(await screen.findByRole("button", { name: "Edit Notes" }));
		const editor = await screen.findByRole("region", { name: "Editing Notes" });
		await waitFor(() => expect(editor.querySelector(".cm-content")).not.toBeNull());
		await userEvent.upload(
			within(editor).getByLabelText("Image"),
			new File([new Uint8Array([1])], "keep.png", { type: "image/png" }),
		);
		await waitFor(() =>
			expect(editor.querySelector(".cm-content")?.textContent).toContain("![[keep.png]]"),
		);
		const preview = within(editor).getByRole("region", { name: "Preview" });
		expect(within(preview).getByRole("img", { name: "keep.png" })).toBeTruthy();
	});
});

describe("offline writing (E10.2, E10.5)", () => {
	afterEach(() => localStorage.clear());

	test("an open editor stays usable while reconnecting; the text is kept in the browser", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(
					page([
						section({ title: "Notes", markdown: "saved text", rights: { ...rights, edit: true } }),
					]),
				),
		});
		const first = renderApp("/campaigns/c1/pages/p1");
		const socket = await act(() => liveSocket(player.id, { "wiki.lock": { draft: null } }));
		const main = document.getElementById("main") as HTMLElement;
		await userEvent.click(await screen.findByRole("button", { name: "Edit Notes" }));
		const editor = await screen.findByRole("region", { name: "Editing Notes" });
		await typeMarkdown(editor, "written offline");
		act(() => socket.drop());
		await waitFor(() => expect(main.getAttribute("aria-busy")).toBe("true"));
		// The editor is open, so the page stays usable; saving waits for the connection.
		expect(main.hasAttribute("inert")).toBe(false);
		expect(
			(within(editor).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled,
		).toBe(true);
		first.unmount();
		FakeSocket.instances.splice(0);

		// A reload: the server has no draft (the lock was lost), this browser still has the text.
		renderApp("/campaigns/c1/pages/p1");
		await act(() => liveSocket(player.id, { "wiki.lock": { draft: null } }));
		await userEvent.click(await screen.findByRole("button", { name: "Edit Notes" }));
		const again = await screen.findByRole("region", { name: "Editing Notes" });
		expect(within(again).getByText("Resumed your unsaved draft.")).toBeTruthy();
		await waitFor(() =>
			expect(again.querySelector(".cm-content")?.textContent).toBe("written offline"),
		);
		// Discarding drops this browser's copy too.
		await userEvent.click(within(again).getByRole("button", { name: "Cancel" }));
		expect(Object.keys(localStorage).filter((k) => k.startsWith("arathos:draft:"))).toEqual([]);
	});

	test("other controls wait while reconnecting", async () => {
		fakeApi({
			...signedInAs(player),
			"GET /api/campaigns/c1/pages/p1": () =>
				json(page([section({ title: "Notes", rights: { ...rights, edit: true } })])),
		});
		renderApp("/campaigns/c1/pages/p1");
		const socket = await act(() => liveSocket(player.id));
		await screen.findByRole("button", { name: "Edit Notes" });
		const main = document.getElementById("main") as HTMLElement;
		expect(main.hasAttribute("inert")).toBe(false);
		act(() => socket.drop());
		await waitFor(() => expect(main.hasAttribute("inert")).toBe(true));
	});
});
