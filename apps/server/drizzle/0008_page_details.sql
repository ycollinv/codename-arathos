CREATE TABLE `page_images` (
	`page_id` text NOT NULL,
	`name` text NOT NULL,
	`hash` text NOT NULL,
	`mime` text NOT NULL,
	`bytes` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`page_id`, `name`),
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `page_images_hash_idx` ON `page_images` (`hash`);--> statement-breakpoint
CREATE TABLE `page_tags` (
	`page_id` text NOT NULL,
	`tag` text NOT NULL,
	`tag_key` text NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`page_id`, `tag_key`),
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `page_tags_tag_key_idx` ON `page_tags` (`tag_key`);