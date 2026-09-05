import { createDb } from "./lib/db";
import { loadSettings } from "./lib/settings";
import { unix, type Env } from "./types";
import { enqueueDueFeeds, executeJobs } from "./jobs/runner";

/** 每分钟调度 tick:到期源入队 + 执行一小批 job(控制单次 CPU) */
export async function runTick(env: Env, jobLimit = 5): Promise<number> {
  await enqueueDueFeeds(env);
  return executeJobs(env, jobLimit);
}

/** 每日清理:已读且超期的文章删除(星标永久保留),顺带清掉旧 job 记录 */
export async function runPrune(env: Env): Promise<void> {
  const db = createDb(env);
  const row = await loadSettings(db);
  const days = Math.max(7, row?.retentionDays ?? 90);
  const cutoff = unix() - days * 86400;

  await env.DB.prepare("DELETE FROM articles WHERE is_starred = 0 AND is_read = 1 AND created_at < ?").bind(cutoff).run();
  await env.DB.prepare("DELETE FROM jobs WHERE status = 'done' AND run_at < ?").bind(unix() - 7 * 86400).run();
  await env.DB.prepare("DELETE FROM jobs WHERE status = 'error' AND created_at < ?").bind(unix() - 30 * 86400).run();
}
