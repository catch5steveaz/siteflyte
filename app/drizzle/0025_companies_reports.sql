CREATE TABLE `companies` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text DEFAULT (current_timestamp) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `company_links` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`label` text NOT NULL,
	`mode` text DEFAULT 'view' NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`expires_at` text,
	`created_by` text NOT NULL,
	`created_at` text DEFAULT (current_timestamp) NOT NULL,
	`last_used_at` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `company_links_token_hash_unique` ON `company_links` (`token_hash`);--> statement-breakpoint
CREATE INDEX `company_links_company_id` ON `company_links` (`company_id`);--> statement-breakpoint
CREATE TABLE `site_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`site_code` text NOT NULL,
	`title` text NOT NULL,
	`file_name` text NOT NULL,
	`size` integer NOT NULL,
	`date` text NOT NULL,
	`created_by` text NOT NULL,
	`created_at` text DEFAULT (current_timestamp) NOT NULL,
	`deleted_at` text,
	`deleted_by` text
);
--> statement-breakpoint
CREATE INDEX `site_reports_site_code` ON `site_reports` (`site_code`);--> statement-breakpoint
ALTER TABLE `sites` ADD `company_id` text;--> statement-breakpoint
ALTER TABLE `sites` ADD `place` text DEFAULT '' NOT NULL;