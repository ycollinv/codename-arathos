import { defineConfig } from "drizzle-kit";

// `bun run db:generate` writes a new forward-only migration after a schema change.
export default defineConfig({
	dialect: "sqlite",
	schema: "./src/db/schema.ts",
	out: "./drizzle",
});
