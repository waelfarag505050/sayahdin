DELETE FROM footprint_reactions WHERE item_id IN (SELECT id FROM footprints WHERE account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو'));
--> statement-breakpoint
DELETE FROM footprint_reactions WHERE account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو');
--> statement-breakpoint
DELETE FROM footprints WHERE account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو');
--> statement-breakpoint
DELETE FROM manar_questions WHERE account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو');
--> statement-breakpoint
DELETE FROM favorites WHERE account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو');
--> statement-breakpoint
DELETE FROM user_data WHERE account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو');
--> statement-breakpoint
DELETE FROM leaderboard WHERE account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو');
--> statement-breakpoint
DELETE FROM password_resets WHERE account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو');
--> statement-breakpoint
DELETE FROM reports WHERE reporter_account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو') OR target_account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو');
--> statement-breakpoint
DELETE FROM blocks WHERE blocker_account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو') OR blocked_account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو');
--> statement-breakpoint
DELETE FROM app_notifications WHERE account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو');
--> statement-breakpoint
DELETE FROM sessions WHERE account_id IN (SELECT id FROM accounts WHERE id = 2 AND name = 'واو');
--> statement-breakpoint
DELETE FROM accounts WHERE id = 2 AND name = 'واو';
