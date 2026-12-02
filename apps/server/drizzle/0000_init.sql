CREATE TABLE `logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`ts` integer NOT NULL,
	`level` text NOT NULL,
	`source` text NOT NULL,
	`user_id` text,
	`session_id` text,
	`correlation_id` text,
	`event` text NOT NULL,
	`meta_json` text
);
--> statement-breakpoint
CREATE INDEX `logs_ts_idx` ON `logs` (`ts`);--> statement-breakpoint
CREATE INDEX `logs_correlation_id_idx` ON `logs` (`correlation_id`);--> statement-breakpoint
CREATE INDEX `logs_user_id_ts_idx` ON `logs` (`user_id`,`ts`);--> statement-breakpoint
CREATE INDEX `logs_session_id_ts_idx` ON `logs` (`session_id`,`ts`);