import { ApiError } from "./types";
import type {
  ArticleDetail,
  ArticleListResult,
  Feed,
  Session,
  Settings,
} from "./types";

export { ApiError } from "./types";
export type { ArticleDetail, ArticleListResult, Feed, Session, Settings } from "./types";

async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const res = await fetch(path, {
    ...rest,
    headers: { "content-type": "application/json", ...(rest.headers ?? {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(data.error || `HTTP ${res.status}`, res.status);
  return data;
}

export function getSession() {
  return api<Session>("/api/session");
}

export function setup(password: string) {
  return api<{ ok: true }>("/api/setup", { method: "POST", json: { password } });
}

export function login(password: string) {
  return api<{ ok: true }>("/api/login", { method: "POST", json: { password } });
}

export function logout() {
  return api<{ ok: true }>("/api/logout", { method: "POST" });
}

export type ListParams = { filter: string; feed?: number; q?: string; cursor?: string };

export function listArticles(p: ListParams) {
  const sp = new URLSearchParams({ filter: p.filter });
  if (p.feed) sp.set("feed", String(p.feed));
  if (p.q) sp.set("q", p.q);
  if (p.cursor) sp.set("cursor", p.cursor);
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

export function saveSettings(patch: {
  aiBaseUrl: string;
  aiApiKey?: string;
  aiModel: string;
  retentionDays: number;
}) {
  return api<{ ok: true }>("/api/settings", { method: "PUT", json: patch });
}

export function changePassword(currentPassword: string, newPassword: string) {
  return api<{ ok: true }>("/api/settings/password", {
    method: "POST",
    json: { currentPassword, newPassword },
  });
}

export function testAi(payload: { ai_base_url: string; ai_api_key: string; ai_model: string }) {
  return api<{ ok: true; message: string }>("/api/settings/test-ai", { method: "POST", json: payload });
}
