import type { FC } from "hono/jsx";
import { Layout, Nav, fmtDate } from "./layout";

export type ArticleView = {
  id: number;
  title: string;
  url: string | null;
  author: string | null;
  publishedAt: number;
  isStarred: boolean;
  isRead: boolean;
  lang: string;
  aiSummary: string | null;
  aiSummaryState: string;
  aiTranslationState: string;
};

export const ArticlePage: FC<{
  article: ArticleView;
  feed: { id: number; title: string };
  /** 与 translated_blocks 对齐的正文块 */
  blocks: { html: string; trans: string | null }[];
  aiConfigured: boolean;
}> = ({ article, feed, blocks, aiConfigured }) => {
  const translated = article.aiTranslationState === "done" && blocks.some((b) => b.trans);
  return (
    <Layout title={article.title}>
      <Nav refresh={false} />
      <main class="article" data-id={article.id}>
        <header>
          <h1>{article.title}</h1>
          <p class="meta">
            <a href={`/?filter=all&feed=${feed.id}`}>{feed.title}</a>
            {article.author && <span> · {article.author}</span>}
            <span> · {fmtDate(article.publishedAt)}</span>
            {article.url && (
              <a href={article.url} target="_blank" rel="noopener noreferrer">
                原文 ↗
              </a>
            )}
            <button
              class="icon star"
              type="button"
              data-action="toggle-star"
              data-starred={article.isStarred ? "1" : "0"}
            >
              {article.isStarred ? "★ 已收藏" : "☆ 收藏"}
            </button>
            <button class="icon" type="button" data-action="toggle-read" data-read={article.isRead ? "1" : "0"}>
              {article.isRead ? "标为未读" : "标为已读"}
            </button>
          </p>
        </header>

        <section class="ai-box" id="summary-box" data-state={article.aiSummaryState}>
          <div class="ai-head">
            <h2>AI 摘要</h2>
            {aiConfigured && article.aiSummaryState !== "done" && (
              <button class="btn" type="button" data-action="ai-summarize">
                {article.aiSummaryState === "error"
                  ? "重试摘要"
                  : article.aiSummaryState === "none"
                    ? "生成摘要"
                    : "重新生成"}
              </button>
            )}
            {!aiConfigured && <span class="hint">未配置 AI 服务(设置页)</span>}
          </div>
          <p class="ai-body" id="summary-body" hidden={article.aiSummaryState !== "done"}>
            {article.aiSummary}
          </p>
          <p class="hint" hidden={article.aiSummaryState !== "running" && article.aiSummaryState !== "queued"}>
            生成中…
          </p>
          <p class="hint error" hidden={article.aiSummaryState !== "error"}>
            生成失败,请检查 AI 设置后重试。
          </p>
        </section>

        <section class="ai-box" id="translate-box" data-state={article.aiTranslationState} hidden={article.lang === "zh"}>
          <div class="ai-head">
            <h2>翻译</h2>
            {aiConfigured && article.aiTranslationState !== "done" && (
              <button class="btn" type="button" data-action="ai-translate">
                {article.aiTranslationState === "error"
                  ? "重试翻译"
                  : article.aiTranslationState === "none"
                    ? "翻译为中文"
                    : "重新翻译"}
              </button>
            )}
            {translated && (
              <button class="btn" type="button" data-action="toggle-translation">
                只看译文
              </button>
            )}
          </div>
          <p class="hint" hidden={article.aiTranslationState !== "running" && article.aiTranslationState !== "queued"}>
            翻译中…
          </p>
          <p class="hint error" hidden={article.aiTranslationState !== "error"}>
            翻译失败,请检查 AI 设置后重试。
          </p>
        </section>

        <div class="content bilingual" id="article-content">
          {blocks.map((b) => (
            <div class="block">
              <div class="orig" dangerouslySetInnerHTML={{ __html: b.html }} />
              {b.trans && <div class="trans">{b.trans}</div>}
            </div>
          ))}
          {blocks.length === 0 && <p class="empty">(无正文,可访问原文查看)</p>}
        </div>
      </main>
    </Layout>
  );
};
