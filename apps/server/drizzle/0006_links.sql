CREATE TABLE `links` (
	`from_section_id` text NOT NULL,
	`target_key` text NOT NULL,
	`to_page_id` text NOT NULL,
	PRIMARY KEY(`from_section_id`, `target_key`),
	FOREIGN KEY (`from_section_id`) REFERENCES `sections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `links_to_page_id_idx` ON `links` (`to_page_id`);