import { and, asc, desc, eq, gt, isNotNull, lt, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { articles, feeds } from "../../schema";
import { contentBlocks } from "../lib/ai";
import { createDb } from "../lib/db";
import { aiConfig } from "../lib/settings";
import type { App } from "../types";
import { unix } from "../types";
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

  // 文章列表三种模式:
  //  - history:浏览历史,按已读时刻倒序(忽略 feed 参数)
  //  - 按源查看:按源内条目顺序(HN best 等排名型源)→ id 升序,游标向后翻
  //  - 全局视图:按发布时间倒序,游标 (publishedAt, id) 向前翻
  const conds = [];
  let mode: "history" | "feed" | "global" = "global";
  if (filter === "unread") conds.push(eq(articles.isRead, false));
  else if (filter === "starred") conds.push(eq(articles.isStarred, true));
  else if (filter === "history") mode = "history";
  if (feedId && mode !== "history") {
    conds.push(eq(articles.feedId, feedId));
    mode = "feed";
  }

  // 全文搜索:标题 + 正文 LIKE(个人量级足够;%/_ 转义防止通配符注入)
  const q = (c.req.query("q") ?? "").trim();
  let resultCount: number | null = null;
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    conds.push(
      sql`(${articles.title} LIKE ${pattern} ESCAPE '\\' OR ${articles.contentHtml} LIKE ${pattern} ESCAPE '\\')`,
    );
    const [cnt] = await db
      .select({ n: sql<number>`count(*)` })
      .from(articles)
      .innerJoin(feeds, eq(articles.feedId, feeds.id))
      .where(and(...conds));
    resultCount = Number(cnt?.n ?? 0);
  }
  const qSuffix = q ? `&q=${encodeURIComponent(q)}` : "";

  let rows;
  let moreHref: string | null = null;
  const baseQuery = db
    .select({
      id: articles.id,
      title: articles.title,
      publishedAt: articles.publishedAt,
      readAt: articles.readAt,
      isRead: articles.isRead,
      isStarred: articles.isStarred,
      feedTitle: feedTitleSql,
    })
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id));

  if (mode === "history") {
    conds.push(eq(articles.isRead, true), isNotNull(articles.readAt));
    const cursorParam = c.req.query("cursor");
    if (cursorParam) {
      const [cr, ci] = cursorParam.split(",").map(Number);
      if (Number.isInteger(cr) && Number.isInteger(ci)) {
        conds.push(or(lt(articles.readAt, cr), and(eq(articles.readAt, cr), lt(articles.id, ci))));
      }
    }
    rows = await baseQuery
      .where(and(...conds))
      .orderBy(desc(articles.readAt), desc(articles.id))
      .limit(PAGE_SIZE + 1);
    const hasMore = rows.length > PAGE_SIZE;
    const last = rows[PAGE_SIZE - 1];
    if (hasMore && last) {
      moreHref = `/?filter=history${qSuffix}&cursor=${last.readAt},${last.id}`;
    }
  } else if (mode === "feed") {
    const cursor = Number(c.req.query("cursor"));
    if (Number.isInteger(cursor) && cursor > 0) conds.push(gt(articles.id, cursor));
    rows = await baseQuery
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(asc(articles.id))
      .limit(PAGE_SIZE + 1);
    const hasMore = rows.length > PAGE_SIZE;
    const last = rows[PAGE_SIZE - 1];
    if (hasMore && last) {
      moreHref = `/?filter=${filter}&feed=${feedId}${qSuffix}&cursor=${last.id}`;
    }
  } else {
    const cursorParam = c.req.query("cursor");
    if (cursorParam) {
      const [cp, ci] = cursorParam.split(",").map(Number);
      if (Number.isInteger(cp) && Number.isInteger(ci)) {
        conds.push(or(lt(articles.publishedAt, cp), and(eq(articles.publishedAt, cp), lt(articles.id, ci))));
      }
    }
    rows = await baseQuery
      .where(conds.length > 0 ? and(...conds) : undefined)
      .orderBy(desc(articles.publishedAt), desc(articles.id))
      .limit(PAGE_SIZE + 1);
    const hasMore = rows.length > PAGE_SIZE;
    const last = rows[PAGE_SIZE - 1];
    if (hasMore && last) {
      moreHref = `/?filter=${filter}${qSuffix}&cursor=${last.publishedAt},${last.id}`;
    }
  }

  const pageRows = rows.slice(0, PAGE_SIZE);

  return c.html(
    <ListPage
      filter={filter}
      activeFeed={feedId}
      q={q}
      resultCount={resultCount}
      feeds={feedRows.map((f) => ({ id: f.id, title: f.title, unread: unreadByFeed.get(f.id) ?? 0 }))}
      items={pageRows}
      moreHref={moreHref}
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

  if (!article.isRead || article.readAt === null) {
    // 首次阅读,或存量已读文章补打阅读时间
    await db.update(articles).set({ isRead: true, readAt: unix() }).where(eq(articles.id, id));
    article.isRead = true;
    article.readAt = unix();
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
