CREATE TABLE `report_opens` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_code` text NOT NULL,
	`report_id` text NOT NULL,
	`link_id` text NOT NULL,
	`kind` text NOT NULL,
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `report_opens_at` ON `report_opens` (`at`);--> statement-breakpoint
CREATE INDEX `report_opens_site_code` ON `report_opens` (`site_code`);--> statement-breakpoint
CREATE TABLE `site_views` (
	`site_code` text NOT NULL,
	`day` text NOT NULL,
	`views` integer NOT NULL,
	PRIMARY KEY(`site_code`, `day`)
);
