CREATE TABLE `publish_config` (
	`id` integer PRIMARY KEY NOT NULL,
	`public_url` text DEFAULT '' NOT NULL,
	`package_name` text DEFAULT 'com.sayahdin.app' NOT NULL,
	`sha256_fingerprint` text DEFAULT '' NOT NULL,
	`email_from` text DEFAULT '' NOT NULL,
	`email_api_key` text DEFAULT '' NOT NULL,
	`vapid_public_key` text DEFAULT '' NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `push_subscriptions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer DEFAULT 0 NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text DEFAULT '' NOT NULL,
	`auth` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_subscriptions_endpoint_unique` ON `push_subscriptions` (`endpoint`);
