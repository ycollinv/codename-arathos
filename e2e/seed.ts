/** People and passwords the end-to-end tests sign in with. */
export const PEOPLE = {
	admin: { username: "admin", password: "admin-password" },
	dm: { username: "dara", password: "dara-password" },
	mira: { username: "mira", password: "mira-password" },
	tor: { username: "tor", password: "tor-password" },
} as const;

export const SEEDED = {
	campaign: "Ashfall",
	page: "Mill",
	section: "Wheel",
	secretPage: "Vault",
	secretSection: "Hoard",
};

/** One account's cookies and id, for calling the API like its browser would. */
class Client {
	private cookies = new Map<string, string>();
	userId = "";
	constructor(private readonly base: string) {}

	async call<T>(method: string, path: string, body?: unknown): Promise<T> {
		const response = await fetch(`${this.base}/api${path}`, {
			method,
			headers: {
				"content-type": "application/json",
				cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
				...(this.userId === "" ? {} : { "x-arathos-account": this.userId }),
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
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

/** Creates the seeded table through the public API, as the app's users would. */
export async function seed(base: string): Promise<void> {
	const admin = new Client(base);
	await admin.signIn(PEOPLE.admin);
	const ids: Record<string, string> = {};
	for (const who of ["dm", "mira", "tor"] as const) {
		const { token } = await admin.call<{ token: string }>("POST", "/admin/invites");
		const client = new Client(base);
		const { user } = await client.call<{ user: { id: string } }>(
			"POST",
			`/invites/${token}/accept`,
			PEOPLE[who],
		);
		ids[who] = user.id;
	}
	const dm = new Client(base);
	await dm.signIn(PEOPLE.dm);
	const { id: campaignId } = await dm.call<{ id: string }>("POST", "/campaigns", {
		name: SEEDED.campaign,
	});
	for (const who of ["mira", "tor"]) {
		await dm.call("POST", `/campaigns/${campaignId}/members`, { userId: ids[who] });
	}
	const page = await dm.call<{ id: string }>("POST", `/campaigns/${campaignId}/pages`, {
		title: SEEDED.page,
	});
	await dm.call("POST", `/campaigns/${campaignId}/pages/${page.id}/sections`, {
		title: SEEDED.section,
		markdown: "The wheel turns slowly.",
		visibility: "revealed",
	});
	const secret = await dm.call<{ id: string }>("POST", `/campaigns/${campaignId}/pages`, {
		title: SEEDED.secretPage,
	});
	await dm.call("PUT", `/campaigns/${campaignId}/pages/${secret.id}/visibility`, {
		visibility: "hidden",
	});
	await dm.call("POST", `/campaigns/${campaignId}/pages/${secret.id}/sections`, {
		title: SEEDED.secretSection,
		markdown: "Gold under the floor.",
		visibility: "hidden",
	});
	for (const type of ["room-code", "wiki", "party", "combat-tracker"]) {
		const { id } = await dm.call<{ id: string }>("POST", `/campaigns/${campaignId}/widgets`, {
			type,
		});
		if (type !== "room-code") {
			await dm.call("PATCH", `/campaigns/${campaignId}/widgets/${id}`, { showOnPlayer: true });
		}
	}
}
