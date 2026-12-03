import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type PageView, PROTOCOL_VERSION } from "@arathos/shared";
import { createTestApp, serveTestApp, type TestApp } from "../test-utils.ts";
import { createWorld, type World } from "./test-world.ts";

/**
 * Leak tests (E6.8): one scenario holds a secret for every rule in E6.1–E6.7. Then each
 * player reads everything they can reach (REST, WebSocket events and snapshots) and the
 * logs are searched. A secret's marker, or the id of a page they never could read, must
 * not appear anywhere they can see.
 */

type Person = keyof World["people"];
// The admin is no exception: in no campaign, they read nothing in one (E1.7).
const PLAYERS: Person[] = ["playerA", "playerA2", "playerB", "dmB", "outsider", "admin"];

let t: TestApp;
let w: World;
let server: { url: URL; stop(): Promise<void> };
const sockets = new Map<Person, { socket: WebSocket; messages: string[] }>();

/** Markers no player may see, except those listed as allowed for them. */
const SECRETS = {
	hiddenPage: "MARK-hidden-page-of-dm-a",
	hiddenPageBody: "MARK-section-of-hidden-page",
	revealedUnderHidden: "MARK-revealed-section-under-hidden-page",
	otherPlayersSecret: "MARK-player-a2-private-section",
	homeASecret: "MARK-home-a-secret-on-shared-page",
	sharedWithPlayerA: "MARK-shared-with-player-a",
	laterHidden: "MARK-hidden-after-reveal",
	homeBSecret: "MARK-home-b-secret",
	linkingSecret: "MARK-hidden-section-with-a-link",
	secretTag: "MARK-tag-on-hidden-page",
	secretMetadata: "MARK-metadata-on-hidden-page",
} as const;

const ALLOWED: Partial<Record<Person, string[]>> = {
	playerA: [SECRETS.sharedWithPlayerA],
	playerA2: [SECRETS.otherPlayersSecret],
	dmB: [SECRETS.homeBSecret],
};

/** Ids of pages a viewer never could read: not even their id may reach them. */
const neverReadable = new Map<Person, Set<string>>();
const knownPages: { campaignId: string; pageId: string }[] = [];
const knownSections: { campaignId: string; sectionId: string }[] = [];
let tavern = "";
let secretImage = { page: "", name: "" };

async function connect(who: Person) {
	const url = new URL(`/api/ws?as=${w.id(who)}`, server.url);
	url.protocol = "ws:";
	const socket = new WebSocket(url.toString(), {
		headers: { cookie: w.people[who].cookie, origin: server.url.origin },
	} as unknown as string[]);
	const messages: string[] = [];
	socket.addEventListener("message", (event) => messages.push(String(event.data)));
	await new Promise((resolve) => socket.addEventListener("open", resolve));
	const topics = [w.campaigns.a, w.campaigns.b, w.campaigns.c].map((id) => `campaign:${id}`);
	socket.send(JSON.stringify({ v: PROTOCOL_VERSION, kind: "subscribe", topics }));
	sockets.set(who, { socket, messages });
}

const hide = (who: Person, campaignId: string, kind: "pages" | "sections", id: string) =>
	w
		.api(who)
		.send("PUT", `/campaigns/${campaignId}/${kind}/${id}/visibility`, { visibility: "hidden" });

