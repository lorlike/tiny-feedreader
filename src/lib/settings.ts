import { eq } from "drizzle-orm";
import type { Settings } from "../../schema";
import { settings } from "../../schema";
import type { Db } from "./db";
import { decryptText } from "./crypto";

export async function loadSettings(db: Db): Promise<Settings | null> {
  const rows = await db.select().from(settings).where(eq(settings.id, 1));
  return rows[0] ?? null;
}

export type AiConfig = {
  /** OpenAI 兼容 Base URL(也可以填 AI Gateway 的 provider 端点) */
  baseUrl: string;
  /** 供应商的 API Key */
  apiKey: string;
  model: string;
  /** AI Gateway 认证 token;只在 baseUrl 指向 gateway.ai.cloudflare.com 时才随请求发送 */
  gatewayToken?: string;
};

/** 读取解密后的 AI 配置;任一项缺失即返回 null(视为未配置) */
export async function aiConfig(
  db: Db,
  row: Settings | null,
  encryptionKey: string | undefined,
  gatewayToken?: string,
): Promise<AiConfig | null> {
  if (!row?.aiBaseUrl || !row.aiApiKeyEnc || !row.aiModel) return null;
  try {
    const apiKey = await decryptText(encryptionKey, row.aiApiKeyEnc);
    if (!apiKey) return null;
    return { baseUrl: row.aiBaseUrl, apiKey, model: row.aiModel, gatewayToken };
  } catch {
    return null;
  }
}
