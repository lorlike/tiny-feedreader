import type { FC } from "hono/jsx";
import { Flash, Layout, Nav, fmtDate } from "./layout";

export type FeedRow = {
  id: number;
  title: string;
  url: string;
  fetchIntervalMin: number;
  fetchFullContent: boolean;
  autoSummarize: boolean;
  autoTranslate: boolean;
  unread: number;
  lastFetchAt: number | null;
  errorCount: number;
  lastError: string | null;
};

export const FeedsPage: FC<{ feeds: FeedRow[]; msg?: string }> = ({ feeds, msg }) => (
  <Layout title="订阅源">
    <Nav refresh={false} />
    <Flash msg={msg} />
    <main class="page">
      <h1>订阅源</h1>
      <section class="card">
        <h2>添加订阅</h2>
        <form method="post" action="/feeds">
          <label>
            Feed 地址(每行一条,可批量)
            <textarea name="urls" rows={4} required placeholder={"https://example.com/feed.xml\nhttps://other.example/rss"} />
          </label>
          <button class="btn primary" type="submit">
            添加
          </button>
        </form>
      </section>

      <ul class="feeds">
        {feeds.map((f) => (
          <li class={f.errorCount > 0 ? "feed error" : "feed"} data-id={f.id}>
            <div class="feed-main">
              <a class="feed-title" href={`/?filter=all&feed=${f.id}`}>
                {f.title}
                {f.unread > 0 && <span class="badge">{f.unread}</span>}
              </a>
              <span class="url">{f.url}</span>
              <span class="meta">
                每 {f.fetchIntervalMin} 分钟抓取
                {f.lastFetchAt ? ` · 上次 ${fmtDate(f.lastFetchAt)}` : " · 尚未抓取"}
                {f.fetchFullContent && " · 全文提取"}
                {f.autoSummarize && " · 自动摘要"}
                {f.autoTranslate && " · 自动翻译"}
              </span>
              {f.lastError && <span class="error">出错:{f.lastError}</span>}
            </div>
            <div class="feed-actions">
              <button class="btn" type="button" data-action="fetch-feed" data-id={f.id}>
                抓取
              </button>
              <a class="btn" href={`/feeds/${f.id}`}>
                编辑
              </a>
              <form method="post" action={`/feeds/${f.id}/delete`} class="inline" data-confirm="确定删除该订阅源及其所有文章?">
                <button class="btn danger" type="submit">
                  删除
                </button>
              </form>
            </div>
          </li>
        ))}
        {feeds.length === 0 && <li class="empty">还没有订阅源,用上面的表单添加吧。</li>}
      </ul>
    </main>
  </Layout>
);

export const FeedEditPage: FC<{
  feed: {
    id: number;
    url: string;
    title: string;
    titleOverride: string;
    fetchIntervalMin: number;
    fetchFullContent: boolean;
    autoSummarize: boolean;
    autoTranslate: boolean;
  };
  msg?: string;
}> = ({ feed, msg }) => (
  <Layout title="编辑订阅源">
    <Nav refresh={false} />
    <Flash msg={msg} />
    <main class="page narrow">
      <h1>编辑订阅源</h1>
      <section class="card">
        <p class="meta">
          {feed.title}(<span class="url">{feed.url}</span>)
        </p>
        <form method="post" action={`/feeds/${feed.id}`}>
          <label>
            显示名称(留空使用 feed 自带标题)
            <input type="text" name="title_override" value={feed.titleOverride} />
          </label>
          <label>
            抓取间隔
            <select name="fetch_interval_min">
              {[
                [15, "15 分钟"],
                [30, "30 分钟"],
                [60, "1 小时"],
                [180, "3 小时"],
                [360, "6 小时"],
                [720, "12 小时"],
                [1440, "每天"],
              ].map(([v, label]) => (
                <option value={v} selected={feed.fetchIntervalMin === v}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label class="check">
            <input type="checkbox" name="fetch_full_content" checked={feed.fetchFullContent} />
            全文提取(源只给摘要时,抓取原文页正文)
          </label>
          <label class="check">
            <input type="checkbox" name="auto_summarize" checked={feed.autoSummarize} />
            自动摘要(新文章入库时调用 AI 生成摘要)
          </label>
          <label class="check">
            <input type="checkbox" name="auto_translate" checked={feed.autoTranslate} />
            自动翻译(新文章入库时调用 AI 翻译,非中文源生效)
          </label>
          <button class="btn primary" type="submit">
            保存
          </button>
        </form>
      </section>
      <p class="hint">
        <a href="/feeds">← 返回订阅源列表</a>
      </p>
    </main>
  </Layout>
);
