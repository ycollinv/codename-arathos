CREATE TABLE `drafts` (
	`section_id` text NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`markdown` text NOT NULL,
	`base_version` integer NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`section_id`, `user_id`),
	FOREIGN KEY (`section_id`) REFERENCES `sections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
