CREATE TABLE `material_lists` (
	`owner` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL,
	`rev` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` text DEFAULT (current_timestamp) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `markups` ADD `material` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `sites` ADD `client_stock_values` integer DEFAULT false NOT NULL;