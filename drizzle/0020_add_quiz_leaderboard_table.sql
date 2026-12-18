CREATE TABLE `quiz_leaderboard` (
	`account_id` integer PRIMARY KEY NOT NULL,
	`week_key` text NOT NULL,
	`points` integer DEFAULT 0 NOT NULL,
	`visible` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL
);
