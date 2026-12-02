import { resolve } from "node:path";
import { createAdmin } from "./create-admin-command.ts";

// Entry point for `bun run create-admin <username>`; the logic and its tests are in
// create-admin-command.ts.
const result = await createAdmin(
	process.argv.slice(2),
	process.env,
	(question) => prompt(question),
	resolve(import.meta.dir, "../../drizzle"),
);
(result.code === 0 ? console.info : console.error)(result.message);
process.exit(result.code);
