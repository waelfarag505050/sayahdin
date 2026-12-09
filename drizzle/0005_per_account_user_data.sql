CREATE TABLE `favorites_new` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `item_key` text NOT NULL,
  `item_type` text NOT NULL,
  `title` text NOT NULL,
  `body` text NOT NULL,
  `meta` text NOT NULL DEFAULT '',
  `account_id` integer NOT NULL DEFAULT 0,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `favorites_new` (`id`, `item_key`, `item_type`, `title`, `body`, `meta`, `account_id`, `created_at`)
SELECT `id`, `item_key`, `item_type`, `title`, `body`, `meta`, 0, `created_at` FROM `favorites`;
--> statement-breakpoint
DROP TABLE `favorites`;
--> statement-breakpoint
ALTER TABLE `favorites_new` RENAME TO `favorites`;
--> statement-breakpoint
CREATE UNIQUE INDEX `favorites_account_item_unique` ON `favorites` (`account_id`, `item_key`);
--> statement-breakpoint
CREATE TABLE `user_data_new` (
  `key` text NOT NULL,
  `account_id` integer NOT NULL DEFAULT 0,
  `value` text NOT NULL,
  `updated_at` integer NOT NULL,
  PRIMARY KEY (`key`, `account_id`)
);
--> statement-breakpoint
INSERT INTO `user_data_new` (`key`, `account_id`, `value`, `updated_at`)
SELECT `key`, 0, `value`, `updated_at` FROM `user_data`;
--> statement-breakpoint
DROP TABLE `user_data`;
--> statement-breakpoint
ALTER TABLE `user_data_new` RENAME TO `user_data`;
--> statement-breakpoint
UPDATE `favorites` SET `account_id` = COALESCE(
  (SELECT `account_id` FROM `sessions` ORDER BY `created_at` DESC LIMIT 1),
  (SELECT `id` FROM `accounts` ORDER BY `id` ASC LIMIT 1)
) WHERE `account_id` = 0 AND EXISTS (SELECT 1 FROM `accounts`);
--> statement-breakpoint
UPDATE `user_data` SET `account_id` = COALESCE(
  (SELECT `account_id` FROM `sessions` ORDER BY `created_at` DESC LIMIT 1),
  (SELECT `id` FROM `accounts` ORDER BY `id` ASC LIMIT 1)
) WHERE `account_id` = 0 AND `key` IN ('prefs', 'progress') AND EXISTS (SELECT 1 FROM `accounts`);
