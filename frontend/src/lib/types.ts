/** 与 Worker API 对应的类型 */
export type Session = { initialized: boolean; authenticated: boolean };

export type FeedLink = { id: number; title: string; unread: number };

export type ArticleListItem = {
  id: number;
  title: string;
  publishedAt: number;
  readAt: number | null;
  isRead: boolean;
  isStarred: boolean;
  feedTitle: string;
};

export type ArticleListResult = {
  items: ArticleListItem[];
  nextCursor: string | null;
  resultCount: number | null;
  unreadTotal: number;
  feeds: FeedLink[];
};

export type ArticleBlock = { html: string; trans: string | null };

export type ArticleDetail = {
  article: {
    id: number;
    title: string;
    url: string | null;
    author: string | null;
    publishedAt: number;
    isStarred: boolean;
    isRead: boolean;
    lang: string;
    aiSummary: string | null;
    aiSummaryState: "none" | "queued" | "running" | "done" | "error";
    aiTranslationState: "none" | "queued" | "running" | "done" | "error";
  };
  feed: { id: number; title: string };
  blocks: ArticleBlock[];
  aiConfigured: boolean;
};

export type Feed = {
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

export type Settings = {
  aiBaseUrl: string;
  aiModel: string;
  hasApiKey: boolean;
  retentionDays: number;
  encryptionEnabled: boolean;
};

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
