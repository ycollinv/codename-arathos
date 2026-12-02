import { mkdirSync } from "node:fs";
import { passwordSchema, usernameSchema } from "@arathos/shared";
import { AuthService } from "../auth/service.ts";
import { loadConfig } from "../config.ts";
import { openDatabase } from "../db/client.ts";
import { runMigrations } from "../db/migrate.ts";
import { createLogger } from "../logging/logger.ts";
import { sqliteLogStream } from "../logging/sqlite-stream.ts";

/**
 * Creates the first admin from the command line (story E1.1), for when you'd rather not
 * keep a password in environment variables. Does nothing if an admin already exists.
 *
 *   bun run create-admin <username>
 *
 * The password is read from ADMIN_PASSWORD if set, otherwise asked for twice.
 * Note: the terminal shows the password as you type it.
 */
export async function createAdmin(
	argv: string[],
	env: Record<string, string | undefined>,
	ask: (question: string) => string | null,
	migrationsFolder: string,
): Promise<{ code: number; message: string }> {
	const username = usernameSchema.safeParse(argv[0] ?? "");
	if (!username.success) {
		return {
			code: 2,
			message: "Usage: bun run create-admin <username> (3–32 letters, digits, . _ -)",
		};
	}

	let password = env["ADMIN_PASSWORD"];
	if (password === undefined) {
		password = ask("Password (at least 10 characters):") ?? "";
		if (ask("Repeat the password:") !== password) {
			return { code: 2, message: "The passwords don't match." };
		}
	}
	if (!passwordSchema.safeParse(password).success) {
		return { code: 2, message: "The password must be 10 to 256 characters." };
	}

	const config = loadConfig({ ...env, ADMIN_USERNAME: undefined, ADMIN_PASSWORD: undefined });
	mkdirSync(config.dataDir, { recursive: true });
	const db = openDatabase(config.databasePath);
	try {
		runMigrations(db, migrationsFolder);
		const logger = createLogger({ level: "info", destinations: [sqliteLogStream(db)] });
		const result = await new AuthService({ db, logger }).bootstrapAdmin(username.data, password);
		return result === "created"
			? { code: 0, message: `Admin ${username.data} created.` }
			: { code: 1, message: "An admin already exists; nothing was changed." };
	} finally {
		db.$client.close();
	}
}
