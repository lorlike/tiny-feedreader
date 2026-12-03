import { eq, sql } from "drizzle-orm";
import { articles, feeds } from "../../schema";
import { htmlToText } from "../lib/ai";
import { sha256Hex } from "../lib/crypto";
import { parseFeed, type NormalizedItem } from "../lib/feedparse";
import { fetchLimited } from "../lib/http";
import { detectLang } from "../lib/lang";
import { normalizeMath } from "../lib/math";
import { sanitizeHtml } from "../lib/sanitize";
import { createDb } from "../lib/db";
import { unix, type Env } from "../types";
import { enqueueAiJobs } from "./enqueue";
import { enqueueJob } from "./runner";

/** 单次最多处理的新/变更条数,防止单 job CPU 超限;剩余条目暂存进续跑任务 */
const CHUNK = 5;
/** 正文短于该字数视为源只给摘要,值得全文提取 */
const TRUNCATED_THRESHOLD = 500;
/** 抓取失败后源级别的重试间隔(配合 job 自身退避,避免坏源被反复入队) */
const ERROR_RETRY_SECONDS = 15 * 60;
/** 暂存进续跑任务的单条正文上限,防止 payload 过大 */
const STASH_CONTENT_LIMIT = 64 * 1024;

/** 待入库条目:首次抓取来自源解析,续跑任务来自 payload 暂存 */
export type PendingItem = NormalizedItem & { isNew: boolean; articleId?: number; hash?: string };

/**
 * 抓取单个订阅源。
 * 首次执行:抓取并解析源,处理前 CHUNK 条,剩余条目整体暂存进续跑任务的
 * payload(不能靠重新抓源续跑——源对未变化的文件会返回 304,剩余条目将永远
 * 无法入库);续跑执行:直接使用暂存条目,不访问网络。
 * 返回 true 表示还有剩余,由 runner 在本任务标记 done 后重新入队。
 */
export async function handleFetchFeed(env: Env, { feedId, items }: { feedId: number; items?: PendingItem[] }): Promise<boolean> {
  const db = createDb(env);
  const [feed] = await db.select().from(feeds).where(eq(feeds.id, feedId));
  if (!feed) return false; // 源已被删除,任务自然作废

  const now = unix();
  let pending: PendingItem[];
  let parsedFeed: ReturnType<typeof parseFeed> | null = null;
  let resEtag: string | null = null;
  let resLastModified: string | null = null;

  if (items && items.length > 0) {
    // 续跑:条目由上一个任务暂存,无需访问网络(源可能对未变化文件返回 304)
    pending = items;
  } else {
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
      return false;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    parsedFeed = parseFeed(res.text);
    resEtag = res.headers.get("etag");
    resLastModified = res.headers.get("last-modified");

    // 识别新条目与内容有变化的条目
    const existing = await db
      .select({ guid: articles.guid, hash: articles.contentHash, id: articles.id })
      .from(articles)
      .where(eq(articles.feedId, feedId));
    const existMap = new Map(existing.map((r) => [r.guid, r]));

    pending = [];
    for (const item of parsedFeed.items) {
      const hash = await sha256Hex(item.contentHtml ?? "");
      const prev = existMap.get(item.guid);
      if (!prev) pending.push({ ...item, isNew: true, hash });
      else if (prev.hash !== null && prev.hash !== hash)
        pending.push({ ...item, isNew: false, articleId: prev.id, hash });
    }
  }

  // 本批处理头部 CHUNK 条
  const slice = pending.slice(0, CHUNK);
  for (const entry of slice) {
    const contentHtml = entry.contentHtml
      ? sanitizeHtml(normalizeMath(entry.contentHtml), entry.url ?? feed.siteUrl ?? feed.url)
      : null;
    const lang = contentHtml ? detectLang(htmlToText(contentHtml)) : "other";
    const publishedAt = entry.publishedAt ?? now;

    let articleId: number;
    if (entry.isNew) {
      const inserted = await db
        .insert(articles)
        .values({
          feedId,
          guid: entry.guid,
          url: entry.url,
          title: entry.title || "(无标题)",
          author: entry.author,
          publishedAt,
          createdAt: now,
          contentHash: entry.hash ?? null,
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
          title: entry.title || "(无标题)",
          contentHash: entry.hash ?? null,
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
    if (feed.fetchFullContent && entry.url && textLen < TRUNCATED_THRESHOLD) {
      // 源疑似只给摘要:先全文提取,提取完成后由 extract 任务按源开关接 AI
      await enqueueJob(env, "extract_article", { articleId }, { key: `extract:${articleId}` });
    } else {
      await enqueueAiJobs(env, feed, articleId, lang);
    }
  }

  const rest = pending.slice(slice.length);
  const hasMore = rest.length > 0;

  if (parsedFeed) {
    // 仅真实抓取过源时刷新源元数据;续跑只推进调度时间
    await db
      .update(feeds)
      .set({
        lastFetchAt: now,
        nextFetchAt: hasMore ? now : now + feed.fetchIntervalMin * 60,
        etag: resEtag ?? feed.etag,
        lastModified: resLastModified ?? feed.lastModified,
        errorCount: 0,
        lastError: null,
        title: feed.title ?? parsedFeed.title,
        description: feed.description ?? parsedFeed.description,
        siteUrl: feed.siteUrl ?? parsedFeed.siteUrl,
      })
      .where(eq(feeds.id, feedId));
  } else {
    await db.update(feeds).set({ nextFetchAt: hasMore ? now : now + feed.fetchIntervalMin * 60 }).where(eq(feeds.id, feedId));
  }

  if (hasMore) {
    // 剩余条目随 payload 暂存;超长正文截断(截断源可由全文提取补全)。
    // 直接 INSERT 绕过去重:此刻本任务仍处于 running,enqueueJob 会把它误判为重复
    const stashed: PendingItem[] = rest.map((it) => ({
      ...it,
      contentHtml: it.contentHtml ? it.contentHtml.slice(0, STASH_CONTENT_LIMIT) : null,
    }));
    await env.DB.prepare(
      "INSERT INTO jobs (type, key, payload, run_at, status, created_at) VALUES ('fetch_feed', ?, ?, ?, 'pending', ?)",
    )
      .bind(`fetch_feed:${feedId}`, JSON.stringify({ feedId, items: stashed }), now, now)
      .run();
  }

  return hasMore;
}
