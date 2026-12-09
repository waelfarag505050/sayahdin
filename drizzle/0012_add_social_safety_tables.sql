ALTER TABLE `accounts` ADD COLUMN `suspended_until` integer;
--> statement-breakpoint
ALTER TABLE `accounts` ADD COLUMN `suspension_reason` text DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE TABLE `reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`reporter_account_id` integer NOT NULL,
	`target_type` text NOT NULL,
	`target_id` integer NOT NULL,
	`target_account_id` integer NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`details` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `blocks` (
	`blocker_account_id` integer NOT NULL,
	`blocked_account_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`blocker_account_id`, `blocked_account_id`)
);
--> statement-breakpoint
CREATE TABLE `app_notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`ref_type` text DEFAULT '' NOT NULL,
	`ref_id` integer DEFAULT 0 NOT NULL,
	`is_read` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
