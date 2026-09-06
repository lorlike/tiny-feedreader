import { lte } from "drizzle-orm";
import { feeds } from "../../schema";
import { createDb } from "../lib/db";
import { unix, type Env } from "../types";
import { handleAiArticle } from "./ai_article";
import { handleExtractArticle } from "./extract_article";
import { handleFetchFeed, type PendingItem } from "./fetch_feed";

const MAX_ATTEMPTS = 5;
/** 领取后视为租约到期的时间;超时的 running 任务会被重新领取 */
const LEASE_SECONDS = 300;

export async function enqueueJob(
  env: Env,
  type: string,
  payload: Record<string, unknown>,
  opts: { runAt?: number; key?: string | null } = {},
): Promise<void> {
  const { key = null, runAt = unix() } = opts;
  if (key) {
    const existing = await env.DB.prepare("SELECT id FROM jobs WHERE key = ? AND status IN ('pending', 'running') LIMIT 1")
      .bind(key)
      .first();
    if (existing) return;
  }
  await env.DB.prepare("INSERT INTO jobs (type, key, payload, run_at, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)")
    .bind(type, key, JSON.stringify(payload), runAt, unix())
    .run();
}

/** 把到期待抓的源入队(tick 与手动刷新共用) */
export async function enqueueDueFeeds(env: Env): Promise<void> {
  const db = createDb(env);
  const due = await db.select({ id: feeds.id }).from(feeds).where(lte(feeds.nextFetchAt, unix()));
  for (const feed of due) {
    await enqueueJob(env, "fetch_feed", { feedId: feed.id }, { key: `fetch_feed:${feed.id}` });
  }
}

type ClaimedJob = { id: number; type: string; payload: string; attempts: number };

/** 领取并顺序执行一批 job,返回本批处理数量 */
export async function executeJobs(env: Env, limit: number): Promise<number> {
  const now = unix();
  const claim = await env.DB.prepare(
    `UPDATE jobs SET status = 'running', run_at = ?, attempts = attempts + 1
     WHERE id IN (
       SELECT id FROM jobs
       WHERE status IN ('pending', 'running') AND run_at <= ?
       ORDER BY run_at
       LIMIT ?
     )
     RETURNING id, type, payload, attempts`,
  )
    .bind(now + LEASE_SECONDS, now, limit)
    .all<ClaimedJob>();

  const rows = claim.results ?? [];
  for (const row of rows) {
    try {
      await runJob(env, row.type, JSON.parse(row.payload || "{}") as Record<string, unknown>);
      await env.DB.prepare("UPDATE jobs SET status = 'done', last_error = NULL WHERE id = ?").bind(row.id).run();
    } catch (e) {
      const message = String(e instanceof Error ? e.message : e).slice(0, 500);
      if (row.attempts >= MAX_ATTEMPTS) {
        await env.DB.prepare("UPDATE jobs SET status = 'error', last_error = ? WHERE id = ?").bind(message, row.id).run();
      } else {
        // 指数退避:2/4/8/16/32 分钟
        const backoff = Math.min(60 * 2 ** (row.attempts - 1), 3600);
        await env.DB.prepare("UPDATE jobs SET status = 'pending', run_at = ?, last_error = ? WHERE id = ?")
          .bind(now + backoff, message, row.id)
          .run();
      }
    }
  }
  return rows.length;
}

async function runJob(env: Env, type: string, payload: Record<string, unknown>): Promise<void> {
  switch (type) {
    case "fetch_feed":
      // fetch_feed 的续跑入队由 handler 自管(需携带暂存条目)
      await handleFetchFeed(env, payload as unknown as { feedId: number; items?: PendingItem[] });
      return;
    case "extract_article":
      await handleExtractArticle(env, payload as unknown as { articleId: number });
      return;
    case "ai_article":
      await handleAiArticle(env, payload as unknown as { articleId: number; task: "summary" | "translate" });
      return;
    default:
      throw new Error(`未知任务类型:${type}`);
  }
}
