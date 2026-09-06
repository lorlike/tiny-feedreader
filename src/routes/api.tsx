import { desc, eq, sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { articles, jobs } from "../../schema";
import { chat, chatStream, chunkBlocks, htmlToText, splitBlocks, summaryMessages, translateGroup } from "../lib/ai";
import { createDb } from "../lib/db";
import { aiConfig } from "../lib/settings";
import type { App } from "../types";
import { unix } from "../types";
import { enqueueJob, enqueueDueFeeds, executeJobs } from "../jobs/runner";

type Action = "read" | "unread" | "star" | "unstar";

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

/** 轮询 AI 状态:文章状态 + 最近一次 job 的状态(捕获重试耗尽的终态失败) */
apiRoutes.get("/articles/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.json({ error: "参数错误" }, 400);
  const db = createDb(c.env);

  const [article] = await db
    .select({
      aiSummaryState: articles.aiSummaryState,
      aiSummary: articles.aiSummary,
      aiTranslationState: articles.aiTranslationState,
    })
    .from(articles)
    .where(eq(articles.id, id));
  if (!article) return c.json({ error: "文章不存在" }, 404);

  const latest = async (key: string): Promise<string | null> => {
    const [job] = await db.select({ status: jobs.status }).from(jobs).where(eq(jobs.key, key)).orderBy(desc(jobs.id)).limit(1);
    return job?.status ?? null;
  };

  return c.json({
    ok: true,
    ...article,
    summaryJobStatus: await latest(`ai:${id}:summary`),
    translateJobStatus: await latest(`ai:${id}:translate`),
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
