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
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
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
  retentionDays: number;
  /** 页面是否下发 Referrer-Policy: no-referrer(图床常拦第三方 referer) */
  noReferrer: boolean;
  encryptionEnabled: boolean;
};

/** AI 提供商;列表顺序(position 升序)就是降级顺序 */
export type AiProvider = {
  id: number;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  enabled: boolean;
  position: number;
  hasApiKey: boolean;
};

export type ProviderKind = "openai" | "workers-ai";

export type ProvidersResult = {
  providers: AiProvider[];
  /** 部署是否绑定了 Workers AI([ai] binding) */
  workersAiEnabled: boolean;
  encryptionEnabled: boolean;
};

export type ProviderInput = {
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  model: string;
  enabled: boolean;
  /** 留空表示保持原 Key */
  apiKey?: string;
};

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
