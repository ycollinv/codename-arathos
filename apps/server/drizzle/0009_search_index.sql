-- Full-text search over titles, tags, metadata and section text (E5.10). One row per page
-- (title, tags, metadata) and per section (title, Markdown). Results are filtered by the
-- visibility rules before they leave the server.
CREATE VIRTUAL TABLE `search_index` USING fts5(
	`kind` UNINDEXED,
	`resource_id` UNINDEXED,
	`page_id` UNINDEXED,
	`body`,
	tokenize = 'unicode61 remove_diacritics 2'
);
--> statement-breakpoint
INSERT INTO `search_index` (`kind`, `resource_id`, `page_id`, `body`)
	SELECT 'page', `id`, `id`, `title` FROM `pages`;
--> statement-breakpoint
INSERT INTO `search_index` (`kind`, `resource_id`, `page_id`, `body`)
	SELECT 'section', `id`, `page_id`, `title` || ' ' || `markdown` FROM `sections`;
