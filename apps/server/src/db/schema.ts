import {
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * Structured logs from the server and the web app (story E13.3).
 * Kept 14 days; read by the admin log viewer (milestone 1.4).
 * Never holds content: events and meta are identifiers, ids, counts and outcomes.
 */
export const logs = sqliteTable(
	"logs",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		ts: integer("ts").notNull(),
		level: text("level", { enum: ["debug", "info", "warn", "error", "fatal"] }).notNull(),
		source: text("source", { enum: ["server", "client"] }).notNull(),
		userId: text("user_id"),
		sessionId: text("session_id"),
		correlationId: text("correlation_id"),
		event: text("event").notNull(),
		metaJson: text("meta_json"),
	},
	(table) => [
		index("logs_ts_idx").on(table.ts),
		index("logs_correlation_id_idx").on(table.correlationId),
		index("logs_user_id_ts_idx").on(table.userId, table.ts),
		index("logs_session_id_ts_idx").on(table.sessionId, table.ts),
	],
);

export type LogRow = typeof logs.$inferInsert;

/** Accounts (stories E1, E2). Usernames are unique ignoring case, via `usernameKey`. */
export const users = sqliteTable(
	"users",
	{
		id: text("id").primaryKey(),
		username: text("username").notNull(),
		usernameKey: text("username_key").notNull(),
		passwordHash: text("password_hash").notNull(),
		isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
		locale: text("locale").notNull().default("en"),
		createdAt: integer("created_at").notNull(),
		lastSignInAt: integer("last_sign_in_at"),
		disabledAt: integer("disabled_at"),
	},
	(table) => [uniqueIndex("users_username_key_idx").on(table.usernameKey)],
);

/** Single-use invite links (story E1.2). Only the token's SHA-256 hash is stored. */
export const invites = sqliteTable(
	"invites",
	{
		id: text("id").primaryKey(),
		tokenHash: text("token_hash").notNull(),
		createdBy: text("created_by")
			.notNull()
			.references(() => users.id),
		createdAt: integer("created_at").notNull(),
		expiresAt: integer("expires_at").notNull(),
		usedBy: text("used_by").references(() => users.id),
		usedAt: integer("used_at"),
		revokedAt: integer("revoked_at"),
	},
	(table) => [uniqueIndex("invites_token_hash_idx").on(table.tokenHash)],
);

/**
 * Server-side sign-in sessions (story E2.3). The primary key is the SHA-256 hash of the
 * cookie's token, so a leaked database can't be used to sign in.
 */
export const authSessions = sqliteTable(
	"auth_sessions",
	{
		id: text("id").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		createdAt: integer("created_at").notNull(),
		lastUsedAt: integer("last_used_at").notNull(),
		expiresAt: integer("expires_at").notNull(),
	},
	(table) => [index("auth_sessions_user_id_idx").on(table.userId)],
);

export type User = typeof users.$inferSelect;
export type Invite = typeof invites.$inferSelect;
export type AuthSession = typeof authSessions.$inferSelect;

/** One-time password-reset links made by the admin (story E1.4). Only hashes are stored. */
export const passwordResets = sqliteTable(
	"password_resets",
	{
		id: text("id").primaryKey(),
		tokenHash: text("token_hash").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		createdBy: text("created_by")
			.notNull()
			.references(() => users.id),
		createdAt: integer("created_at").notNull(),
		expiresAt: integer("expires_at").notNull(),
		usedAt: integer("used_at"),
		cancelledAt: integer("cancelled_at"),
	},
	(table) => [
		uniqueIndex("password_resets_token_hash_idx").on(table.tokenHash),
		index("password_resets_user_id_idx").on(table.userId),
	],
);

export type PasswordReset = typeof passwordResets.$inferSelect;

/** Campaigns (story E3.1). Settings are columns: so far, where DMs' new pages start. */
export const campaigns = sqliteTable("campaigns", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	newPageVisibility: text("new_page_visibility", { enum: ["revealed", "hidden"] })
		.notNull()
		.default("revealed"),
	createdBy: text("created_by")
		.notNull()
		.references(() => users.id),
	createdAt: integer("created_at").notNull(),
});

/** Who belongs to a campaign, as DM or player (stories E3.1–E3.6). */
export const memberships = sqliteTable(
	"memberships",
	{
		campaignId: text("campaign_id")
			.notNull()
			.references(() => campaigns.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		role: text("role", { enum: ["dm", "player"] }).notNull(),
		addedBy: text("added_by").references(() => users.id),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.campaignId, table.userId] }),
		index("memberships_user_id_idx").on(table.userId),
	],
);

export type Campaign = typeof campaigns.$inferSelect;
export type Membership = typeof memberships.$inferSelect;

/**
 * Commands already applied, so a command resent after a dropped connection is answered
 * from here instead of applied twice (story E10.3). Kept 24 hours.
 */
export const processedCommands = sqliteTable(
	"processed_commands",
	{
		userId: text("user_id").notNull(),
		commandId: text("command_id").notNull(),
		resultJson: text("result_json"),
		errorCode: text("error_code"),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.commandId] }),
		index("processed_commands_created_at_idx").on(table.createdAt),
	],
);
