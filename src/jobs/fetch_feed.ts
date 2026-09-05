import { eq, sql } from "drizzle-orm";
import { articles, feeds } from "../../schema";
import { htmlToText } from "../lib/ai";
import { sha256Hex } from "../lib/crypto";
import { parseFeed } from "../lib/feedparse";
import { fetchLimited } from "../lib/http";
import { detectLang } from "../lib/lang";
import { sanitizeHtml } from "../lib/sanitize";
import { createDb } from "../lib/db";
import { unix, type Env } from "../types";
import { enqueueAiJobs } from "./enqueue";
import { enqueueJob } from "./runner";

/** 单次最多处理的新/变更条数,防止单 job CPU 超限;余量经游标分片续跑 */
const CHUNK = 8;
/** 正文短于该字数视为源只给摘要,值得全文提取 */
const TRUNCATED_THRESHOLD = 500;
/** 抓取失败后源级别的重试间隔(配合 job 自身退避,避免坏源被反复入队) */
const ERROR_RETRY_SECONDS = 15 * 60;

export async function handleFetchFeed(env: Env, { feedId, cursor = 0 }: { feedId: number; cursor?: number }): Promise<void> {
  const db = createDb(env);
  const [feed] = await db.select().from(feeds).where(eq(feeds.id, feedId));
  if (!feed) return; // 源已被删除,任务自然作废

  const now = unix();
  const headers: Record<string, string> = {
    accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
  };
  if (feed.etag) headers["if-none-match"] = feed.etag;
  if (feed.lastModified) headers["if-modified-since"] = feed.lastModified;

  let res;
  try {
    res = await fetchLimited(feed.url, headers);
  } catch (e) {
    await db
      .update(feeds)
      .set({ errorCount: sql`${feeds.errorCount} + 1`, lastError: String(e instanceof Error ? e.message : e).slice(0, 300), nextFetchAt: now + ERROR_RETRY_SECONDS })
      .where(eq(feeds.id, feedId));
    throw e;
  }

  if (res.status === 304) {
    await db
      .update(feeds)
      .set({ lastFetchAt: now, nextFetchAt: now + feed.fetchIntervalMin * 60, errorCount: 0, lastError: null })
      .where(eq(feeds.id, feedId));
    return;
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const parsedFeed = parseFeed(res.text);

  // 识别新条目与内容有变化的条目
  const existing = await db
    .select({ guid: articles.guid, hash: articles.contentHash, id: articles.id })
    .from(articles)
    .where(eq(articles.feedId, feedId));
  const existMap = new Map(existing.map((r) => [r.guid, r]));

  type Pending = { guid: string; isNew: boolean; articleId?: number };
  const pending: Pending[] = [];
  for (const item of parsedFeed.items) {
    const hash = await sha256Hex(item.contentHtml ?? "");
    const prev = existMap.get(item.guid);
    if (!prev) pending.push({ guid: item.guid, isNew: true });
    else if (prev.hash !== null && prev.hash !== hash) pending.push({ guid: item.guid, isNew: false, articleId: prev.id });
  }

  // 游标分片:本批最多 CHUNK 条,其余由下一个 fetch_feed 任务续跑
  const slice = pending.slice(cursor, cursor + CHUNK);
  for (const entry of slice) {
    const item = parsedFeed.items.find((i) => i.guid === entry.guid)!;
    const hash = await sha256Hex(item.contentHtml ?? "");
    const contentHtml = item.contentHtml ? sanitizeHtml(item.contentHtml, item.url ?? feed.siteUrl ?? feed.url) : null;
    const lang = contentHtml ? detectLang(htmlToText(contentHtml)) : "other";
    const publishedAt = item.publishedAt ?? now;

    let articleId: number;
    if (entry.isNew) {
      const inserted = await db
        .insert(articles)
        .values({
          feedId,
          guid: entry.guid,
          url: item.url,
          title: item.title || "(无标题)",
          author: item.author,
          publishedAt,
          createdAt: now,
          contentHash: hash,
          contentHtml,
          lang,
        })
        .onConflictDoNothing()
        .returning({ id: articles.id });
      const newId = inserted[0]?.id;
      if (!newId) continue; // 并发下已被其他任务插入
      articleId = newId;
    } else {
      // 内容有更新:作废旧 AI 结果,保留阅读状态
      articleId = entry.articleId!;
      await db
        .update(articles)
        .set({
          title: item.title || "(无标题)",
          contentHash: hash,
          contentHtml,
          lang,
          aiSummary: null,
          aiSummaryState: "none",
          translatedBlocks: null,
          aiTranslationState: "none",
        })
        .where(eq(articles.id, articleId));
    }

    const textLen = contentHtml ? htmlToText(contentHtml).length : 0;
    if (feed.fetchFullContent && item.url && textLen < TRUNCATED_THRESHOLD) {
      // 源疑似只给摘要:先全文提取,提取完成后由 extract 任务按源开关接 AI
      await enqueueJob(env, "extract_article", { articleId }, { key: `extract:${articleId}` });
    } else {
      await enqueueAiJobs(env, feed, articleId, lang);
    }
  }

  const remaining = pending.length - (cursor + slice.length);
  if (remaining > 0) {
    await enqueueJob(env, "fetch_feed", { feedId, cursor: cursor + slice.length }, { key: `fetch_feed:${feedId}:${cursor + slice.length}` });
  }

  await db
    .update(feeds)
    .set({
      lastFetchAt: now,
      nextFetchAt: remaining > 0 ? now : now + feed.fetchIntervalMin * 60,
      etag: res.headers.get("etag") ?? feed.etag,
      lastModified: res.headers.get("last-modified") ?? feed.lastModified,
      errorCount: 0,
      lastError: null,
      title: feed.title ?? parsedFeed.title,
      description: feed.description ?? parsedFeed.description,
      siteUrl: feed.siteUrl ?? parsedFeed.siteUrl,
    })
    .where(eq(feeds.id, feedId));
}
