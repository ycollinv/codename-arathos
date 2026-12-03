CREATE TABLE `dashboard_layouts` (
	`campaign_id` text NOT NULL,
	`kind` text NOT NULL,
	`layout` text NOT NULL,
	PRIMARY KEY(`campaign_id`, `kind`),
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `widget_instances` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`type` text NOT NULL,
	`number` integer NOT NULL,
	`enabled` integer NOT NULL,
	`show_on_player` integer NOT NULL,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `widget_instances_campaign_idx` ON `widget_instances` (`campaign_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `widget_instances_number_idx` ON `widget_instances` (`campaign_id`,`type`,`number`);