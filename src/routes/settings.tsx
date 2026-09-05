import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { settings } from "../../schema";
import { createSessionValue, hashPassword, sessionCookie, verifyPassword } from "../lib/auth";
import { encryptText, randomBase64 } from "../lib/crypto";
import { createDb } from "../lib/db";
import type { App } from "../types";
import { SettingsPage } from "../views/settings";

export const settingsRoutes = new Hono<App>();

settingsRoutes.get("/settings", async (c) => {
  const row = c.get("settingsRow");
  return c.html(
    <SettingsPage
      aiBaseUrl={row?.aiBaseUrl ?? ""}
      aiModel={row?.aiModel ?? ""}
      hasApiKey={Boolean(row?.aiApiKeyEnc)}
      retentionDays={row?.retentionDays ?? 90}
      encryptionEnabled={Boolean(c.env.ENCRYPTION_KEY)}
      msg={c.req.query("msg")}
    />,
  );
});

settingsRoutes.post("/settings", async (c) => {
  const db = createDb(c.env);
  const row = c.get("settingsRow");
  if (!row) return c.text("未初始化", 404);

  const body = await c.req.parseBody();
  const aiBaseUrl = (typeof body.ai_base_url === "string" ? body.ai_base_url : "").trim();
  const aiModel = (typeof body.ai_model === "string" ? body.ai_model : "").trim();
  const apiKey = typeof body.ai_api_key === "string" ? body.ai_api_key.trim() : "";
  const retentionDays = Math.min(3650, Math.max(7, Number(body.retention_days) || 90));

  const update: Partial<typeof settings.$inferInsert> = {
    aiBaseUrl,
    aiModel,
    retentionDays,
  };
  if (apiKey) {
    update.aiApiKeyEnc = await encryptText(c.env.ENCRYPTION_KEY, apiKey);
  }
  await db.update(settings).set(update).where(eq(settings.id, 1));

  const msg = apiKey ? "已保存(AI Key 已更新)" : "已保存";
  return c.redirect(`/settings?msg=${encodeURIComponent(msg)}`);
});

settingsRoutes.post("/settings/password", async (c) => {
  const db = createDb(c.env);
  const row = c.get("settingsRow");
  if (!row?.passwordHash || !row.passwordSalt) return c.text("未初始化", 404);

  const body = await c.req.parseBody();
  const current = typeof body.current_password === "string" ? body.current_password : "";
  const next = typeof body.new_password === "string" ? body.new_password : "";

  if (!(await verifyPassword(current, row.passwordSalt, row.passwordHash))) {
    return c.redirect(`/settings?msg=${encodeURIComponent("当前密码错误")}`);
  }
  if (next.length < 8) {
    return c.redirect(`/settings?msg=${encodeURIComponent("新密码至少 8 位")}`);
  }

  const { hash, salt } = await hashPassword(next);
  const sessionSecret = randomBase64(32); // 轮换即全端下线
  await db.update(settings).set({ passwordHash: hash, passwordSalt: salt, sessionSecret }).where(eq(settings.id, 1));

  const session = await createSessionValue(sessionSecret);
  c.header("set-cookie", sessionCookie(session.value, session.maxAge));
  return c.redirect(`/settings?msg=${encodeURIComponent("密码已修改")}`);
});
