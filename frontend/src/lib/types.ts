/** 与 Worker API 对应的类型 */

/** 已通过 Cloudflare Access 验签的调用者 */
export type Identity = {
  email: string;
  serviceToken: boolean;
  /** Access 的登出地址;本地开发(未配置 Access)为 null */
  accessLogoutUrl: string | null;
};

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
  /** 部署已绑定 Workers AI:模型名填 @cf/… 即可用,无需 Base URL / Key */
  workersAiEnabled: boolean;
};

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
