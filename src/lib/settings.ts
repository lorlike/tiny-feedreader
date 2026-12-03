import { eq } from "drizzle-orm";
import type { Settings } from "../../schema";
import { settings } from "../../schema";
import type { Db } from "./db";
import { decryptText } from "./crypto";

export async function loadSettings(db: Db): Promise<Settings | null> {
  const rows = await db.select().from(settings).where(eq(settings.id, 1));
  return rows[0] ?? null;
}

export type AiConfig = { baseUrl: string; apiKey: string; model: string };

/** 读取解密后的 AI 配置;任一项缺失即返回 null(视为未配置) */
export async function aiConfig(db: Db, row: Settings | null, encryptionKey: string | undefined): Promise<AiConfig | null> {
  if (!row?.aiBaseUrl || !row.aiApiKeyEnc || !row.aiModel) return null;
  try {
    const apiKey = await decryptText(encryptionKey, row.aiApiKeyEnc);
    if (!apiKey) return null;
    return { baseUrl: row.aiBaseUrl, apiKey, model: row.aiModel };
  } catch {
    return null;
  }
}
