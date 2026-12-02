import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	accountSearchResponseSchema,
	errorResponseSchema,
	listCampaignsResponseSchema,
	listMembersResponseSchema,
} from "@arathos/shared";
import { eq } from "drizzle-orm";
import { memberships, users } from "../db/schema.ts";
import {
	adminCookie,
	createTestApp,
	createUser,
	jsonRequest,
	type TestApp,
} from "../test-utils.ts";

let t: TestApp;
let dm: Awaited<ReturnType<typeof createUser>>;
let campaignId: string;
beforeEach(async () => {
	t = createTestApp();
	dm = await createUser(t, "dungeonmaster");
	campaignId = t.campaigns.create(dm.user.id, "Sunken Crown").id;
});
afterEach(() => t.cleanup());

const request = (path: string, init?: RequestInit) => t.app.request(path, init);
const base = () => `/api/campaigns/${campaignId}`;

async function expectError(response: Response, status: number, code: string) {
	expect(response.status).toBe(status);
	expect(errorResponseSchema.parse(await response.json()).error.code).toBe(code as never);
}

async function members(cookie: string) {
	const response = await request(`${base()}/members`, jsonRequest("GET", undefined, cookie));
	return listMembersResponseSchema.parse(await response.json()).members;
}

const add = (userId: string, cookie = dm.cookie) =>
	request(`${base()}/members`, jsonRequest("POST", { userId }, cookie));
const setRole = (userId: string, role: string, cookie = dm.cookie) =>
	request(`${base()}/members/${userId}`, jsonRequest("PATCH", { role }, cookie));
const remove = (userId: string, cookie = dm.cookie) =>
	request(`${base()}/members/${userId}`, jsonRequest("DELETE", undefined, cookie));

describe("finding accounts to add", () => {
	const search = async (q: string, cookie = dm.cookie) => {
		const response = await request(
			`${base()}/account-search?q=${encodeURIComponent(q)}`,
			jsonRequest("GET", undefined, cookie),
		);
		return accountSearchResponseSchema.parse(await response.json()).accounts.map((a) => a.username);
	};

	test("matches the start of usernames, ignoring case; members and disabled accounts aren't offered", async () => {
		await createUser(t, "Mira");
		await createUser(t, "miriam");
		const disabled = await createUser(t, "mike");
		await createUser(t, "rook");
		t.db.update(users).set({ disabledAt: 1 }).where(eq(users.id, disabled.user.id)).run();

		expect(await search("MI")).toEqual(["Mira", "miriam"]);
		expect(await search("dungeon")).toEqual([]);
		expect(await search("")).toEqual([]);
		expect(await search("%")).toEqual([]);
	});

	test("returns at most 10 accounts", async () => {
		for (let i = 0; i < 12; i++) await createUser(t, `player${String(i).padStart(2, "0")}`);
		expect(await search("player")).toHaveLength(10);
	});

	test("is for DMs only", async () => {
		const player = await createUser(t, "mira");
		await add(player.user.id);
		const response = await request(
			`${base()}/account-search?q=m`,
			jsonRequest("GET", undefined, player.cookie),
		);
		await expectError(response, 404, "common.not_found");
	});
});

describe("adding members", () => {
	test("makes the account a player at once; the campaign appears on their home page", async () => {
		const mira = await createUser(t, "mira");
		const response = await add(mira.user.id);
		expect(response.status).toBe(201);
		expect(await response.json()).toEqual({
			userId: mira.user.id,
			username: "mira",
			role: "player",
		});

		const home = listCampaignsResponseSchema.parse(
			await (await request("/api/campaigns", jsonRequest("GET", undefined, mira.cookie))).json(),
		);
		expect(home.campaigns.map((c) => [c.name, c.role])).toEqual([["Sunken Crown", "player"]]);
	});

	test("refuses existing members, unknown and disabled accounts", async () => {
		const mira = await createUser(t, "mira");
		await add(mira.user.id);
		await expectError(await add(mira.user.id), 409, "campaign.already_member");
		await expectError(await add("nobody"), 404, "common.not_found");
		const rook = await createUser(t, "rook");
		t.db.update(users).set({ disabledAt: 1 }).where(eq(users.id, rook.user.id)).run();
		await expectError(await add(rook.user.id), 404, "common.not_found");
	});

	test("only DMs add; there is no other way in", async () => {
		const mira = await createUser(t, "mira");
		const rook = await createUser(t, "rook");
		await add(mira.user.id);
		await expectError(await add(rook.user.id, mira.cookie), 404, "common.not_found");
		await expectError(await add(rook.user.id, rook.cookie), 404, "common.not_found");
		await expectError(await add(rook.user.id, await adminCookie(t)), 404, "common.not_found");
		await expectError(
			await request(`${base()}/join`, jsonRequest("POST", {}, rook.cookie)),
			404,
			"common.not_found",
		);
	});

	test("the admin account can be added like anyone", async () => {
		await adminCookie(t);
		const admin = t.db.select().from(users).where(eq(users.isAdmin, true)).get();
		expect((await add(admin?.id ?? "")).status).toBe(201);
	});
});

