ALTER TABLE `publish_config` ADD COLUMN `fcm_project_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `publish_config` ADD COLUMN `fcm_service_account_json` text DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE TABLE `fcm_tokens` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer DEFAULT 0 NOT NULL,
	`token` text NOT NULL,
	`platform` text DEFAULT 'android' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fcm_tokens_token_unique` ON `fcm_tokens` (`token`);
