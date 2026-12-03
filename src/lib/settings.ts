import { eq } from "drizzle-orm";
import type { Settings } from "../../schema";
import { settings } from "../../schema";
import type { Db } from "./db";
import { decryptText } from "./crypto";

export async function loadSettings(db: Db): Promise<Settings | null> {
  const rows = await db.select().from(settings).where(eq(settings.id, 1));
  return rows[0] ?? null;
}

/** Cloudflare Workers AI 的模型名一律以 `@cf/` 开头,用它区分供应商,设置页无需另选 */
export const WORKERS_AI_PREFIX = "@cf/";
export const isWorkersAiModel = (model: string) => model.trim().startsWith(WORKERS_AI_PREFIX);

export type AiConfig = {
  /** OpenAI 兼容 Base URL;Workers AI 时为空 */
  baseUrl: string;
  /** OpenAI 兼容 API Key;Workers AI 时为空 */
  apiKey: string;
  model: string;
  /** Workers AI 绑定;模型为 @cf/ 前缀时使用 */
  workersAi?: Ai;
};

/**
 * 读取 AI 配置。两种形态:
 * - `@cf/…` 模型 → 走 Workers AI binding,不需要 Base URL / API Key
 * - 其余 → 需要 Base URL + 已保存的 API Key(解密后)
 * 任一必要条件缺失即返回 null(视为未配置)。
 */
export async function aiConfig(
  db: Db,
  row: Settings | null,
  encryptionKey: string | undefined,
  workersAi?: Ai,
): Promise<AiConfig | null> {
  const model = row?.aiModel?.trim() ?? "";
  if (!model) return null;

  if (isWorkersAiModel(model)) {
    // 没有 AI binding(例如本地未配置 [ai])时视为未配置,避免静默失败
    return workersAi ? { baseUrl: "", apiKey: "", model, workersAi } : null;
  }

  if (!row?.aiBaseUrl || !row.aiApiKeyEnc) return null;
  try {
    const apiKey = await decryptText(encryptionKey, row.aiApiKeyEnc);
    if (!apiKey) return null;
    return { baseUrl: row.aiBaseUrl, apiKey, model };
  } catch {
    return null;
  }
}