beforeAll(async () => {
	t = createTestApp();
	server = serveTestApp(t);
	w = await createWorld(t);
	for (const who of PLAYERS) await connect(who);
	const { a, b } = w.campaigns;

	// E6.1: a hidden page of a DM, with a section.
	t.campaigns.updateSettings(a, w.id("dmA"), { newPageVisibility: "hidden" });
	const hiddenPage = await w.createPage("dmA", a, SECRETS.hiddenPage);
	const hiddenBody = t.pages.addSection(a, hiddenPage, w.id("dmA"), {
		title: "Body",
		markdown: SECRETS.hiddenPageBody,
		visibility: "hidden",
	});
	// E6.5: a revealed section on that hidden page.
	t.pages.addSection(a, hiddenPage, w.id("dmA"), {
		title: SECRETS.revealedUnderHidden,
		markdown: SECRETS.revealedUnderHidden,
		visibility: "revealed",
	});
	t.campaigns.updateSettings(a, w.id("dmA"), { newPageVisibility: "revealed" });

	// Another player's secret: a hidden section on a revealed page.
	const notes = await w.createPage("playerA2", a, "Party notes");
	const private2 = t.pages.addSection(a, notes, w.id("playerA2"), {
		title: SECRETS.otherPlayersSecret,
		markdown: SECRETS.otherPlayersSecret,
		visibility: "hidden",
	});

	// E6.3: a hidden section shared with playerA only.
	const letters = await w.createPage("dmA", a, "Letters");
	const letter = t.pages.addSection(a, letters, w.id("dmA"), {
		title: "To player A",
		markdown: SECRETS.sharedWithPlayerA,
		visibility: "hidden",
	});
	await w.api("dmA").send("POST", `/campaigns/${a}/sections/${letter}/shares`, {
		userId: w.id("playerA"),
	});

	// E6.7: a page of A added to B; its hidden section stays with A, B's own with B.
	const atlas = await w.createPage("dmA", a, "Atlas");
	const homeA = t.pages.addSection(a, atlas, w.id("dmA"), {
		title: "A only",
		markdown: SECRETS.homeASecret,
		visibility: "hidden",
	});
	await w.api("dmA").send("POST", `/campaigns/${a}/pages/${atlas}/campaigns`, { campaignId: b });
	const homeB = t.pages.addSection(b, atlas, w.id("dmB"), {
		title: "B only",
		markdown: SECRETS.homeBSecret,
		visibility: "hidden",
	});

	// E5.9: an image used only in a hidden section, and tags and metadata on a hidden page.
	const form = new FormData();
	form.append(
		"file",
		new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7])], "x.png"),
	);
	const uploaded = await t.app.request(`/api/campaigns/${a}/pages/${notes}/images`, {
		method: "POST",
		body: form,
		headers: { cookie: w.people.dmA.cookie, "x-arathos-account": w.id("dmA") },
	});
	secretImage = { page: notes, name: ((await uploaded.json()) as { name: string }).name };
	t.pages.addSection(a, notes, w.id("dmA"), {
		title: "DM map",
		markdown: `![[${secretImage.name}]]`,
		visibility: "hidden",
	});
	await w.api("dmA").send("PATCH", `/campaigns/${a}/pages/${hiddenPage}`, {
		tags: [SECRETS.secretTag],
		metadata: [{ key: "Lair", value: SECRETS.secretMetadata }],
	});

	// E6.1 again: something readable, then hidden.
	const later = await w.createPage("dmA", a, "Rumours");
	const rumour = t.pages.addSection(a, later, w.id("dmA"), {
		title: "Rumour",
		markdown: SECRETS.laterHidden,
		visibility: "hidden",
	});
	await w.api("dmA").send("PUT", `/campaigns/${a}/sections/${rumour}/visibility`, {
		visibility: "revealed",
	});
	await hide("dmA", a, "sections", rumour);

	// E5.8: a revealed section links to a hidden page; a hidden section links to a revealed one.
	t.campaigns.updateSettings(a, w.id("dmA"), { newPageVisibility: "hidden" });
	const vault = await w.createPage("dmA", a, "Vault");
	t.campaigns.updateSettings(a, w.id("dmA"), { newPageVisibility: "revealed" });
	const journal = await w.createPage("playerA2", a, "Journal");
	t.pages.addSection(a, journal, w.id("playerA2"), {
		title: "Rumours",
		markdown: "They whisper of [[Vault]].",
		visibility: "revealed",
	});
	tavern = await w.createPage("playerA", a, "Tavern");
	const plots = await w.createPage("dmA", a, "Plots");
	t.pages.addSection(a, plots, w.id("dmA"), {
		title: "Plot",
		markdown: `${SECRETS.linkingSecret} [[Tavern]]`,
		visibility: "hidden",
	});

	// E9.2: the hidden section is on the display view, through a wiki widget players have.
	const { id: wiki } = t.widgets.add(a, w.id("dmA"), "wiki");
	t.widgets.update(a, w.id("dmA"), wiki, { showOnPlayer: true });
	t.widgets.wikiSend(a, w.id("dmA"), wiki, hiddenBody);
	const { code } = t.sessions.start(a, w.id("dmA"));
	for (const who of ["playerA", "playerA2", "dmB"] as const) t.sessions.join(w.id(who), code);

	for (const pageId of [hiddenPage, notes, letters, atlas, later, vault, journal, tavern, plots]) {
		for (const campaignId of [a, b, w.campaigns.c]) knownPages.push({ campaignId, pageId });
	}
	for (const sectionId of [private2, letter, homeA, homeB, rumour]) {
		for (const campaignId of [a, b]) knownSections.push({ campaignId, sectionId });
	}
	for (const who of PLAYERS) neverReadable.set(who, new Set([hiddenPage, vault]));

	await Bun.sleep(50);
});

afterAll(async () => {
	for (const { socket } of sockets.values()) socket.close();
	await server.stop();
	t.cleanup();
});

/** Everything a person can fetch: every list, page and helper endpoint, as every campaign. */
async function readEverything(who: Person): Promise<string> {
	const api = w.api(who);
	const paths = ["/campaigns"];
	for (const id of Object.values(w.campaigns)) {
		paths.push(`/campaigns/${id}`, `/campaigns/${id}/pages`, `/campaigns/${id}/members`);
		// Every marker starts with MARK, so one search finds any that leak (E5.10).
		paths.push(`/campaigns/${id}/search?q=MARK`, `/campaigns/${id}/search?q=vault`);
		// Widgets and scenes (E8, E9).
		paths.push(`/campaigns/${id}/dashboard`, `/campaigns/${id}/scenes`);
	}
	for (const { campaignId, pageId } of knownPages) {
		const base = `/campaigns/${campaignId}/pages/${pageId}`;
		paths.push(base, `${base}/share-candidates`, `${base}/campaign-choices`);
	}
	for (const { campaignId, sectionId } of knownSections) {
		paths.push(`/campaigns/${campaignId}/sections/${sectionId}/share-candidates`);
	}
	const bodies: string[] = [];
	for (const path of paths) bodies.push(await (await api.get(path)).text());
	return bodies.join("\n");
}

