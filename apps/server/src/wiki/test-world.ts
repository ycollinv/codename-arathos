import { createUser, jsonRequest, signIn, type TestApp } from "../test-utils.ts";

function adminId(t: TestApp): string {
	const admin = t.db.query.users.findFirst({ where: (u, { eq }) => eq(u.isAdmin, true) }).sync();
	if (admin === undefined) throw new Error("no admin");
	return admin.id;
}

/**
 * A small instance for wiki tests (ADR 0020):
 *
 * - Campaign A: `dmA` (DM), `playerA`, `playerA2`, and `dmB` as a player.
 * - Campaign B: `dmB` (DM), `playerB`.
 * - Campaign C: `outsider` (DM), in no other campaign.
 * - `admin`: the instance admin, in no campaign (E1.7).
 */
export async function createWorld(t: TestApp) {
	const people = {
		dmA: await createUser(t, "dm-a"),
		dmB: await createUser(t, "dm-b"),
		playerA: await createUser(t, "player-a"),
		playerA2: await createUser(t, "player-a2"),
		playerB: await createUser(t, "player-b"),
		outsider: await createUser(t, "outsider"),
		admin: {
			cookie: await signIn(t, "admin", "admin-password"),
			user: { id: adminId(t) },
		},
	};
	const a = t.campaigns.create(people.dmA.user.id, "Ashfall").id;
	const b = t.campaigns.create(people.dmB.user.id, "Brightwater").id;
	const c = t.campaigns.create(people.outsider.user.id, "Cinderhold").id;
	for (const who of [people.playerA, people.playerA2, people.dmB]) {
		t.members.add(a, people.dmA.user.id, who.user.id);
	}
	t.members.add(b, people.dmB.user.id, people.playerB.user.id);

	type Person = keyof typeof people;
	const api = (who: Person) => ({
		get: (path: string) =>
			t.app.request(`/api${path}`, jsonRequest("GET", undefined, people[who].cookie)),
		send: (method: string, path: string, body?: unknown) =>
			t.app.request(`/api${path}`, jsonRequest(method, body, people[who].cookie)),
	});
	const createPage = async (who: Person, campaignId: string, title: string) => {
		const response = await api(who).send("POST", `/campaigns/${campaignId}/pages`, { title });
		if (response.status !== 201) throw new Error(`create failed: ${response.status}`);
		return ((await response.json()) as { id: string }).id;
	};
	return {
		people,
		campaigns: { a, b, c },
		api,
		createPage,
		id: (who: Person) => people[who].user.id,
	};
}

export type World = Awaited<ReturnType<typeof createWorld>>;
