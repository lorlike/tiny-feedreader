import type { FC } from "hono/jsx";
import { Flash, Layout, Nav, fmtDate } from "./layout";

export type FeedLink = { id: number; title: string; unread: number };
export type ListItem = {
  id: number;
  title: string;
  feedTitle: string;
  publishedAt: number;
  readAt: number | null;
  isRead: boolean;
  isStarred: boolean;
};

const FILTERS: { key: string; label: string }[] = [
  { key: "unread", label: "未读" },
  { key: "all", label: "全部" },
  { key: "starred", label: "收藏" },
  { key: "history", label: "历史" },
];

export const ListPage: FC<{
  filter: string;
  activeFeed: number | null;
  q: string;
  resultCount: number | null;
  feeds: FeedLink[];
  items: ListItem[];
  moreHref: string | null;
  unreadTotal: number;
  msg?: string;
}> = ({ filter, activeFeed, q, resultCount, feeds, items, moreHref, unreadTotal, msg }) => {
  const historyMode = filter === "history";
  return (
  <Layout title="文章">
    <Nav />
    <Flash msg={msg} />
    <div class="shell">
      <aside class="sidebar" id="sidebar">
        <form class="search" method="get" action="/">
          {activeFeed && <input type="hidden" name="feed" value={activeFeed} />}
          <input type="search" name="q" value={q} placeholder="搜索标题与正文…" />
        </form>
        <div class="views">
          {FILTERS.map((f) => (
            <a href={`/?filter=${f.key}`} class={filter === f.key && activeFeed === null ? "active" : ""}>
              {f.label}
              {f.key === "unread" && unreadTotal > 0 && <span class="badge">{unreadTotal}</span>}
            </a>
          ))}
        </div>
        <div class="feedlist">
          {feeds.map((f) => (
            <a href={`/?filter=all&feed=${f.id}`} class={activeFeed === f.id ? "active" : ""}>
              <span class="feedname">{f.title}</span>
              {f.unread > 0 && <span class="badge">{f.unread}</span>}
            </a>
          ))}
          {feeds.length === 0 && <p class="hint">还没有订阅源,<a href="/feeds">去添加 →</a></p>}
        </div>
      </aside>
      <main class="main">
        {filter !== "history" && filter !== "starred" && (
          <div class="list-actions">
            <button class="btn" type="button" data-action="read-all" data-feed={activeFeed ?? ""}>
              {activeFeed ? "此源全部标为已读" : "全部标为已读"}
            </button>
          </div>
        )}
        {q && (
          <p class="search-hint">
            搜索 “{q}”:{resultCount ?? 0} 条结果
            <a href={`/?filter=${filter}${activeFeed ? `&feed=${activeFeed}` : ""}`}>清除</a>
          </p>
        )}
        <ul class="list" id="article-list">
          {items.map((a) => (
            <li class={a.isRead ? "read" : "unread"} data-id={a.id}>
              <button
                class="icon star"
                type="button"
                data-action="toggle-star"
                data-starred={a.isStarred ? "1" : "0"}
                aria-label="收藏"
              >
                {a.isStarred ? "★" : "☆"}
              </button>
              <a class="item-link" href={`/article/${a.id}`}>
                <span class="feedname">{a.feedTitle}</span>
                <span class="title">{a.title}</span>
                <time>{fmtDate(historyMode ? (a.readAt ?? a.publishedAt) : a.publishedAt)}</time>
              </a>
              <button class="icon" type="button" data-action="toggle-read" data-read={a.isRead ? "1" : "0"} aria-label="已读">
                {a.isRead ? "○" : "●"}
              </button>
            </li>
          ))}
        </ul>
        {items.length === 0 && (
          <p class="empty">{historyMode ? "还没有浏览记录。" : "这里空空如也。"}</p>
        )}
        {moreHref && (
          <a class="more" href={moreHref}>
            更多文章 →
          </a>
        )}
      </main>
    </div>
  </Layout>
  );
};
