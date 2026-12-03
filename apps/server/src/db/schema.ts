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

/**
 * Wiki pages (E5). Visibility is `state`; the home campaign decides which DMs read hidden
 * content (E5.13). `titleKey` is the lower-cased title, unique per campaign (ADR 0020).
 */
export const pages = sqliteTable("pages", {
	id: text("id").primaryKey(),
	ownerId: text("owner_id")
		.notNull()
		.references(() => users.id),
	homeCampaignId: text("home_campaign_id")
		.notNull()
		.references(() => campaigns.id),
	state: text("state", { enum: ["revealed", "hidden"] }).notNull(),
	title: text("title").notNull(),
	titleKey: text("title_key").notNull(),
	thumbnailHash: text("thumbnail_hash"),
	metadataJson: text("metadata_json").notNull().default("{}"),
	version: integer("version").notNull().default(1),
	createdAt: integer("created_at").notNull(),
	updatedAt: integer("updated_at").notNull(),
});

/** The campaigns a page belongs to; members of any of them may read its revealed content. */
export const pageCampaigns = sqliteTable(
	"page_campaigns",
	{
		pageId: text("page_id")
			.notNull()
			.references(() => pages.id, { onDelete: "cascade" }),
		campaignId: text("campaign_id")
			.notNull()
			.references(() => campaigns.id, { onDelete: "cascade" }),
		addedBy: text("added_by").references(() => users.id),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.pageId, table.campaignId] }),
		index("page_campaigns_campaign_id_idx").on(table.campaignId),
	],
);

/** A page's header section and its ordered sections; each is hidden, revealed and shared alone. */
export const sections = sqliteTable(
	"sections",
	{
		id: text("id").primaryKey(),
		pageId: text("page_id")
			.notNull()
			.references(() => pages.id, { onDelete: "cascade" }),
		kind: text("kind", { enum: ["header", "section"] }).notNull(),
		position: integer("position").notNull(),
		title: text("title").notNull().default(""),
		markdown: text("markdown").notNull().default(""),
		authorId: text("author_id")
			.notNull()
			.references(() => users.id),
		homeCampaignId: text("home_campaign_id")
			.notNull()
			.references(() => campaigns.id),
		state: text("state", { enum: ["revealed", "hidden"] }).notNull(),
		version: integer("version").notNull().default(1),
		createdAt: integer("created_at").notNull(),
		updatedAt: integer("updated_at").notNull(),
	},
	(table) => [index("sections_page_id_idx").on(table.pageId, table.position)],
);

/** Share lists (E6.3): who may read a hidden page or section besides its owner and DMs. */
export const shares = sqliteTable(
	"shares",
	{
		resourceKind: text("resource_kind", { enum: ["page", "section"] }).notNull(),
		resourceId: text("resource_id").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		addedBy: text("added_by").references(() => users.id),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [primaryKey({ columns: [table.resourceKind, table.resourceId, table.userId] })],
);

export type Page = typeof pages.$inferSelect;
export type Section = typeof sections.$inferSelect;

/**
 * `[[links]]` between sections and pages (E5.8), kept when a section is saved and when a
 * page with a linked title is created. Links point at page ids, so renames keep them.
 */
export const links = sqliteTable(
	"links",
	{
		fromSectionId: text("from_section_id")
			.notNull()
			.references(() => sections.id, { onDelete: "cascade" }),
		/** The linked title, as a title key: how the Markdown names the page. */
		targetKey: text("target_key").notNull(),
		toPageId: text("to_page_id")
			.notNull()
			.references(() => pages.id, { onDelete: "cascade" }),
	},
	(table) => [
		primaryKey({ columns: [table.fromSectionId, table.targetKey] }),
		index("links_to_page_id_idx").on(table.toPageId),
	],
);

/**
 * Private drafts (E5.7): the text someone is editing, saved as they type. Only its writer
 * ever reads it, DMs included; it goes when they save or discard.
 */
export const drafts = sqliteTable(
	"drafts",
	{
		sectionId: text("section_id")
			.notNull()
			.references(() => sections.id, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		title: text("title").notNull(),
		markdown: text("markdown").notNull(),
		/** The section version the draft started from. */
		baseVersion: integer("base_version").notNull(),
		updatedAt: integer("updated_at").notNull(),
	},
	(table) => [primaryKey({ columns: [table.sectionId, table.userId] })],
);

/** A page's tags (E5.3): free text, in the order they were added. */
export const pageTags = sqliteTable(
	"page_tags",
	{
		pageId: text("page_id")
			.notNull()
			.references(() => pages.id, { onDelete: "cascade" }),
		tag: text("tag").notNull(),
		tagKey: text("tag_key").notNull(),
		position: integer("position").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.pageId, table.tagKey] }),
		index("page_tags_tag_key_idx").on(table.tagKey),
	],
);

