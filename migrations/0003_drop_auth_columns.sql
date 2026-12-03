-- 鉴权交给 Cloudflare Access:不再需要密码与会话
ALTER TABLE `settings` DROP COLUMN `password_hash`;--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `password_salt`;--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `session_secret`;--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `login_failures`;--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `locked_until`;
