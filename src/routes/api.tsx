import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { aiProviders, articles, feeds, jobs, settings } from "../../schema";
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
import { accessConfig, accessLogoutUrl } from "../lib/access";
import { decryptText, encryptText } from "../lib/crypto";
import { createDb } from "../lib/db";
import { aiConfigs, isProviderKind } from "../lib/settings";
import { unix, type App } from "../types";
import { enqueueJob, enqueueDueFeeds, executeJobs } from "../jobs/runner";

type Action = "read" | "unread" | "star" | "unstar";

/** 列表分页大小 */
const PAGE_SIZE = 10;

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
  const cfgs = await aiConfigs(db, c.env);
  if (cfgs.length === 0) return c.json({ error: "请先在设置页配置 AI 服务" }, 400);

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

  const cfgs = await aiConfigs(db, c.env);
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
    aiConfigured: cfgs.length > 0,
  });
});

/* ---------- 手动 AI:流式直连(SSE),自动路径仍走任务队列 ---------- */

/** 摘要流:模型增量 token 实时转发,结束落库 */
apiRoutes.post("/articles/:id/summarize/stream", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "参数错误" }, 400);
  const db = createDb(c.env);
  const cfgs = await aiConfigs(db, c.env);
  if (cfgs.length === 0) return c.json({ error: "请先在设置页配置 AI 服务" }, 400);
  const [article] = await db.select().from(articles).where(eq(articles.id, id));
  if (!article) return c.json({ error: "文章不存在" }, 404);
  const plain = htmlToText(article.contentHtml ?? "");
  if (!plain) return c.json({ error: "文章没有正文" }, 400);

  await db.update(articles).set({ aiSummaryState: "running", aiSummary: null }).where(eq(articles.id, id));
  return streamSSE(c, async (stream) => {
    try {
      const summary = await chatStream(cfgs, summaryMessages(article.title, plain), (delta) => {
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
  const cfgs = await aiConfigs(db, c.env);
  if (cfgs.length === 0) return c.json({ error: "请先在设置页配置 AI 服务" }, 400);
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
        const translations = await translateGroup(cfgs, blocks, group);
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

/* ---------- AI 提供商(positon 升序 = 降级顺序)---------- */

type ProviderView = {
  id: number;
  name: string;
  kind: string;
  baseUrl: string;
  model: string;
  enabled: boolean;
  position: number;
  hasApiKey: boolean;
};

const providerView = (row: typeof aiProviders.$inferSelect): ProviderView => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  baseUrl: row.baseUrl,
  model: row.model,
  enabled: row.enabled,
  position: row.position,
  hasApiKey: Boolean(row.aiApiKeyEnc),
});

apiRoutes.get("/providers", async (c) => {
  const db = createDb(c.env);
  const rows = await db.select().from(aiProviders).orderBy(asc(aiProviders.position), asc(aiProviders.id));
  return c.json({
    providers: rows.map(providerView),
    // 前端据此决定 Workers AI 预设是否可用
    workersAiEnabled: Boolean(c.env.AI),
    encryptionEnabled: Boolean(c.env.ENCRYPTION_KEY),
  });
});

/** 新建/更新共用解析;kind=workers-ai 时忽略 base URL 与 Key */
async function readProviderBody(body: Record<string, unknown>, encryptionKey?: string) {
  if (body.kind !== undefined && !isProviderKind(body.kind)) return { error: "kind 只能是 openai 或 workers-ai" };
  const kind = isProviderKind(body.kind) ? body.kind : "openai";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const model = typeof body.model === "string" ? body.model.trim() : "";
  const baseUrl = kind === "workers-ai" ? "" : typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
  const enabled = typeof body.enabled === "boolean" ? body.enabled : true;
  const apiKeyInput = typeof body.apiKey === "string" ? body.apiKey.trim() : "";

  if (!model) return { error: "模型不能为空" };
  if (kind === "openai" && !baseUrl) return { error: "Base URL 不能为空" };

  return {
    value: {
      name: name || (kind === "workers-ai" ? "Workers AI" : "未命名提供商"),
      kind,
      baseUrl,
      model,
      enabled,
      aiApiKeyEnc: apiKeyInput ? await encryptText(encryptionKey, apiKeyInput) : null,
    },
  };
}

apiRoutes.post("/providers", async (c) => {
  const db = createDb(c.env);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const parsed = await readProviderBody(body, c.env.ENCRYPTION_KEY);
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);
  if (parsed.value.kind === "workers-ai" && !c.env.AI) return c.json({ error: "当前部署未绑定 Workers AI" }, 400);
  if (parsed.value.kind === "openai" && !parsed.value.aiApiKeyEnc) return c.json({ error: "API Key 不能为空" }, 400);

  const [last] = await db
    .select({ position: aiProviders.position })
    .from(aiProviders)
    .orderBy(desc(aiProviders.position))
    .limit(1);
  const [row] = await db
    .insert(aiProviders)
    .values({ ...parsed.value, position: (last?.position ?? -1) + 1, createdAt: unix() })
    .returning();
  return c.json({ provider: providerView(row) });
});

apiRoutes.patch("/providers/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "参数错误" }, 400);
  const db = createDb(c.env);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const parsed = await readProviderBody(body, c.env.ENCRYPTION_KEY);
  if ("error" in parsed) return c.json({ error: parsed.error }, 400);

  // Key 留空 = 保持原值;workers-ai 清空 Key
  const { aiApiKeyEnc, ...rest } = parsed.value;
  const update: Partial<typeof aiProviders.$inferInsert> = { ...rest, ...(aiApiKeyEnc ? { aiApiKeyEnc } : {}) };

  const [row] = await db.update(aiProviders).set(update).where(eq(aiProviders.id, id)).returning();
  if (!row) return c.json({ error: "提供商不存在" }, 404);
  return c.json({ provider: providerView(row) });
});

apiRoutes.delete("/providers/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "参数错误" }, 400);
  const db = createDb(c.env);
  await db.delete(aiProviders).where(eq(aiProviders.id, id));
  return c.json({ ok: true });
});

