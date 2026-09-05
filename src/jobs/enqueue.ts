import type { Feed } from "../../schema";
import type { Env } from "../types";
import { enqueueJob } from "./runner";

/** 按源的 AI 开关为新文章入队(全文提取成功或跳过之后调用) */
export async function enqueueAiJobs(env: Env, feed: Feed, articleId: number, lang: string): Promise<void> {
  if (feed.autoSummarize) {
    await enqueueJob(env, "ai_article", { articleId, task: "summary" }, { key: `ai:${articleId}:summary` });
  }
  if (feed.autoTranslate && lang !== "zh") {
    await enqueueJob(env, "ai_article", { articleId, task: "translate" }, { key: `ai:${articleId}:translate` });
  }
}
