CREATE TABLE `articles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`feed_id` integer NOT NULL,
	`guid` text NOT NULL,
	`url` text,
	`title` text NOT NULL,
	`author` text,
	`published_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`content_hash` text,
	`content_html` text,
	`lang` text DEFAULT '' NOT NULL,
	`ai_summary` text,
	`ai_summary_state` text DEFAULT 'none' NOT NULL,
	`translated_blocks` text,
	`ai_translation_state` text DEFAULT 'none' NOT NULL,
	`is_read` integer DEFAULT false NOT NULL,
	`is_starred` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`feed_id`) REFERENCES `feeds`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `articles_feed_guid_idx` ON `articles` (`feed_id`,`guid`);--> statement-breakpoint
CREATE INDEX `articles_feed_published_idx` ON `articles` (`feed_id`,`published_at`);--> statement-breakpoint
CREATE INDEX `articles_read_idx` ON `articles` (`is_read`);--> statement-breakpoint
CREATE INDEX `articles_starred_idx` ON `articles` (`is_starred`);--> statement-breakpoint
CREATE INDEX `articles_created_idx` ON `articles` (`created_at`);--> statement-breakpoint
CREATE TABLE `feeds` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`url` text NOT NULL,
	`site_url` text,
	`title` text,
	`title_override` text,
	`description` text,
	`fetch_full_content` integer DEFAULT false NOT NULL,
	`auto_summarize` integer DEFAULT false NOT NULL,
	`auto_translate` integer DEFAULT false NOT NULL,
	`fetch_interval_min` integer DEFAULT 60 NOT NULL,
	`next_fetch_at` integer DEFAULT 0 NOT NULL,
	`last_fetch_at` integer,
	`etag` text,
	`last_modified` text,
	`error_count` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feeds_url_unique` ON `feeds` (`url`);--> statement-breakpoint
CREATE INDEX `feeds_next_fetch_idx` ON `feeds` (`next_fetch_at`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`type` text NOT NULL,
	`key` text,
	`payload` text DEFAULT '{}' NOT NULL,
	`run_at` integer NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`last_error` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `jobs_status_run_idx` ON `jobs` (`status`,`run_at`);--> statement-breakpoint
CREATE INDEX `jobs_key_idx` ON `jobs` (`key`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`password_hash` text,
	`password_salt` text,
	`session_secret` text,
	`ai_base_url` text DEFAULT '' NOT NULL,
	`ai_api_key_enc` text,
	`ai_model` text DEFAULT '' NOT NULL,
	`retention_days` integer DEFAULT 90 NOT NULL,
	`login_failures` integer DEFAULT 0 NOT NULL,
	`locked_until` integer DEFAULT 0 NOT NULL
);