/** 拖拽排序:按传入 id 的顺序重写 position */
apiRoutes.post("/providers/reorder", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { ids?: unknown };
  const ids = Array.isArray(body.ids) ? body.ids.filter((v): v is number => Number.isInteger(v)) : [];
  if (ids.length === 0) return c.json({ error: "ids 不能为空" }, 400);
  const db = createDb(c.env);
  for (const [position, id] of ids.entries()) {
    await db.update(aiProviders).set({ position }).where(eq(aiProviders.id, id));
  }
  return c.json({ ok: true });
});

/** 连通性测试:可用表单值(未保存);Key 留空时取该提供商已存的 Key */
apiRoutes.post("/providers/test", async (c) => {
  const db = createDb(c.env);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const kind = isProviderKind(body.kind) ? body.kind : "openai";
  const model = typeof body.model === "string" ? body.model.trim() : "";
  const baseUrl = typeof body.baseUrl === "string" ? body.baseUrl.trim() : "";
  let apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";

  if (!model) return c.json({ error: "模型不能为空" }, 400);
  if (kind === "workers-ai" && !c.env.AI) return c.json({ error: "当前部署未绑定 Workers AI" }, 400);
  if (kind === "openai") {
    if (!baseUrl) return c.json({ error: "Base URL 不能为空" }, 400);
    if (!apiKey && Number.isInteger(body.id)) {
      const [row] = await db.select().from(aiProviders).where(eq(aiProviders.id, Number(body.id)));
      if (row?.aiApiKeyEnc) apiKey = await decryptText(c.env.ENCRYPTION_KEY, row.aiApiKeyEnc);
    }
    if (!apiKey) return c.json({ error: "API Key 不能为空" }, 400);
  }

  const started = Date.now();
  try {
    const reply = await chatStream(
      [{ id: 0, name: "test", kind, baseUrl, apiKey, model, gatewayToken: c.env.AI_GATEWAY_TOKEN, workersAi: c.env.AI }],
      [
        { role: "system", content: "You are a connectivity test." },
        { role: "user", content: "请只回复两个字:正常" },
      ],
      () => {},
      60_000,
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

/* ---------- 调用者身份(Cloudflare Access)---------- */

/** 前端顶栏用:显示当前 Access 用户,并给出 Access 的登出地址 */
apiRoutes.get("/me", (c) => {
  const identity = c.get("identity");
  const cfg = accessConfig(c.env);
  return c.json({
    email: identity.email,
    serviceToken: identity.serviceToken,
    accessLogoutUrl: cfg ? accessLogoutUrl(cfg.teamDomain) : null,
  });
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
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    conds.push(
      sql`(${articles.title} LIKE ${pattern} ESCAPE '\\' OR ${articles.contentHtml} LIKE ${pattern} ESCAPE '\\')`,
    );
  }

  if (mode === "history") conds.push(eq(articles.isRead, true), isNotNull(articles.readAt));

  // 分页:页码从 1 开始;总数用于渲染页码
  const pageParam = Number(c.req.query("page") ?? "1");
  const requestedPage = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;
  const pageSize = PAGE_SIZE;
  const where = conds.length > 0 ? and(...conds) : undefined;

  const [countRow] = await db
    .select({ n: sql<number>`count(*)` })
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(where);
  const total = Number(countRow?.n ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  // 手改 URL 跳到越界页时收敛到最后一页,避免空白列表
  const page = Math.min(requestedPage, totalPages);

  const rows = await db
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
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(where)
    .orderBy(...(mode === "history" ? [desc(articles.readAt), desc(articles.id)] : [desc(articles.publishedAt), desc(articles.id)]))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return c.json({
    items: rows,
    page,
    pageSize,
    total,
    totalPages,
    resultCount: q ? total : null,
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
    retentionDays: row?.retentionDays ?? 90,
    noReferrer: row?.noReferrer ?? true,
    encryptionEnabled: Boolean(c.env.ENCRYPTION_KEY),
  });
});

apiRoutes.put("/settings", async (c) => {
  const db = createDb(c.env);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const update: Partial<typeof settings.$inferInsert> = {
    retentionDays: Math.min(3650, Math.max(7, Number(body.retentionDays) || 90)),
  };
  if (typeof body.noReferrer === "boolean") update.noReferrer = body.noReferrer;
  // 单行表:没有行(全新部署)时插入,否则更新
  await db
    .insert(settings)
    .values({ id: 1, ...update })
    .onConflictDoUpdate({ target: settings.id, set: update });
  return c.json({ ok: true });
});

