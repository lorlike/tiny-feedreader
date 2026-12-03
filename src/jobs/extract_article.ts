import { eq } from "drizzle-orm";
import { articles, feeds } from "../../schema";
import { htmlToText } from "../lib/ai";
import { createDb } from "../lib/db";
import { sha256Hex } from "../lib/crypto";
import { fetchLimited } from "../lib/http";
import { detectLang } from "../lib/lang";
import { normalizeMath } from "../lib/math";
import { extractArticle } from "../lib/readability";
import { sanitizeHtml } from "../lib/sanitize";
import { unix, type Env } from "../types";
import { enqueueAiJobs } from "./enqueue";

/** 全文提取失败时保留的最低正文长度(防 Readability 误提取) */
const MIN_TEXT_LENGTH = 50;

export async function handleExtractArticle(env: Env, { articleId }: { articleId: number }): Promise<void> {
  const db = createDb(env);
  const [row] = await db
    .select({ article: articles, feed: feeds })
    .from(articles)
    .innerJoin(feeds, eq(articles.feedId, feeds.id))
    .where(eq(articles.id, articleId));
  if (!row) return; // 文章已被删除(清理/删源)

  const { article, feed } = row;

  if (article.url) {
    let extracted: ReturnType<typeof extractArticle> = null;
    try {
      const res = await fetchLimited(article.url, {
        accept: "text/html,application/xhtml+xml,*/*",
      });
      const contentType = res.headers.get("content-type") ?? "";
      if (res.ok && (contentType === "" || contentType.includes("html"))) {
        extracted = extractArticle(res.text, article.url);
      }
    } catch {
      // 抓取失败:保留 feed 自带内容,不重试
    }

    if (extracted) {
      const contentHtml = sanitizeHtml(normalizeMath(extracted.contentHtml), article.url);
      if (htmlToText(contentHtml).length >= MIN_TEXT_LENGTH) {
        const lang = detectLang(extracted.text);
        await db
          .update(articles)
          .set({
            contentHtml,
            contentHash: await sha256Hex(contentHtml),
            lang,
            // 内容已变化,旧 AI 结果作废
            aiSummary: null,
            aiSummaryState: "none",
            translatedBlocks: null,
            aiTranslationState: "none",
          })
          .where(eq(articles.id, articleId));
        article.lang = lang;
      }
    }
  }

  // 无论提取成功与否,都按源开关接续 AI 任务
  await enqueueAiJobs(env, feed, articleId, article.lang);
}
