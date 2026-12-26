CREATE TABLE `photo_issues` (
	`id` text PRIMARY KEY NOT NULL,
	`site_code` text NOT NULL,
	`photo_id` text NOT NULL,
	`n` integer NOT NULL,
	`x` real NOT NULL,
	`y` real NOT NULL,
	`w` real NOT NULL,
	`h` real NOT NULL,
	`severity` integer NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`by` text NOT NULL,
	`owner` text NOT NULL,
	`created_at` text DEFAULT (current_timestamp) NOT NULL,
	`deleted_at` text,
	`deleted_by` text
);
--> statement-breakpoint
CREATE INDEX `photo_issues_site_code` ON `photo_issues` (`site_code`);