import { asc, eq } from "drizzle-orm";
import type { Settings } from "../../schema";
import { aiProviders, settings } from "../../schema";
import type { Db } from "./db";
import { decryptText } from "./crypto";

export async function loadSettings(db: Db): Promise<Settings | null> {
  const rows = await db.select().from(settings).where(eq(settings.id, 1));
  return rows[0] ?? null;
}

/** 提供商类型:OpenAI 兼容 HTTP / Cloudflare Workers AI 绑定 */
export type ProviderKind = "openai" | "workers-ai";
export const PROVIDER_KINDS: ProviderKind[] = ["openai", "workers-ai"];
export const isProviderKind = (v: unknown): v is ProviderKind =>
  v === "openai" || v === "workers-ai";

/** Workers AI 的模型名统一以 @cf/ 开头,仅用于预设自动填值 */
export const WORKERS_AI_PREFIX = "@cf/";

export type AiConfig = {
  id: number;
  name: string;
  kind: ProviderKind;
  /** OpenAI 兼容 Base URL;workers-ai 为空 */
  baseUrl: string;
  /** 供应商 Key;workers-ai 为空 */
  apiKey: string;
  model: string;
  /** AI Gateway 认证 token;仅当 baseUrl 指向 gateway.ai.cloudflare.com 时随请求发送 */
  gatewayToken?: string;
  /** Workers AI 绑定;kind=workers-ai 时使用 */
  workersAi?: Ai;
};

export type ProviderEnv = {
  ENCRYPTION_KEY?: string;
  AI_GATEWAY_TOKEN?: string;
  AI?: Ai;
};

/**
 * 读取启用的提供商,按 position 升序 —— **这个顺序就是降级顺序**。
 * 需要的条件不满足(缺 URL / 缺 Key / 缺 AI 绑定)的条目直接跳过,避免运行期才发现。
 */
export async function aiConfigs(db: Db, env: ProviderEnv): Promise<AiConfig[]> {
  const rows = await db.select().from(aiProviders).where(eq(aiProviders.enabled, true)).orderBy(asc(aiProviders.position), asc(aiProviders.id));
  const out: AiConfig[] = [];
  for (const row of rows) {
    const kind: ProviderKind = isProviderKind(row.kind) ? row.kind : "openai";
    if (!row.model.trim()) continue;

    if (kind === "workers-ai") {
      if (!env.AI) continue;
      out.push({ id: row.id, name: row.name, kind, baseUrl: "", apiKey: "", model: row.model.trim(), workersAi: env.AI });
      continue;
    }

    if (!row.baseUrl.trim() || !row.aiApiKeyEnc) continue;
    try {
      const apiKey = await decryptText(env.ENCRYPTION_KEY, row.aiApiKeyEnc);
      if (!apiKey) continue;
      out.push({
        id: row.id,
        name: row.name,
        kind,
        baseUrl: row.baseUrl.trim(),
        apiKey,
        model: row.model.trim(),
        gatewayToken: env.AI_GATEWAY_TOKEN,
      });
    } catch {
      // 解密失败(ENCRYPTION_KEY 换过):跳过这条,不阻塞其它提供商
    }
  }
  return out;
}
