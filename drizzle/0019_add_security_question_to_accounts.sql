ALTER TABLE `accounts` ADD COLUMN `security_question` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `accounts` ADD COLUMN `security_answer_hash` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `accounts` ADD COLUMN `security_answer_attempts` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `accounts` ADD COLUMN `security_answer_locked_until` integer;
