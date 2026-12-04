import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/** 单行表(id 恒为 1):站点级配置。鉴权交给 Cloudflare Access,不再存密码 */
export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  retentionDays: integer("retention_days").notNull().default(90),
  /** 页面响应头是否下发 Referrer-Policy: no-referrer(图床常拦第三方 referer) */
  noReferrer: integer("no_referrer", { mode: "boolean" }).notNull().default(true),
});

/**
 * AI 提供商:position 升序即降级顺序(前一个失败/限流就试下一个)。
 * kind: openai(OpenAI 兼容 HTTP,含各种网关) | workers-ai(env.AI 绑定,不需要 URL/Key)
 */
export const aiProviders = sqliteTable(
  "ai_providers",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("openai"),
    baseUrl: text("base_url").notNull().default(""),
    aiApiKeyEnc: text("ai_api_key_enc"),
    model: text("model").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    position: integer("position").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("ai_providers_position_idx").on(t.position)],
);

export const feeds = sqliteTable(
  "feeds",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    url: text("url").notNull().unique(),
    siteUrl: text("site_url"),
    title: text("title"),
    titleOverride: text("title_override"),
    description: text("description"),
    fetchFullContent: integer("fetch_full_content", { mode: "boolean" }).notNull().default(false),
    autoSummarize: integer("auto_summarize", { mode: "boolean" }).notNull().default(false),
    autoTranslate: integer("auto_translate", { mode: "boolean" }).notNull().default(false),
    fetchIntervalMin: integer("fetch_interval_min").notNull().default(60),
    nextFetchAt: integer("next_fetch_at").notNull().default(0),
    lastFetchAt: integer("last_fetch_at"),
    etag: text("etag"),
    lastModified: text("last_modified"),
    errorCount: integer("error_count").notNull().default(0),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("feeds_next_fetch_idx").on(t.nextFetchAt)],
);

export const articles = sqliteTable(
  "articles",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    feedId: integer("feed_id")
      .notNull()
      .references(() => feeds.id, { onDelete: "cascade" }),
    guid: text("guid").notNull(),
    url: text("url"),
    title: text("title").notNull(),
    author: text("author"),
    publishedAt: integer("published_at").notNull(),
    createdAt: integer("created_at").notNull(),
    contentHash: text("content_hash"),
    contentHtml: text("content_html"),
    lang: text("lang").notNull().default(""),
    aiSummary: text("ai_summary"),
    aiSummaryState: text("ai_summary_state").notNull().default("none"),
    translatedBlocks: text("translated_blocks"),
    aiTranslationState: text("ai_translation_state").notNull().default("none"),
    isRead: integer("is_read", { mode: "boolean" }).notNull().default(false),
    /** 标为已读的时刻;浏览历史视图按它倒序,标未读时清空 */
    readAt: integer("read_at"),
    isStarred: integer("is_starred", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [
    uniqueIndex("articles_feed_guid_idx").on(t.feedId, t.guid),
    index("articles_feed_published_idx").on(t.feedId, t.publishedAt),
    index("articles_read_idx").on(t.isRead),
    index("articles_starred_idx").on(t.isStarred),
    index("articles_created_idx").on(t.createdAt),
  ],
);

/** 任务队列:fetch_feed / extract_article / ai_article */
export const jobs = sqliteTable(
  "jobs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    type: text("type").notNull(),
    /** 去重键,如 fetch_feed:3 / extract:42 / ai:42:summary;入队前查重 */
    key: text("key"),
    payload: text("payload").notNull().default("{}"),
    runAt: integer("run_at").notNull(),
    attempts: integer("attempts").notNull().default(0),
    status: text("status").notNull().default("pending"),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("jobs_status_run_idx").on(t.status, t.runAt), index("jobs_key_idx").on(t.key)],
);

export type Feed = typeof feeds.$inferSelect;
export type AiProvider = typeof aiProviders.$inferSelect;
export type Article = typeof articles.$inferSelect;
export type Settings = typeof settings.$inferSelect;
