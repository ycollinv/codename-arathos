import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	type CampaignSummary,
	campaignSettingsSchema,
	campaignSummarySchema,
	errorResponseSchema,
	listCampaignsResponseSchema,
} from "@arathos/shared";
import { memberships } from "../db/schema.ts";
import {
	adminCookie,
	createTestApp,
	createUser,
	jsonRequest,
	type TestApp,
} from "../test-utils.ts";

let t: TestApp;
beforeEach(() => {
	t = createTestApp();
});
afterEach(() => t.cleanup());

const request = (path: string, init?: RequestInit) => t.app.request(path, init);

async function expectError(response: Response, status: number, code: string) {
	expect(response.status).toBe(status);
	expect(errorResponseSchema.parse(await response.json()).error.code).toBe(code as never);
}

async function create(cookie: string, name: string): Promise<CampaignSummary> {
	const response = await request("/api/campaigns", jsonRequest("POST", { name }, cookie));
	expect(response.status).toBe(201);
	return campaignSummarySchema.parse(await response.json());
}

async function list(cookie: string) {
	const response = await request("/api/campaigns", jsonRequest("GET", undefined, cookie));
	return listCampaignsResponseSchema.parse(await response.json()).campaigns;
}

describe("creating campaigns", () => {
	test("needs only a name; the creator is its first DM and only member", async () => {
		const { cookie, user } = await createUser(t, "mira");
		const campaign = await create(cookie, "  The Sunken Crown  ");
		expect(campaign).toMatchObject({ name: "The Sunken Crown", role: "dm", live: false });
		expect(t.db.select().from(memberships).all()).toEqual([
			expect.objectContaining({ campaignId: campaign.id, userId: user.id, role: "dm" }),
		]);
	});

	test("names are 1–80 characters of any text, and may repeat", async () => {
		const { cookie } = await createUser(t, "mira");
		await create(cookie, "Été à Montréal — 1re partie");
		await create(cookie, "Été à Montréal — 1re partie");
		for (const name of ["", "   ", "x".repeat(81)]) {
			await expectError(
				await request("/api/campaigns", jsonRequest("POST", { name }, cookie)),
				400,
				"common.validation_failed",
			);
		}
	});

	test("needs a signed-in user", async () => {
		await expectError(
			await request("/api/campaigns", jsonRequest("POST", { name: "x" })),
			401,
			"auth.unauthenticated",
		);
		await expectError(await request("/api/campaigns"), 401, "auth.unauthenticated");
	});
});

describe("my campaigns", () => {
	test("lists only my campaigns, alphabetically, with my role", async () => {
		const mira = await createUser(t, "mira");
		const rook = await createUser(t, "rook");
		await create(mira.cookie, "Zeta");
		await create(mira.cookie, "alpha");
		await create(rook.cookie, "Rook's secret game");
		expect((await list(mira.cookie)).map((c) => [c.name, c.role])).toEqual([
			["alpha", "dm"],
			["Zeta", "dm"],
		]);
		expect((await list(rook.cookie)).map((c) => c.name)).toEqual(["Rook's secret game"]);
	});

	test("is empty for someone in no campaign", async () => {
		const { cookie } = await createUser(t, "mira");
		expect(await list(cookie)).toEqual([]);
	});

	test("a campaign answers its members and is a 404 for everyone else, the admin included", async () => {
		const mira = await createUser(t, "mira");
		const rook = await createUser(t, "rook");
		const campaign = await create(mira.cookie, "Hidden");
		const get = (cookie: string) =>
			request(`/api/campaigns/${campaign.id}`, jsonRequest("GET", undefined, cookie));
		expect(campaignSummarySchema.parse(await (await get(mira.cookie)).json()).name).toBe("Hidden");
		await expectError(await get(rook.cookie), 404, "common.not_found");
		await expectError(await get(await adminCookie(t)), 404, "common.not_found");
		await expectError(
			await request("/api/campaigns/does-not-exist", jsonRequest("GET", undefined, mira.cookie)),
			404,
			"common.not_found",
		);
	});
});

describe("settings", () => {
	test("a DM reads and changes the name and where new DM pages start", async () => {
		const { cookie } = await createUser(t, "mira");
		const campaign = await create(cookie, "Old name");
		const path = `/api/campaigns/${campaign.id}/settings`;
		expect(
			campaignSettingsSchema.parse(
				await (await request(path, jsonRequest("GET", undefined, cookie))).json(),
			),
		).toEqual({
			name: "Old name",
			newPageVisibility: "revealed",
		});

		const response = await request(
			path,
			jsonRequest("PATCH", { name: "New name", newPageVisibility: "hidden" }, cookie),
		);
		expect(await response.json()).toEqual({ name: "New name", newPageVisibility: "hidden" });
		expect((await list(cookie))[0]?.name).toBe("New name");
		expect(t.out.lines.some((l) => l["event"] === "campaign.settings_changed")).toBe(true);
		expect(JSON.stringify(t.out.lines)).not.toContain("New name");
	});

	test("players and strangers get a 404, even with a bad body", async () => {
		const mira = await createUser(t, "mira");
		const rook = await createUser(t, "rook");
		const campaign = await create(mira.cookie, "Game");
		t.db
			.insert(memberships)
			.values({ campaignId: campaign.id, userId: rook.user.id, role: "player", createdAt: 1 })
			.run();
		const path = `/api/campaigns/${campaign.id}/settings`;
		await expectError(
			await request(path, jsonRequest("GET", undefined, rook.cookie)),
			404,
			"common.not_found",
		);
		await expectError(
			await request(path, jsonRequest("PATCH", { name: "x" }, rook.cookie)),
			404,
			"common.not_found",
		);
		await expectError(
			await request(path, jsonRequest("PATCH", "not json", rook.cookie)),
			404,
			"common.not_found",
		);
		await expectError(
			await request(path, jsonRequest("GET", undefined, await adminCookie(t))),
			404,
			"common.not_found",
		);
	});

	test("rejects empty or invalid changes", async () => {
		const { cookie } = await createUser(t, "mira");
		const campaign = await create(cookie, "Game");
		const path = `/api/campaigns/${campaign.id}/settings`;
		for (const body of [{}, { name: "" }, { newPageVisibility: "secret" }]) {
			await expectError(
				await request(path, jsonRequest("PATCH", body, cookie)),
				400,
				"common.validation_failed",
			);
		}
	});
});
