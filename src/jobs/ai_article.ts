import { eq } from "drizzle-orm";
import { articles } from "../../schema";
import { AiError, chunkBlocks, htmlToText, splitBlocks, summarize, translateGroup } from "../lib/ai";
import { createDb, type Db } from "../lib/db";
import { aiConfig, loadSettings } from "../lib/settings";
import type { Env } from "../types";

/** 单篇文章摘要用的正文上限(字符) */
const SUMMARY_SOURCE_LIMIT = 8000;

export async function handleAiArticle(env: Env, { articleId, task }: { articleId: number; task: "summary" | "translate" }): Promise<void> {
  const db = createDb(env);
  const [article] = await db.select().from(articles).where(eq(articles.id, articleId));
  if (!article) return; // 文章已被删除

  const settingsRow = await loadSettings(db);
  const cfg = await aiConfig(db, settingsRow, env.ENCRYPTION_KEY, env.AI_GATEWAY_TOKEN);
  if (!cfg) {
    await setState(db, articleId, task, "error");
    return;
  }

  if (task === "summary") {
    const plain = htmlToText(article.contentHtml ?? "");
    if (!plain) {
      await setState(db, articleId, "summary", "error");
      return;
    }
    await setState(db, articleId, "summary", "running");
    try {
      const summary = await summarize(cfg, article.title, plain.slice(0, SUMMARY_SOURCE_LIMIT));
      await db.update(articles).set({ aiSummary: summary, aiSummaryState: "done" }).where(eq(articles.id, articleId));
    } catch (e) {
      await handleAiError(db, articleId, "summary", e);
    }
    return;
  }

  // task === "translate"
  if (article.lang === "zh" || !article.contentHtml) {
    await setState(db, articleId, "translate", "done");
    return;
  }
  await setState(db, articleId, "translate", "running");
  try {
    const blocks = splitBlocks(article.contentHtml);
    const previous: unknown = article.translatedBlocks ? JSON.parse(article.translatedBlocks) : [];
    const result: (string | null)[] = Array.from({ length: blocks.length }, (_, i) => {
      const v = Array.isArray(previous) ? previous[i] : null;
      return typeof v === "string" && v.trim() ? v : null;
    });

    for (const group of chunkBlocks(blocks)) {
      if (group.every((i) => result[i] !== null)) continue; // 断点续翻
      const translations = await translateGroup(cfg, blocks, group);
      translations.forEach((v, k) => {
        result[group[k]] = v;
      });
      // 逐批增量落库,中断后可续
      await db.update(articles).set({ translatedBlocks: JSON.stringify(result) }).where(eq(articles.id, articleId));
    }
    await setState(db, articleId, "translate", "done");
  } catch (e) {
    await handleAiError(db, articleId, "translate", e);
  }
}

async function setState(db: Db, articleId: number, task: "summary" | "translate", state: string): Promise<void> {
  await db
    .update(articles)
    .set(task === "summary" ? { aiSummaryState: state } : { aiTranslationState: state })
    .where(eq(articles.id, articleId));
}

/** 瞬时错误(429/5xx):状态退回 queued 并抛出,由 job 退避重试;其余错误落 error 终态 */
async function handleAiError(db: Db, articleId: number, task: "summary" | "translate", e: unknown): Promise<never> {
  await setState(db, articleId, task, e instanceof AiError && e.transient ? "queued" : "error");
  throw e;
}
