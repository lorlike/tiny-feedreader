import { and, desc, eq, isNotNull, lt, or, sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { articles, feeds, jobs, settings } from "../../schema";
import {
  chat,
  chatStream,
  chunkBlocks,
  contentBlocks,
  htmlToText,
  splitBlocks,
  summaryMessages,
  translateGroup,
} from "../lib/ai";
import {
  clearedSessionCookie,
  createSessionValue,
  hashPassword,
  parseCookies,
  sessionCookie,
  verifyPassword,
  verifySessionValue,
  requestIsSecure,
} from "../lib/auth";
import { encryptText, randomBase64 } from "../lib/crypto";
import { createDb } from "../lib/db";
import { aiConfig } from "../lib/settings";
import { unix, type App } from "../types";
import { enqueueJob, enqueueDueFeeds, executeJobs } from "../jobs/runner";

type Action = "read" | "unread" | "star" | "unstar";

const PAGE_SIZE = 50;

async function unreadTotal(db: ReturnType<typeof createDb>): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)` }).from(articles).where(eq(articles.isRead, false));
  return Number(row?.count ?? 0);
}

export const apiRoutes = new Hono<App>().basePath("/api");

/* ---------- 全部标为已读 ---------- */

/** 批量标已读;可按源限定的作用域由请求体指定。不写 read_at:历史只记录真正打开过的文章 */
apiRoutes.post("/articles/read-all", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { feedId?: unknown };
  const feedId = typeof body.feedId === "number" && Number.isInteger(body.feedId) ? body.feedId : null;

  const statement = feedId
    ? c.env.DB.prepare("UPDATE articles SET is_read = 1 WHERE is_read = 0 AND feed_id = ?").bind(feedId)
    : c.env.DB.prepare("UPDATE articles SET is_read = 1 WHERE is_read = 0");
  const result = await statement.run();

  const db = createDb(c.env);
  return c.json({ ok: true, marked: result.meta.changes ?? 0, unreadTotal: await unreadTotal(db) });
});

/* ---------- 文章状态 ---------- */

apiRoutes.post("/articles/:id/:action{read|unread|star|unstar}", async (c) => {
  const id = Number(c.req.param("id"));
  const action = c.req.param("action") as Action;
  if (!Number.isInteger(id)) return c.json({ error: "参数错误" }, 400);

  const db = createDb(c.env);
  const patch =
    action === "read"
      ? { isRead: true, readAt: unix() }
      : action === "unread"
        ? { isRead: false, readAt: null }
        : action === "star"
          ? { isStarred: true }
          : { isStarred: false };

  const updated = await db.update(articles).set(patch).where(eq(articles.id, id)).returning({
    isRead: articles.isRead,
    isStarred: articles.isStarred,
  });
  if (!updated[0]) return c.json({ error: "文章不存在" }, 404);

  return c.json({ ok: true, ...updated[0], unreadTotal: await unreadTotal(db) });
});

/* ---------- AI ---------- */

apiRoutes.post("/articles/:id/summarize", async (c) => {
  return requestAi(c, "summary");
});

apiRoutes.post("/articles/:id/translate", async (c) => {
  return requestAi(c, "translate");
});

async function requestAi(c: Context<App>, task: "summary" | "translate") {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "参数错误" }, 400);

  const db = createDb(c.env);
  const cfg = await aiConfig(db, c.get("settingsRow"), c.env.ENCRYPTION_KEY);
  if (!cfg) return c.json({ error: "请先在设置页配置 AI 服务" }, 400);

  const [article] = await db.select().from(articles).where(eq(articles.id, id));
  if (!article) return c.json({ error: "文章不存在" }, 404);
  if (!article.contentHtml) return c.json({ error: "文章没有正文" }, 400);
  if (task === "translate" && article.lang === "zh") return c.json({ error: "文章已是中文,无需翻译" }, 400);
  const state = task === "summary" ? article.aiSummaryState : article.aiTranslationState;
  if (state === "queued" || state === "running") {
    // 已在队列:再踢一次执行器(本地 dev 无 cron,靠这里消化任务)
    c.executionCtx.waitUntil(executeJobs(c.env, 3));
    return c.json({ ok: true, state }, 202);
  }

  await db
    .update(articles)
    .set(
      task === "summary"
        ? { aiSummaryState: "queued", aiSummary: null }
        : { aiTranslationState: "queued", translatedBlocks: null },
    )
    .where(eq(articles.id, id));
  await enqueueJob(c.env, "ai_article", { articleId: id, task }, { key: `ai:${id}:${task}` });
  // 入队后立即后台执行:dev 没有定时任务,生产也不必等下一分钟的 cron
  c.executionCtx.waitUntil(executeJobs(c.env, 3));
  return c.json({ ok: true, state: "queued" }, 202);
}

/** 文章详情(SPA 文章页):打开即标已读(含存量已读补打时间),返回双语块 */
apiRoutes.get("/articles/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "参数错误" }, 400);
  const db = createDb(c.env);
  const [row] = await db
    .select({ article: articles, feedId: feeds.id, feedTitle: sql<string>`coalesce(${feeds.titleOverride}, ${feeds.title})` })
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(eq(articles.id, id));
  if (!row) return c.json({ error: "文章不存在" }, 404);
  const { article } = row;

  if (!article.isRead || article.readAt === null) {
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

  return c.json({
    article: {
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
    },
    feed: { id: row.feedId, title: row.feedTitle },
    blocks,
    aiConfigured: Boolean(cfg),
  });
});

/* ---------- 手动 AI:流式直连(SSE),自动路径仍走任务队列 ---------- */

/** 摘要流:模型增量 token 实时转发,结束落库 */
apiRoutes.post("/articles/:id/summarize/stream", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "参数错误" }, 400);
  const db = createDb(c.env);
  const cfg = await aiConfig(db, c.get("settingsRow"), c.env.ENCRYPTION_KEY);
  if (!cfg) return c.json({ error: "请先在设置页配置 AI 服务" }, 400);
  const [article] = await db.select().from(articles).where(eq(articles.id, id));
  if (!article) return c.json({ error: "文章不存在" }, 404);
  const plain = htmlToText(article.contentHtml ?? "");
  if (!plain) return c.json({ error: "文章没有正文" }, 400);

  await db.update(articles).set({ aiSummaryState: "running", aiSummary: null }).where(eq(articles.id, id));
  return streamSSE(c, async (stream) => {
    try {
      const summary = await chatStream(cfg, summaryMessages(article.title, plain), (delta) => {
        void stream.writeSSE({ data: JSON.stringify({ delta }) });
      });
      await db.update(articles).set({ aiSummary: summary, aiSummaryState: "done" }).where(eq(articles.id, id));
      await stream.writeSSE({ data: JSON.stringify({ done: true }) });
    } catch (e) {
      await db.update(articles).set({ aiSummaryState: "error" }).where(eq(articles.id, id));
      await stream.writeSSE({ data: JSON.stringify({ error: String(e instanceof Error ? e.message : e).slice(0, 300) }) });
    }
  });
});

/** 翻译流:按段落批次调用,每批完成即推送对应块,同时增量落库 */
apiRoutes.post("/articles/:id/translate/stream", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "参数错误" }, 400);
  const db = createDb(c.env);
  const cfg = await aiConfig(db, c.get("settingsRow"), c.env.ENCRYPTION_KEY);
  if (!cfg) return c.json({ error: "请先在设置页配置 AI 服务" }, 400);
  const [article] = await db.select().from(articles).where(eq(articles.id, id));
  if (!article) return c.json({ error: "文章不存在" }, 404);
  if (!article.contentHtml) return c.json({ error: "文章没有正文" }, 400);
  if (article.lang === "zh") return c.json({ error: "文章已是中文,无需翻译" }, 400);

  const blocks = splitBlocks(article.contentHtml);
  if (blocks.length === 0) return c.json({ error: "文章没有正文" }, 400);

  await db.update(articles).set({ aiTranslationState: "running", translatedBlocks: null }).where(eq(articles.id, id));
  const result: (string | null)[] = Array.from({ length: blocks.length }, () => null);
  return streamSSE(c, async (stream) => {
    try {
      for (const group of chunkBlocks(blocks)) {
        const translations = await translateGroup(cfg, blocks, group);
        translations.forEach((v, k) => {
          result[group[k]] = v;
        });
        await db.update(articles).set({ translatedBlocks: JSON.stringify(result) }).where(eq(articles.id, id));
        const payload: Record<string, string> = {};
        group.forEach((blockIndex, k) => {
          if (translations[k]) payload[blockIndex] = translations[k]!;
        });
        await stream.writeSSE({ data: JSON.stringify({ blocks: payload }) });
      }
      await db.update(articles).set({ aiTranslationState: "done" }).where(eq(articles.id, id));
      await stream.writeSSE({ data: JSON.stringify({ done: true }) });
    } catch (e) {
      await db.update(articles).set({ aiTranslationState: "error" }).where(eq(articles.id, id));
      await stream.writeSSE({ data: JSON.stringify({ error: String(e instanceof Error ? e.message : e).slice(0, 300) }) });
    }
  });
});

/* ---------- 刷新 ---------- */

apiRoutes.post("/refresh", async (c) => {
  const db = createDb(c.env);
  // 全部源标记为待抓,统一走 job 管道;内联先执行一小批,其余由每分钟 cron 消化
  await c.env.DB.prepare("UPDATE feeds SET next_fetch_at = 0").run();
  await enqueueDueFeeds(c.env);
  const processed = await executeJobs(c.env, 3);
  return c.json({ ok: true, processed, unreadTotal: await unreadTotal(db) });
});

/* ---------- AI 连通性测试 ---------- */

/** 用表单当前值发一条最小对话;Key 留空时回退到已保存的 Key */
apiRoutes.post("/settings/test-ai", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const baseUrl = typeof body.ai_base_url === "string" ? body.ai_base_url.trim() : "";
  const model = typeof body.ai_model === "string" ? body.ai_model.trim() : "";
  let apiKey = typeof body.ai_api_key === "string" ? body.ai_api_key.trim() : "";

  if (!apiKey) {
    const db = createDb(c.env);
    const saved = await aiConfig(db, c.get("settingsRow"), c.env.ENCRYPTION_KEY);
    if (saved) apiKey = saved.apiKey;
  }
  if (!baseUrl || !model || !apiKey) {
    return c.json({ error: "Base URL 和模型不能为空;API Key 未填时需已有保存的 Key" }, 400);
  }

  const started = Date.now();
  try {
    const reply = await chat(
      { baseUrl, apiKey, model },
      [
        { role: "system", content: "You are a connectivity test." },
        { role: "user", content: "请只回复两个字:正常" },
      ],
      30_000,
    );
    return c.json({ ok: true, message: `连接成功 · ${model} · ${Date.now() - started}ms · 回复:${reply.slice(0, 40)}` });
  } catch (e) {
    return c.json({ error: String(e instanceof Error ? e.message : e).slice(0, 300) }, 400);
  }
});

/* ---------- 单源立即抓取 ---------- */

apiRoutes.post("/feeds/:id/fetch", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "参数错误" }, 400);
  await enqueueJob(c.env, "fetch_feed", { feedId: id }, { key: `fetch_feed:${id}` });
  await executeJobs(c.env, 4); // 内联多消化几片,长源点几次即可全部入库
  return c.json({ ok: true });
});

/* ---------- 未读数轮询 ---------- */

apiRoutes.get("/unread", async (c) => {
  const db = createDb(c.env);
  const rows = await db
    .select({ feedId: articles.feedId, count: sql<number>`count(*)` })
    .from(articles)
    .where(eq(articles.isRead, false))
    .groupBy(articles.feedId);
  return c.json({
    unreadTotal: rows.reduce((sum, r) => sum + Number(r.count), 0),
    feeds: rows.map((r) => ({ id: r.feedId, unread: Number(r.count) })),
  });
});

/* ---------- 会话与认证(SPA) ---------- */

/** 公开端点:前端引导用,判断是否已初始化/已登录 */
apiRoutes.get("/session", async (c) => {
  const row = c.get("settingsRow");
  const initialized = Boolean(row?.passwordHash && row.sessionSecret);
  let authenticated = false;
  if (initialized && row?.sessionSecret) {
    const cookies = parseCookies(c.req.header("cookie"));
    authenticated = await verifySessionValue(row.sessionSecret, cookies.session);
  }
  return c.json({ initialized, authenticated });
});

apiRoutes.post("/setup", async (c) => {
  const row = c.get("settingsRow");
  if (row?.passwordHash) return c.json({ error: "已初始化" }, 409);
  const body = (await c.req.json().catch(() => ({}))) as { password?: unknown };
  const password = typeof body.password === "string" ? body.password : "";
  if (password.length < 8) return c.json({ error: "密码至少 8 位" }, 400);

  const db = createDb(c.env);
  const { hash, salt } = await hashPassword(password);
  const sessionSecret = randomBase64(32);
  await db
    .insert(settings)
    .values({ id: 1, passwordHash: hash, passwordSalt: salt, sessionSecret })
    .onConflictDoUpdate({ target: settings.id, set: { passwordHash: hash, passwordSalt: salt, sessionSecret } });

  const session = await createSessionValue(sessionSecret);
  c.header("set-cookie", sessionCookie(session.value, session.maxAge, requestIsSecure(c.req.raw)));
  return c.json({ ok: true });
});

apiRoutes.post("/login", async (c) => {
  const row = c.get("settingsRow");
  if (!row?.passwordHash || !row.passwordSalt) return c.json({ error: "未初始化" }, 404);

  const now = unix();
  if (row.lockedUntil > now) return c.json({ error: "失败次数过多,请 5 分钟后再试" }, 429);

  const body = (await c.req.json().catch(() => ({}))) as { password?: unknown };
  const password = typeof body.password === "string" ? body.password : "";
  if (!(await verifyPassword(password, row.passwordSalt, row.passwordHash))) {
    const db = createDb(c.env);
    const failures = row.loginFailures + 1;
    await db
      .update(settings)
      .set({ loginFailures: failures, lockedUntil: failures >= 10 ? now + 300 : 0 })
      .where(eq(settings.id, 1));
    return c.json({ error: "密码错误" }, 401);
  }

  const db = createDb(c.env);
  await db.update(settings).set({ loginFailures: 0, lockedUntil: 0 }).where(eq(settings.id, 1));
  const session = await createSessionValue(row.sessionSecret!);
  c.header("set-cookie", sessionCookie(session.value, session.maxAge, requestIsSecure(c.req.raw)));
  return c.json({ ok: true });
});

apiRoutes.post("/logout", (c) => {
  c.header("set-cookie", clearedSessionCookie());
  return c.json({ ok: true });
});

/* ---------- 文章列表(SPA)---------- */

const feedTitleSql = sql<string>`coalesce(${feeds.titleOverride}, ${feeds.title})`;
/** 每个源最新一条文章的发布时间(无文章为 0) */
const feedLatestPublishedSql = sql<number>`coalesce((select max(${articles.publishedAt}) from ${articles} where ${articles.feedId} = ${feeds.id}), 0)`;

apiRoutes.get("/articles", async (c) => {
  const db = createDb(c.env);
  const filter = c.req.query("filter") ?? "unread";
  const feedParam = c.req.query("feed");
  const feedId = feedParam ? Number(feedParam) : null;

  const feedRows = await db
    .select({ id: feeds.id, title: feedTitleSql })
    .from(feeds)
    .orderBy(desc(feedLatestPublishedSql), desc(feeds.id));
  const unreadRows = await db
    .select({ feedId: articles.feedId, count: sql<number>`count(*)` })
    .from(articles)
    .where(eq(articles.isRead, false))
    .groupBy(articles.feedId);
  const unreadByFeed = new Map(unreadRows.map((r) => [r.feedId, Number(r.count)]));
  const unreadTotal = unreadRows.reduce((sum, r) => sum + Number(r.count), 0);

  // history:按已读时刻倒序;按源/全局:发布时间(pubDate)倒序
  const conds = [];
  let mode: "history" | "feed" | "global" = "global";
  if (filter === "unread") conds.push(eq(articles.isRead, false));
  else if (filter === "starred") conds.push(eq(articles.isStarred, true));
  else if (filter === "history") mode = "history";
  if (feedId && mode !== "history") {
    conds.push(eq(articles.feedId, feedId));
    mode = "feed";
  }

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

  let rows;
  let nextCursor: string | null = null;

  if (mode === "history") {
    conds.push(eq(articles.isRead, true), isNotNull(articles.readAt));
    const cursorParam = c.req.query("cursor");
    if (cursorParam) {
      const [cr, ci] = cursorParam.split(",").map(Number);
      if (Number.isInteger(cr) && Number.isInteger(ci)) {
        conds.push(or(lt(articles.readAt, cr), and(eq(articles.readAt, cr), lt(articles.id, ci))));
      }
    }
    rows = await baseQuery.where(and(...conds)).orderBy(desc(articles.readAt), desc(articles.id)).limit(PAGE_SIZE + 1);
    const hasMore = rows.length > PAGE_SIZE;
    const last = rows[PAGE_SIZE - 1];
    if (hasMore && last) nextCursor = `${last.readAt},${last.id}`;
  } else if (mode === "feed") {
    // 源内也按 pubDate 倒序(与全局一致),游标为 publishedAt,id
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
    if (hasMore && last) nextCursor = `${last.publishedAt},${last.id}`;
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
    if (hasMore && last) nextCursor = `${last.publishedAt},${last.id}`;
  }

  return c.json({
    items: rows.slice(0, PAGE_SIZE),
    nextCursor,
    resultCount,
    unreadTotal,
    feeds: feedRows.map((f) => ({ id: f.id, title: f.title, unread: unreadByFeed.get(f.id) ?? 0 })),
  });
});

/* ---------- 订阅源 CRUD(SPA)---------- */

apiRoutes.get("/feeds", async (c) => {
  const db = createDb(c.env);
  // 按源内条目的最新发布时间倒序:pubDate 最新的源排最前
  const rows = await db
    .select()
    .from(feeds)
    .orderBy(desc(feedLatestPublishedSql), desc(feeds.id));
  const unreadRows = await db
    .select({ feedId: articles.feedId, count: sql<number>`count(*)` })
    .from(articles)
    .where(eq(articles.isRead, false))
    .groupBy(articles.feedId);
  const unreadByFeed = new Map(unreadRows.map((r) => [r.feedId, Number(r.count)]));

  return c.json({
    feeds: rows.map((f) => ({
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
    })),
  });
});

apiRoutes.post("/feeds", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { urls?: unknown };
  const raw = typeof body.urls === "string" ? body.urls : "";
  const urls = raw
    .split(/\s+/)
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u))
    .slice(0, 50);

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
  return c.json({ added });
});

apiRoutes.patch("/feeds/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const db = createDb(c.env);
  const [feed] = await db.select().from(feeds).where(eq(feeds.id, id));
  if (!feed) return c.json({ error: "未找到" }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const update: Partial<typeof feeds.$inferInsert> = {};
  if (typeof body.titleOverride === "string" || body.titleOverride === null) {
    update.titleOverride = typeof body.titleOverride === "string" && body.titleOverride.trim() ? body.titleOverride.trim() : null;
  }
  if (typeof body.fetchIntervalMin === "number") {
    update.fetchIntervalMin = Math.min(1440, Math.max(15, Math.round(body.fetchIntervalMin)));
  }
  if (typeof body.fetchFullContent === "boolean") update.fetchFullContent = body.fetchFullContent;
  if (typeof body.autoSummarize === "boolean") update.autoSummarize = body.autoSummarize;
  if (typeof body.autoTranslate === "boolean") update.autoTranslate = body.autoTranslate;

  await db.update(feeds).set(update).where(eq(feeds.id, id));
  return c.json({ ok: true });
});

apiRoutes.delete("/feeds/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const db = createDb(c.env);
  await db.delete(feeds).where(eq(feeds.id, id));
  return c.json({ ok: true });
});

/* ---------- 设置(SPA)---------- */

apiRoutes.get("/settings", (c) => {
  const row = c.get("settingsRow");
  return c.json({
    aiBaseUrl: row?.aiBaseUrl ?? "",
    aiModel: row?.aiModel ?? "",
    hasApiKey: Boolean(row?.aiApiKeyEnc),
    retentionDays: row?.retentionDays ?? 90,
    encryptionEnabled: Boolean(c.env.ENCRYPTION_KEY),
  });
});

apiRoutes.put("/settings", async (c) => {
  const db = createDb(c.env);
  const row = c.get("settingsRow");
  if (!row) return c.json({ error: "未初始化" }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const aiApiKey = typeof body.aiApiKey === "string" ? body.aiApiKey.trim() : "";
  const update: Partial<typeof settings.$inferInsert> = {
    aiBaseUrl: typeof body.aiBaseUrl === "string" ? body.aiBaseUrl.trim() : "",
    aiModel: typeof body.aiModel === "string" ? body.aiModel.trim() : "",
    retentionDays: Math.min(3650, Math.max(7, Number(body.retentionDays) || 90)),
  };
  if (aiApiKey) update.aiApiKeyEnc = await encryptText(c.env.ENCRYPTION_KEY, aiApiKey);
  await db.update(settings).set(update).where(eq(settings.id, 1));
  return c.json({ ok: true });
});

apiRoutes.post("/settings/password", async (c) => {
  const db = createDb(c.env);
  const row = c.get("settingsRow");
  if (!row?.passwordHash || !row.passwordSalt) return c.json({ error: "未初始化" }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const current = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const next = typeof body.newPassword === "string" ? body.newPassword : "";
  if (!(await verifyPassword(current, row.passwordSalt, row.passwordHash))) {
    return c.json({ error: "当前密码错误" }, 400);
  }
  if (next.length < 8) return c.json({ error: "新密码至少 8 位" }, 400);

  const { hash, salt } = await hashPassword(next);
  const sessionSecret = randomBase64(32); // 轮换即全端下线
  await db.update(settings).set({ passwordHash: hash, passwordSalt: salt, sessionSecret }).where(eq(settings.id, 1));
  const session = await createSessionValue(sessionSecret);
  c.header("set-cookie", sessionCookie(session.value, session.maxAge, requestIsSecure(c.req.raw)));
  return c.json({ ok: true });
});
