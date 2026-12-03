/**
 * The seeded table: a fresh instance with people, campaigns, pages and widgets, created
 * through the public API as the app's users would (ADR 0034). `bun run dev` starts from it
 * every time; the end-to-end tests use it too.
 *
 * It covers every wiki use case of the MVP (E3, E5, E6), so each can be tried right after
 * signing in. `docs/seeded-data.md` lists what is where and who sees what.
 */
import { deflateSync } from "node:zlib";

/** People and passwords to sign in with. */
export const PEOPLE = {
	admin: { username: "admin", password: "admin-password" },
	dm: { username: "dara", password: "dara-password" },
	mira: { username: "mira", password: "mira-password" },
	tor: { username: "tor", password: "tor-password" },
	sol: { username: "sol", password: "sol-password" },
	wren: { username: "wren", password: "wren-password" },
} as const;
type Person = keyof typeof PEOPLE;

export const SEEDED = {
	campaign: "Ashfall",
	otherCampaign: "Brightwater",
	page: "Mill",
	section: "Wheel",
	secretPage: "Vault",
	secretSection: "Hoard",
	sharedPage: "The Ferryman",
};

/** One account's cookies and id, for calling the API like its browser would. */
class Client {
	private cookies = new Map<string, string>();
	userId = "";
	constructor(private readonly base: string) {}

