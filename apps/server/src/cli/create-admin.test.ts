import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { verifyPassword } from "../auth/crypto.ts";
import { openDatabase } from "../db/client.ts";
import { MIGRATIONS_FOLDER, tempDir } from "../test-utils.ts";
import { createAdmin } from "./create-admin-command.ts";

let dir: ReturnType<typeof tempDir>;
let env: Record<string, string>;
beforeEach(() => {
	dir = tempDir();
	env = { DATA_DIR: join(dir.path, "data") };
});
afterEach(() => dir.cleanup());

const answers = (...values: (string | null)[]) => {
	const queue = [...values];
	return () => queue.shift() ?? null;
};

function admins() {
	const db = openDatabase(join(env["DATA_DIR"] ?? "", "arathos.db"));
	const all = db.query.users.findMany().sync();
	db.$client.close();
	return all;
}

describe("create-admin", () => {
	test("asks for the password twice and creates the admin", async () => {
		const result = await createAdmin(
			["Yannik"],
			env,
			answers("long-password", "long-password"),
			MIGRATIONS_FOLDER,
		);
		expect(result).toEqual({ code: 0, message: "Admin Yannik created." });
		const [admin] = admins();
		expect(admin?.isAdmin).toBe(true);
		expect(await verifyPassword("long-password", admin?.passwordHash ?? "")).toBe(true);
	});

	test("takes the password from ADMIN_PASSWORD without asking", async () => {
		const result = await createAdmin(
			["Yannik"],
			{ ...env, ADMIN_PASSWORD: "from-the-env-1" },
			() => {
				throw new Error("should not ask");
			},
			MIGRATIONS_FOLDER,
		);
		expect(result.code).toBe(0);
	});

	test("changes nothing when an admin exists", async () => {
		await createAdmin(
			["Yannik"],
			env,
			answers("long-password", "long-password"),
			MIGRATIONS_FOLDER,
		);
		const result = await createAdmin(
			["Other"],
			env,
			answers("other-password", "other-password"),
			MIGRATIONS_FOLDER,
		);
		expect(result.code).toBe(1);
		expect(admins().map((a) => a.username)).toEqual(["Yannik"]);
	});

	test.each([
		["no username", [], answers("long-password", "long-password")],
		["an invalid username", ["no spaces"], answers("long-password", "long-password")],
		["passwords that differ", ["Yannik"], answers("long-password", "other-password")],
		["a short password", ["Yannik"], answers("short", "short")],
		["no answer", ["Yannik"], answers(null, null)],
	])("refuses %s", async (_, argv, ask) => {
		const result = await createAdmin(argv, env, ask, MIGRATIONS_FOLDER);
		expect(result.code).toBe(2);
	});
});
