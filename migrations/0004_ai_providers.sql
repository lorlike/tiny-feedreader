CREATE TABLE `ai_providers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'openai' NOT NULL,
	`base_url` text DEFAULT '' NOT NULL,
	`ai_api_key_enc` text,
	`model` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ai_providers_position_idx` ON `ai_providers` (`position`);--> statement-breakpoint
-- 把原来 settings 里的单条 AI 配置搬成第一条 provider(有模型才搬)
INSERT INTO `ai_providers` (`name`, `kind`, `base_url`, `ai_api_key_enc`, `model`, `enabled`, `position`, `created_at`)
SELECT
	'OpenAI 兼容',
	'openai',
	`ai_base_url`,
	`ai_api_key_enc`,
	`ai_model`,
	1,
	0,
	CAST(strftime('%s', 'now') AS INTEGER)
FROM `settings`
WHERE `ai_model` <> '';--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `ai_base_url`;--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `ai_api_key_enc`;--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `ai_model`;
