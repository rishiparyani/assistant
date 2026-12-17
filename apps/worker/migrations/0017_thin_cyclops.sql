CREATE TABLE `telegram_member_codes` (
	`code_hash` text PRIMARY KEY NOT NULL,
	`tg_id` text NOT NULL,
	`name` text NOT NULL,
	`app` text NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `telegram_member_codes_tg_idx` ON `telegram_member_codes` (`tg_id`);--> statement-breakpoint
CREATE INDEX `telegram_member_codes_expires_idx` ON `telegram_member_codes` (`expires_at`);--> statement-breakpoint
CREATE TABLE `telegram_member_groups` (
	`tg_id` text NOT NULL,
	`chat_id` text NOT NULL,
	`added_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `telegram_member_groups_idx` ON `telegram_member_groups` (`tg_id`,`chat_id`);--> statement-breakpoint
CREATE INDEX `telegram_member_groups_chat_idx` ON `telegram_member_groups` (`chat_id`);--> statement-breakpoint
CREATE TABLE `telegram_member_tokens` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`tg_id` text NOT NULL,
	`name` text NOT NULL,
	`app` text NOT NULL,
	`device` text NOT NULL,
	`created_at` text NOT NULL,
	`last_used_day` text
);
--> statement-breakpoint
CREATE INDEX `telegram_member_tokens_tg_idx` ON `telegram_member_tokens` (`tg_id`);