	async call<T>(method: string, path: string, body?: unknown): Promise<T> {
		return this.request<T>(method, path, {
			headers: { "content-type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
	}

	/** Uploads an image to a page (E5.9) and returns the name to embed it with. */
	async upload(campaignId: string, pageId: string, name: string, bytes: Uint8Array<ArrayBuffer>) {
		const form = new FormData();
		form.append("file", new File([bytes], name, { type: "image/png" }));
		const { name: stored } = await this.request<{ name: string }>(
			"POST",
			`/campaigns/${campaignId}/pages/${pageId}/images`,
			{ body: form },
		);
		return stored;
	}

	private async request<T>(method: string, path: string, init: RequestInit): Promise<T> {
		const response = await fetch(`${this.base}/api${path}`, {
			...init,
			method,
			headers: {
				...(init.headers as Record<string, string> | undefined),
				cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
				...(this.userId === "" ? {} : { "x-arathos-account": this.userId }),
			},
		});
		for (const header of response.headers.getSetCookie()) {
			const [pair = ""] = header.split(";");
			const at = pair.indexOf("=");
			this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
		}
		if (!response.ok) throw new Error(`${method} ${path}: ${response.status}`);
		return (response.status === 204 ? undefined : await response.json()) as T;
	}

	async signIn(person: { username: string; password: string }): Promise<void> {
		const { user } = await this.call<{ user: { id: string } }>("POST", "/auth/sign-in", person);
		this.userId = user.id;
	}
}

/** A page's sections, written by one person, through one campaign. */
class Wiki {
	constructor(
		private readonly as: Client,
		readonly campaignId: string,
	) {}

	async page(title: string, header?: string): Promise<string> {
		const { id } = await this.as.call<{ id: string }>(
			"POST",
			`/campaigns/${this.campaignId}/pages`,
			{
				title,
			},
		);
		if (header !== undefined) {
			const page = await this.as.call<{
				sections: { id: string; kind: string; version: number }[];
			}>("GET", `/campaigns/${this.campaignId}/pages/${id}`);
			const head = page.sections.find((s) => s.kind === "header");
			if (head !== undefined) {
				await this.as.call("PUT", `/campaigns/${this.campaignId}/sections/${head.id}`, {
					title: "",
					markdown: header,
					version: head.version,
				});
			}
		}
		return id;
	}

	section(pageId: string, title: string, markdown: string, hidden = false): Promise<string> {
		return this.as
			.call<{ id: string }>("POST", `/campaigns/${this.campaignId}/pages/${pageId}/sections`, {
				title,
				markdown,
				visibility: hidden ? "hidden" : "revealed",
			})
			.then(({ id }) => id);
	}

	hide(kind: "pages" | "sections", id: string) {
		return this.as.call("PUT", `/campaigns/${this.campaignId}/${kind}/${id}/visibility`, {
			visibility: "hidden",
		});
	}

	share(kind: "pages" | "sections", id: string, userId: string) {
		return this.as.call("POST", `/campaigns/${this.campaignId}/${kind}/${id}/shares`, { userId });
	}

	details(pageId: string, details: object) {
		return this.as.call("PATCH", `/campaigns/${this.campaignId}/pages/${pageId}`, details);
	}

	upload(pageId: string, name: string, color: [number, number, number]) {
		return this.as.upload(this.campaignId, pageId, name, placeholderPng(color));
	}
}

/** Creates the seeded table through the public API, as the app's users would. */
export async function seed(base: string): Promise<void> {
	// --- People (E2): the admin invites everyone else. -------------------------------------
	const admin = new Client(base);
	await admin.signIn(PEOPLE.admin);
	const ids: Partial<Record<Person, string>> = { admin: admin.userId };
	const clients: Partial<Record<Person, Client>> = { admin };
	for (const who of ["dm", "mira", "tor", "sol", "wren"] as const) {
		const { token } = await admin.call<{ token: string }>("POST", "/admin/invites");
		const client = new Client(base);
		const { user } = await client.call<{ user: { id: string } }>(
			"POST",
			`/invites/${token}/accept`,
			PEOPLE[who],
		);
		ids[who] = user.id;
		const signedIn = new Client(base);
		await signedIn.signIn(PEOPLE[who]);
		clients[who] = signedIn;
	}
	const id = (who: Person) => ids[who] ?? "";
	const as = (who: Person) => clients[who] as Client;

	// --- Campaigns (E3) ----------------------------------------------------------------------
	// Ashfall: dara and sol run it (E3.4), mira and tor play.
	const { id: ashfall } = await as("dm").call<{ id: string }>("POST", "/campaigns", {
		name: SEEDED.campaign,
	});
	for (const who of ["mira", "tor", "sol"] as const) {
		await as("dm").call("POST", `/campaigns/${ashfall}/members`, { userId: id(who) });
	}
	await as("dm").call("PATCH", `/campaigns/${ashfall}/members/${id("sol")}`, { role: "dm" });
	// Brightwater: tor runs it; mira and wren play. New pages start hidden there (E3.2).
	const { id: brightwater } = await as("tor").call<{ id: string }>("POST", "/campaigns", {
		name: SEEDED.otherCampaign,
	});
	for (const who of ["mira", "wren"] as const) {
		await as("tor").call("POST", `/campaigns/${brightwater}/members`, { userId: id(who) });
	}

	const dara = new Wiki(as("dm"), ashfall);
	const mira = new Wiki(as("mira"), ashfall);
	const tor = new Wiki(as("tor"), ashfall);
	const torBw = new Wiki(as("tor"), brightwater);
	const miraBw = new Wiki(as("mira"), brightwater);

	// --- Ashfall's wiki ------------------------------------------------------------------------
	// Mill: details, a header with links, an embedded map, ordered sections (E5.1–E5.5, E5.8, E5.9).
	const mill = await dara.page(
		SEEDED.page,
		"An old **watermill** on the Ash. The miller keeps the [[Vault]] key; [[Mira Ashwood]] grew up nearby. The [[Old Road]] leads north.",
	);
	await dara.section(mill, SEEDED.section, "The wheel turns slowly.");
	const map = await dara.upload(mill, "mill-map.png", [96, 128, 160]);
	const portrait = await dara.upload(mill, "mill.png", [140, 110, 80]);
	await dara.section(mill, "Map", `The mill and the ford.\n\n![[${map}]]`);
	await dara.details(mill, {
		tags: ["location", "village"],
		metadata: [
			{ key: "Region", value: "Ash Vale" },
			{ key: "Owner", value: "Old Hendry" },
		],
		thumbnail: portrait,
	});
	// A hidden section shared with one player only (E6.1, E6.3).
	const debt = await dara.section(
		mill,
		"Miller's debt",
		"Hendry owes the Ferryman more than he can pay. Only Mira has heard the rumour.",
		true,
	);
	await dara.share("sections", debt, id("mira"));

	// Vault: a hidden page (E6.1). Its revealed section stays limited by the page (E6.5).
	const vault = await dara.page(SEEDED.secretPage);
	await dara.hide("pages", vault);
	await dara.section(vault, "Door", "An iron door behind the millstones.");
	await dara.section(vault, SEEDED.secretSection, "Gold under the floor.", true);

	// Characters: players own their pages; a hidden section reaches its owner and the DMs.
	const character = await mira.page("Mira Ashwood", "A ranger from the hills above the [[Mill]].");
	const face = await mira.upload(character, "mira.png", [70, 120, 90]);
	await mira.details(character, {
		tags: ["pc"],
		metadata: [{ key: "Class", value: "Ranger" }],
		thumbnail: face,
	});
	await mira.section(character, "Background", "Raised by the miller after the flood.");
	await mira.section(character, "Secret", "She owes the miller a great deal of money.", true);
	const torvin = await tor.page("Torvin", "A dwarf smith. Travels with [[Mira Ashwood]].");
	await tor.details(torvin, { tags: ["pc"], metadata: [{ key: "Class", value: "Fighter" }] });
	await tor.section(torvin, "Oath", "Sworn to find the [[Vault]] before anyone else.");

	// Session log: several sections in order, for reordering and search (E5.4, E5.10).
	const log = await dara.page("Session log");
	await dara.details(log, { tags: ["notes"] });
	await dara.section(log, "Session 1", "The party met at the [[Mill]] in the rain.");
	await dara.section(log, "Session 2", "Torvin found scratch marks near the millstones.");
	await dara.section(log, "Session 3", "Next time: the ford, and the Ferryman's toll.");

	// --- One page, two campaigns (E5.12, E5.13, E6.7) --------------------------------------
	const ferryman = await dara.page(
		SEEDED.sharedPage,
		"He carries travellers between Ashfall and Brightwater.",
	);
	await dara.details(ferryman, { tags: ["npc"] });
	await dara.section(ferryman, "Appearance", "Grey cloak, lantern on a pole.");
	// Hidden in Ashfall: Ashfall's DMs read it, Brightwater's DM never does.
	await dara.section(ferryman, "True name", "He is the miller's lost brother.", true);
	await as("dm").call("POST", `/campaigns/${ashfall}/pages/${ferryman}/campaigns`, {
		campaignId: brightwater,
	});
	// Hidden in Brightwater: tor reads it, Ashfall's DMs never do.
	await torBw.section(ferryman, "Toll", "He takes a silver coin and a secret.", true);

	// --- Brightwater's wiki ------------------------------------------------------------------
	const harbour = await torBw.page("Harbour", "Ships unload here at dawn. See [[The Ferryman]].");
	await torBw.section(harbour, "Docks", "Ships from the south unload here at dawn.");
	await as("tor").call("PATCH", `/campaigns/${brightwater}/settings`, {
		newPageVisibility: "hidden",
	});
	// A DM's new page starts hidden by the campaign's setting; shared with one player (E3.2, E6.3).
	const cove = await torBw.page("Smugglers' Cove");
	await torBw.section(cove, "Entrance", "A sea cave below the lighthouse.");
	await torBw.share("pages", cove, id("mira"));
	// A player's own page, hidden by her: only mira and Brightwater's DM read it (E5.13).
	const letters = await miraBw.page("Mira's letters");
	await miraBw.hide("pages", letters);
	await miraBw.section(letters, "To Hendry", "I will pay you back after the harvest.");

	// --- Widgets and a scene (E8, E9) ----------------------------------------------------------
	for (const type of ["room-code", "wiki", "party", "combat-tracker"]) {
		const { id: widget } = await as("dm").call<{ id: string }>(
			"POST",
			`/campaigns/${ashfall}/widgets`,
			{ type },
		);
		if (type !== "room-code") {
			await as("dm").call("PATCH", `/campaigns/${ashfall}/widgets/${widget}`, {
				showOnPlayer: true,
			});
		}
	}
	await as("dm").call("POST", `/campaigns/${ashfall}/scenes`, { name: "Arrival" });
}

// --- Placeholder images ---------------------------------------------------------------------

/**
 * A plain one-colour 48×48 PNG: a placeholder until real art exists (E11.7), drawn here so
 * the seed needs no image files.
 */
export function placeholderPng([r, g, b]: [number, number, number]): Uint8Array<ArrayBuffer> {
	const size = 48;
	const row = new Uint8Array(1 + size * 3);
	for (let x = 0; x < size; x++) row.set([r, g, b], 1 + x * 3);
	const raw = new Uint8Array(row.length * size);
	for (let y = 0; y < size; y++) raw.set(row, y * row.length);
	const header = new Uint8Array(13);
	const view = new DataView(header.buffer);
	view.setUint32(0, size);
	view.setUint32(4, size);
	header.set([8, 2, 0, 0, 0], 8); // 8-bit, RGB, default compression, filter and interlace
	return concat([
		new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", header),
		chunk("IDAT", deflateSync(raw)),
		chunk("IEND", new Uint8Array()),
	]);
}

function chunk(type: string, data: Uint8Array): Uint8Array {
	const typed = concat([new TextEncoder().encode(type), data]);
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length);
	out.set(typed, 4);
	view.setUint32(8 + data.length, crc32(typed));
	return out;
}

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}
