import { ApiError } from "./types";
import type {
  ArticleDetail,
  ArticleListResult,
  Feed,
  Identity,
  ProviderInput,
  ProvidersResult,
  Settings,
} from "./types";

export { ApiError } from "./types";
export type { ArticleDetail, ArticleListResult, Feed, Identity, Settings } from "./types";

/** Access 会话过期:请求被 302 到登录页(或 Worker 验签失败),需要重新走一次边缘登录 */
export class AuthExpiredError extends Error {
  constructor() {
    super("Access 会话已过期,正在重新验证…");
    this.name = "AuthExpiredError";
  }
}

const RELOAD_KEY = "auth:last-reload";
const RELOAD_COOLDOWN_MS = 20_000;

/**
 * 重新加载页面以触发 Access 登录流程。带冷却,避免"配置坏了 → 无限刷新"。
 * Access 的登录跳转是同源 302,整页重载后自然会被带到登录页,登录完回到当前 URL。
 */
function reloadForAuth(): void {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? "0");
    if (Date.now() - last < RELOAD_COOLDOWN_MS) return;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // 隐私模式下 sessionStorage 不可用,照常刷新
  }
  location.reload();
}

/**
 * 请求是否是"被 Access 拦截/会话过期"。两种形态:
 * - `redirect: "manual"` 下 Access 的 302 变成 opaqueredirect(status 0)
 * - 请求直接落到 Worker 但验签失败 → 403 + Access 相关错误文案
 */
export function isAuthFailure(res: Response, errorText?: string): boolean {
  if (res.type === "opaqueredirect" || res.status === 0) return true;
  return res.status === 403 && /access/i.test(errorText ?? "");
}

/** 统一出口:关掉自动跟随跳转,把"被 Access 拦下"变成可识别的信号 */
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(path, { credentials: "same-origin", ...init, redirect: "manual" });
  if (isAuthFailure(res)) {
    reloadForAuth();
    throw new AuthExpiredError();
  }
  return res;
}

async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await apiFetch(path, {
    ...rest,
    headers: { "content-type": "application/json", ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    // Worker 自己的 Access 验签失败(403)也按会话过期处理
    if (isAuthFailure(res, data.error)) {
      reloadForAuth();
      throw new AuthExpiredError();
    }
    throw new ApiError(data.error || `HTTP ${res.status}`, res.status);
  }
  return data;
}

/** 当前 Access 用户(鉴权在边缘完成,这里只用于展示邮箱与登出入口) */
export function getMe() {
  return api<Identity>("/api/me");
}

export type ListParams = { filter: string; feed?: number; q?: string; page?: number };

export function listArticles(p: ListParams) {
  const sp = new URLSearchParams({ filter: p.filter });
  if (p.feed) sp.set("feed", String(p.feed));
  if (p.q) sp.set("q", p.q);
  if (p.page && p.page > 1) sp.set("page", String(p.page));
  return api<ArticleListResult>(`/api/articles?${sp}`);
}

export function getArticle(id: number) {
  return api<ArticleDetail>(`/api/articles/${id}`);
}

export function setArticleState(id: number, action: "read" | "unread" | "star" | "unstar") {
  return api<{ ok: true; isRead: boolean; isStarred: boolean; unreadTotal: number }>(
    `/api/articles/${id}/${action}`,
    { method: "POST" },
  );
}

export function readAll(feedId: number | null) {
  return api<{ ok: true; marked: number; unreadTotal: number }>("/api/articles/read-all", {
    method: "POST",
    json: { feedId },
  });
}

export function summarize(id: number) {
  return api<{ ok: true; state: string }>(`/api/articles/${id}/summarize`, { method: "POST" });
}

export function translate(id: number) {
  return api<{ ok: true; state: string }>(`/api/articles/${id}/translate`, { method: "POST" });
}

export function listFeeds() {
  return api<{ feeds: Feed[] }>("/api/feeds");
}

export function addFeeds(urls: string) {
  return api<{ added: number }>("/api/feeds", { method: "POST", json: { urls } });
}

export function updateFeed(
  id: number,
  patch: {
    titleOverride?: string | null;
    fetchIntervalMin?: number;
    fetchFullContent?: boolean;
    autoSummarize?: boolean;
    autoTranslate?: boolean;
  },
) {
  return api<{ ok: true }>(`/api/feeds/${id}`, { method: "PATCH", json: patch });
}

export function deleteFeed(id: number) {
  return api<{ ok: true }>(`/api/feeds/${id}`, { method: "DELETE" });
}

export function fetchFeedNow(id: number) {
  return api<{ ok: true }>(`/api/feeds/${id}/fetch`, { method: "POST" });
}

export function refreshAll() {
  return api<{ ok: true; processed: number; unreadTotal: number }>("/api/refresh", { method: "POST" });
}

export function getUnread() {
  return api<{ unreadTotal: number; feeds: { id: number; unread: number }[] }>("/api/unread");
}

export function getSettings() {
  return api<Settings>("/api/settings");
}

export function saveSettings(patch: { retentionDays: number; noReferrer: boolean }) {
  return api<{ ok: true }>("/api/settings", { method: "PUT", json: patch });
}

/* ---------------- AI 提供商 ---------------- */

export function listProviders() {
  return api<ProvidersResult>("/api/providers");
}

export function createProvider(input: ProviderInput) {
  return api<{ provider: unknown }>("/api/providers", { method: "POST", json: input });
}

export function updateProvider(id: number, input: ProviderInput) {
  return api<{ provider: unknown }>(`/api/providers/${id}`, { method: "PATCH", json: input });
}

export function deleteProvider(id: number) {
  return api<{ ok: true }>(`/api/providers/${id}`, { method: "DELETE" });
}

/** 拖拽后的顺序:数组顺序即降级顺序 */
export function reorderProviders(ids: number[]) {
  return api<{ ok: true }>("/api/providers/reorder", { method: "POST", json: { ids } });
}

export function testProvider(input: ProviderInput & { id?: number }) {
  return api<{ ok: true; message: string }>("/api/providers/test", { method: "POST", json: input });
}