describe("seeing members", () => {
	test("every member sees each member and their role, by name", async () => {
		const mira = await createUser(t, "mira");
		await add(mira.user.id);
		expect(await members(mira.cookie)).toEqual([
			{ userId: dm.user.id, username: "dungeonmaster", role: "dm" },
			{ userId: mira.user.id, username: "mira", role: "player" },
		]);
	});

	test("non-members get a 404", async () => {
		const rook = await createUser(t, "rook");
		await expectError(
			await request(`${base()}/members`, jsonRequest("GET", undefined, rook.cookie)),
			404,
			"common.not_found",
		);
	});
});

describe("roles", () => {
	test("any DM promotes a member and demotes another DM", async () => {
		const mira = await createUser(t, "mira");
		await add(mira.user.id);
		expect((await setRole(mira.user.id, "dm")).status).toBe(204);
		expect((await members(dm.cookie)).find((m) => m.userId === mira.user.id)?.role).toBe("dm");

		// The new DM can now demote the original one.
		expect((await setRole(dm.user.id, "player", mira.cookie)).status).toBe(204);
		expect((await members(mira.cookie)).find((m) => m.userId === dm.user.id)?.role).toBe("player");
		expect(t.out.lines.some((l) => l["event"] === "campaign.role_changed")).toBe(true);
	});

	test("setting the same role again changes nothing", async () => {
		const mira = await createUser(t, "mira");
		await add(mira.user.id);
		expect((await setRole(mira.user.id, "player")).status).toBe(204);
	});

	test("a DM can't change their own role, so a DM always remains", async () => {
		await expectError(await setRole(dm.user.id, "player"), 409, "campaign.cannot_change_own_role");
	});

	test("players can't change roles; bad roles are refused", async () => {
		const mira = await createUser(t, "mira");
		await add(mira.user.id);
		await expectError(await setRole(dm.user.id, "player", mira.cookie), 404, "common.not_found");
		await expectError(await setRole(mira.user.id, "owner"), 400, "common.validation_failed");
		await expectError(await setRole("nobody", "dm"), 404, "common.not_found");
	});
});

describe("removing members", () => {
	test("ends access at once: the campaign is a 404 for them", async () => {
		const mira = await createUser(t, "mira");
		await add(mira.user.id);
		expect((await remove(mira.user.id)).status).toBe(204);
		await expectError(
			await request(base(), jsonRequest("GET", undefined, mira.cookie)),
			404,
			"common.not_found",
		);
		const home = listCampaignsResponseSchema.parse(
			await (await request("/api/campaigns", jsonRequest("GET", undefined, mira.cookie))).json(),
		);
		expect(home.campaigns).toEqual([]);
	});

	test("a DM can remove another DM", async () => {
		const mira = await createUser(t, "mira");
		await add(mira.user.id);
		await setRole(mira.user.id, "dm");
		expect((await remove(mira.user.id)).status).toBe(204);
	});

	test("nobody leaves on their own; players can't remove anyone", async () => {
		const mira = await createUser(t, "mira");
		await add(mira.user.id);
		await expectError(await remove(dm.user.id), 409, "campaign.cannot_remove_self");
		await expectError(await remove(mira.user.id, mira.cookie), 404, "common.not_found");
		await expectError(await remove(dm.user.id, mira.cookie), 404, "common.not_found");
		await expectError(await remove("nobody"), 404, "common.not_found");
	});
});
