CREATE TABLE `processed_commands` (
	`user_id` text NOT NULL,
	`command_id` text NOT NULL,
	`result_json` text,
	`error_code` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `command_id`)
);
--> statement-breakpoint
CREATE INDEX `processed_commands_created_at_idx` ON `processed_commands` (`created_at`);