/**
 * Images uploaded to a page (E5.9): `![[name]]` in its sections, or its thumbnail. The
 * file lives in the assets folder under its content hash; the name is unique per page.
 */
export const pageImages = sqliteTable(
	"page_images",
	{
		pageId: text("page_id")
			.notNull()
			.references(() => pages.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		hash: text("hash").notNull(),
		mime: text("mime").notNull(),
		bytes: integer("bytes").notNull(),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [
		primaryKey({ columns: [table.pageId, table.name] }),
		index("page_images_hash_idx").on(table.hash),
	],
);

/**
 * Live sessions (E7): at most one per campaign, with its room code. Kept in the database
 * so a server restart doesn't end a session.
 */
export const liveSessions = sqliteTable("live_sessions", {
	campaignId: text("campaign_id")
		.primaryKey()
		.references(() => campaigns.id, { onDelete: "cascade" }),
	code: text("code").notNull().unique(),
	startedBy: text("started_by").references(() => users.id),
	startedAt: integer("started_at").notNull(),
});

/** Members who joined the live session (attendance, E7.3–E7.5). */
export const sessionMembers = sqliteTable(
	"session_members",
	{
		campaignId: text("campaign_id")
			.notNull()
			.references(() => liveSessions.campaignId, { onDelete: "cascade" }),
		userId: text("user_id")
			.notNull()
			.references(() => users.id, { onDelete: "cascade" }),
		joinedAt: integer("joined_at").notNull(),
	},
	(table) => [primaryKey({ columns: [table.campaignId, table.userId] })],
);

/**
 * Widget instances (E8.2–E8.4, ADR 0027). A campaign can hold several of each type; each
 * keeps its own state, which outlives sessions. `number` tells instances of one type
 * apart ("Party 2"): one past the highest of that type.
 */
export const widgetInstances = sqliteTable(
	"widget_instances",
	{
		id: text("id").primaryKey(),
		campaignId: text("campaign_id")
			.notNull()
			.references(() => campaigns.id, { onDelete: "cascade" }),
		type: text("type").notNull(),
		number: integer("number").notNull(),
		enabled: integer("enabled", { mode: "boolean" }).notNull(),
		showOnPlayer: integer("show_on_player", { mode: "boolean" }).notNull(),
		state: text("state").notNull(),
		/** Goes up with every state change; resent commands check it (E10.3). */
		version: integer("version").notNull().default(1),
		createdAt: integer("created_at").notNull(),
	},
	(table) => [
		index("widget_instances_campaign_idx").on(table.campaignId),
		uniqueIndex("widget_instances_number_idx").on(table.campaignId, table.type, table.number),
	],
);

/**
 * A campaign's layouts, as JSON arrays: the DM and player dashboard grids (E8.5) and the
 * display view (E8.6, fractions of the canvas, drawn in order).
 */
export const dashboardLayouts = sqliteTable(
	"dashboard_layouts",
	{
		campaignId: text("campaign_id")
			.notNull()
			.references(() => campaigns.id, { onDelete: "cascade" }),
		kind: text("kind", { enum: ["dm", "player", "display"] }).notNull(),
		layout: text("layout").notNull(),
	},
	(table) => [primaryKey({ columns: [table.campaignId, table.kind] })],
);

/**
 * Scenes (E8.7, ADR 0028): a named copy of the table setup. The snapshot is JSON: which
 * widgets are on, their state, and the display view layout.
 */
export const scenes = sqliteTable(
	"scenes",
	{
		id: text("id").primaryKey(),
		campaignId: text("campaign_id")
			.notNull()
			.references(() => campaigns.id, { onDelete: "cascade" }),
		name: text("name").notNull(),
		snapshot: text("snapshot").notNull(),
		createdAt: integer("created_at").notNull(),
		updatedAt: integer("updated_at").notNull(),
	},
	(table) => [index("scenes_campaign_idx").on(table.campaignId)],
);
