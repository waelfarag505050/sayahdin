CREATE TABLE `crash_reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer DEFAULT 0 NOT NULL,
	`message` text DEFAULT '' NOT NULL,
	`stack` text DEFAULT '' NOT NULL,
	`app_version` text DEFAULT '' NOT NULL,
	`platform` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL
);
