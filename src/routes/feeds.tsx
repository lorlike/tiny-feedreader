import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { articles, feeds } from "../../schema";
import { createDb } from "../lib/db";
import { unix, type App } from "../types";
import { FeedEditPage, FeedsPage } from "../views/feeds";
import { enqueueJob } from "../jobs/runner";

const INTERVAL_MIN = 15;
const INTERVAL_MAX = 1440;
const MAX_BATCH = 50;

export const feedRoutes = new Hono<App>();

feedRoutes.get("/feeds", async (c) => {
  const db = createDb(c.env);
  const rows = await db.select().from(feeds).orderBy(feeds.id);
  const unreadRows = await db
    .select({ feedId: articles.feedId, count: sql<number>`count(*)` })
    .from(articles)
    .where(eq(articles.isRead, false))
    .groupBy(articles.feedId);
  const unreadByFeed = new Map(unreadRows.map((r) => [r.feedId, Number(r.count)]));

  return c.html(
    <FeedsPage
      feeds={rows.map((f) => ({
        id: f.id,
        title: f.titleOverride || f.title || f.url,
        url: f.url,
        fetchIntervalMin: f.fetchIntervalMin,
        fetchFullContent: f.fetchFullContent,
        autoSummarize: f.autoSummarize,
        autoTranslate: f.autoTranslate,
        unread: unreadByFeed.get(f.id) ?? 0,
        lastFetchAt: f.lastFetchAt,
        errorCount: f.errorCount,
        lastError: f.lastError,
      }))}
      msg={c.req.query("msg")}
    />,
  );
});

feedRoutes.post("/feeds", async (c) => {
  const body = await c.req.parseBody();
  const raw = typeof body.urls === "string" ? body.urls : "";
  const urls = raw
    .split(/\s+/)
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u))
    .slice(0, MAX_BATCH);

  const db = createDb(c.env);
  let added = 0;
  for (const url of urls) {
    const inserted = await db
      .insert(feeds)
      .values({ url, createdAt: unix() })
      .onConflictDoNothing()
      .returning({ id: feeds.id });
    if (inserted[0]) {
      added++;
      await enqueueJob(c.env, "fetch_feed", { feedId: inserted[0].id }, { key: `fetch_feed:${inserted[0].id}` });
    }
  }
  const msg = added > 0 ? `已添加 ${added} 个订阅源,正在后台抓取` : "没有新增订阅源(可能都已存在)";
  return c.redirect(`/feeds?msg=${encodeURIComponent(msg)}`);
});

feedRoutes.get("/feeds/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const db = createDb(c.env);
  const [feed] = await db.select().from(feeds).where(eq(feeds.id, id));
  if (!feed) return c.text("未找到", 404);
  return c.html(
    <FeedEditPage
      feed={{
        id: feed.id,
        url: feed.url,
        title: feed.title || feed.url,
        titleOverride: feed.titleOverride ?? "",
        fetchIntervalMin: feed.fetchIntervalMin,
        fetchFullContent: feed.fetchFullContent,
        autoSummarize: feed.autoSummarize,
        autoTranslate: feed.autoTranslate,
      }}
      msg={c.req.query("msg")}
    />,
  );
});

feedRoutes.post("/feeds/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const db = createDb(c.env);
  const [feed] = await db.select().from(feeds).where(eq(feeds.id, id));
  if (!feed) return c.text("未找到", 404);

  const body = await c.req.parseBody();
  const interval = Math.min(INTERVAL_MAX, Math.max(INTERVAL_MIN, Number(body.fetch_interval_min) || 60));
  await db
    .update(feeds)
    .set({
      titleOverride: typeof body.title_override === "string" && body.title_override.trim() ? body.title_override.trim() : null,
      fetchIntervalMin: interval,
      fetchFullContent: body.fetch_full_content === "on",
      autoSummarize: body.auto_summarize === "on",
      autoTranslate: body.auto_translate === "on",
      nextFetchAt: Math.min(feed.nextFetchAt, unix()),
    })
    .where(eq(feeds.id, id));

  return c.redirect(`/feeds/${id}?msg=${encodeURIComponent("已保存")}`);
});

feedRoutes.post("/feeds/:id/delete", async (c) => {
  const id = Number(c.req.param("id"));
  const db = createDb(c.env);
  await db.delete(feeds).where(eq(feeds.id, id));
  // 相关 job 由处理器自行发现目标缺失而作废;遗留记录由每日清理兜底
  return c.redirect(`/feeds?msg=${encodeURIComponent("已删除")}`);
});
