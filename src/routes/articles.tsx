import { and, desc, eq, lt, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { articles, feeds } from "../../schema";
import { contentBlocks } from "../lib/ai";
import { createDb } from "../lib/db";
import { aiConfig } from "../lib/settings";
import type { App } from "../types";
import { ArticlePage } from "../views/article";
import { ListPage } from "../views/list";

const PAGE_SIZE = 50;

const feedTitleSql = sql<string>`coalesce(${feeds.titleOverride}, ${feeds.title})`;

export const articleRoutes = new Hono<App>();

articleRoutes.get("/", async (c) => {
  const db = createDb(c.env);
  const filter = c.req.query("filter") ?? "unread";
  const feedParam = c.req.query("feed");
  const feedId = feedParam ? Number(feedParam) : null;

  // 侧边栏:全部源 + 各自未读数
  const feedRows = await db.select({ id: feeds.id, title: feedTitleSql }).from(feeds).orderBy(feeds.id);
  const unreadRows = await db
    .select({ feedId: articles.feedId, count: sql<number>`count(*)` })
    .from(articles)
    .where(eq(articles.isRead, false))
    .groupBy(articles.feedId);
  const unreadByFeed = new Map(unreadRows.map((r) => [r.feedId, Number(r.count)]));
  const unreadTotal = unreadRows.reduce((sum, r) => sum + Number(r.count), 0);

  // 文章列表:游标分页(publishedAt, id)
  const conds = [];
  if (filter === "unread") conds.push(eq(articles.isRead, false));
  else if (filter === "starred") conds.push(eq(articles.isStarred, true));
  if (feedId) conds.push(eq(articles.feedId, feedId));

  const cursorParam = c.req.query("cursor");
  if (cursorParam) {
    const [cp, ci] = cursorParam.split(",").map(Number);
    if (Number.isInteger(cp) && Number.isInteger(ci)) {
      conds.push(or(lt(articles.publishedAt, cp), and(eq(articles.publishedAt, cp), lt(articles.id, ci))));
    }
  }

  const rows = await db
    .select({
      id: articles.id,
      title: articles.title,
      publishedAt: articles.publishedAt,
      isRead: articles.isRead,
      isStarred: articles.isStarred,
      feedTitle: feedTitleSql,
    })
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(conds.length > 0 ? and(...conds) : undefined)
    .orderBy(desc(articles.publishedAt), desc(articles.id))
    .limit(PAGE_SIZE + 1);

  const hasMore = rows.length > PAGE_SIZE;
  const pageRows = rows.slice(0, PAGE_SIZE);
  const last = pageRows[pageRows.length - 1];

  return c.html(
    <ListPage
      filter={filter}
      activeFeed={feedId}
      feeds={feedRows.map((f) => ({ id: f.id, title: f.title, unread: unreadByFeed.get(f.id) ?? 0 }))}
      items={pageRows}
      nextCursor={hasMore && last ? { publishedAt: last.publishedAt, id: last.id } : null}
      unreadTotal={unreadTotal}
      msg={c.req.query("msg")}
    />,
  );
});

articleRoutes.get("/article/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("未找到", 404);

  const db = createDb(c.env);
  const [row] = await db
    .select({ article: articles, feedId: feeds.id, feedTitle: feedTitleSql })
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(eq(articles.id, id));
  if (!row) return c.text("未找到", 404);
  const { article, feedId, feedTitle } = row;

  if (!article.isRead) {
    await db.update(articles).set({ isRead: true }).where(eq(articles.id, id));
    article.isRead = true;
  }

  const cfg = await aiConfig(db, c.get("settingsRow"), c.env.ENCRYPTION_KEY);
  let translations: (string | null)[] = [];
  try {
    translations = article.translatedBlocks ? (JSON.parse(article.translatedBlocks) as (string | null)[]) : [];
  } catch {
    translations = [];
  }
  const blocks = contentBlocks(article.contentHtml ?? "").map((b, i) => ({ html: b.html, trans: translations[i] ?? null }));

  return c.html(
    <ArticlePage
      article={{
        id: article.id,
        title: article.title,
        url: article.url,
        author: article.author,
        publishedAt: article.publishedAt,
        isStarred: article.isStarred,
        isRead: article.isRead,
        lang: article.lang,
        aiSummary: article.aiSummary,
        aiSummaryState: article.aiSummaryState,
        aiTranslationState: article.aiTranslationState,
      }}
      feed={{ id: feedId, title: feedTitle }}
      blocks={blocks}
      aiConfigured={Boolean(cfg)}
    />,
  );
});