function forbiddenFor(who: Person): string[] {
	const allowed = new Set(ALLOWED[who] ?? []);
	return Object.values(SECRETS).filter((marker) => !allowed.has(marker));
}

describe("no secret reaches a player", () => {
	for (const who of PLAYERS) {
		test(`over REST, as ${who}`, async () => {
			const seen = await readEverything(who);
			for (const marker of forbiddenFor(who)) expect(seen).not.toContain(marker);
			for (const id of neverReadable.get(who) ?? []) expect(seen).not.toContain(id);
		});

		test(`over the WebSocket, as ${who}`, () => {
			const seen = sockets.get(who)?.messages.join("\n") ?? "";
			// Members get their campaigns' snapshots; the admin, in none, gets none (E1.7).
			if (who === "admin") expect(seen).not.toContain("snapshot");
			else expect(seen).toContain("snapshot");
			for (const marker of forbiddenFor(who)) expect(seen).not.toContain(marker);
			for (const id of neverReadable.get(who) ?? []) expect(seen).not.toContain(id);
			expect(seen).not.toContain("notify");
		});
	}

	test("the allowed secrets do reach their readers (the harness can see a leak)", async () => {
		expect(await readEverything("playerA")).toContain(SECRETS.sharedWithPlayerA);
		expect(await readEverything("playerA2")).toContain(SECRETS.otherPlayersSecret);
		expect(await readEverything("dmB")).toContain(SECRETS.homeBSecret);
		const dm = await readEverything("dmA");
		for (const marker of Object.values(SECRETS).filter((m) => m !== SECRETS.homeBSecret)) {
			expect(dm).toContain(marker);
		}
	});

	test("DM events reach DMs: the WebSocket does carry page changes", () => {
		const dmBMessages = sockets.get("dmB")?.messages ?? [];
		expect(dmBMessages.some((m) => m.includes("wiki.page_changed"))).toBe(true);
	});

	test("logs hold no content: no titles, no Markdown", () => {
		const lines = JSON.stringify(t.out.lines);
		const table = JSON.stringify(t.db.$client.query("SELECT * FROM logs").all());
		for (const marker of Object.values(SECRETS)) {
			expect(lines).not.toContain(marker);
			expect(table).not.toContain(marker);
		}
		for (const title of ["Party notes", "Letters", "Atlas", "Rumours"]) {
			expect(lines).not.toContain(title);
		}
	});
});

describe("the view itself", () => {
	test("an image used only in a hidden section is a 404 for players (E5.9)", async () => {
		for (const who of PLAYERS) {
			const response = await t.app.request(
				`/api/campaigns/${w.campaigns.a}/pages/${secretImage.page}/images/${secretImage.name}`,
				{ headers: { cookie: w.people[who].cookie, "x-arathos-account": w.id(who) } },
			);
			expect(response.status).toBe(404);
		}
		const dm = await t.app.request(
			`/api/campaigns/${w.campaigns.a}/pages/${secretImage.page}/images/${secretImage.name}`,
			{ headers: { cookie: w.people.dmA.cookie, "x-arathos-account": w.id("dmA") } },
		);
		expect(dm.status).toBe(200);
	});

	test("creating a page with a hidden page's title works, so nothing is revealed (ADR 0023)", async () => {
		const response = await w.api("playerA2").send("POST", `/campaigns/${w.campaigns.a}/pages`, {
			title: SECRETS.hiddenPage,
		});
		expect(response.status).toBe(201);
		const page = (await response.json()) as { id: string };
		for (const id of neverReadable.get("playerA2") ?? []) expect(page.id).not.toBe(id);
	});

	test("backlinks come only from sections the viewer can read (E5.8)", async () => {
		const backlinks = async (who: Person) =>
			(
				(await (
					await w.api(who).get(`/campaigns/${w.campaigns.a}/pages/${tavern}`)
				).json()) as PageView
			).backlinks;
		expect(await backlinks("playerA")).toEqual([]);
		expect((await backlinks("dmA")).map((b) => b.title)).toEqual(["Plots"]);
	});

	test("a hidden section's DM of another campaign sees the page but not A's secrets (E6.7)", async () => {
		const atlas = knownPages.find((p) => p.campaignId === w.campaigns.b)?.pageId;
		const views = await Promise.all(
			knownPages
				.filter((p) => p.campaignId === w.campaigns.b)
				.map(async (p) => w.api("dmB").get(`/campaigns/${p.campaignId}/pages/${p.pageId}`)),
		);
		const readable = views.filter((r) => r.status === 200);
		expect(readable).toHaveLength(1);
		const view = (await readable[0]?.json()) as PageView;
		expect(view.title).toBe("Atlas");
		expect(view.sections.map((s) => s.title)).toEqual(["", "B only"]);
		expect(atlas).toBeDefined();
	});
});
