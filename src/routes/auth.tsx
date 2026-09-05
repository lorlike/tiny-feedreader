import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { settings } from "../../schema";
import {
  clearedSessionCookie,
  createSessionValue,
  hashPassword,
  sessionCookie,
  verifyPassword,
} from "../lib/auth";
import { randomBase64 } from "../lib/crypto";
import { createDb } from "../lib/db";
import { loadSettings } from "../lib/settings";
import { unix, type App } from "../types";
import { LoginPage, SetupPage } from "../views/login";

export const authRoutes = new Hono<App>();

authRoutes.get("/setup", async (c) => {
  const row = c.get("settingsRow");
  if (row?.passwordHash) return c.text("已初始化,该页面不可用", 404);
  return c.html(<SetupPage />);
});

authRoutes.post("/setup", async (c) => {
  const row = c.get("settingsRow");
  if (row?.passwordHash) return c.text("已初始化,该页面不可用", 404);

  const body = await c.req.parseBody();
  const password = typeof body.password === "string" ? body.password : "";
  if (password.length < 8) return c.html(<SetupPage error="密码至少 8 位" />);

  const db = createDb(c.env);
  const { hash, salt } = await hashPassword(password);
  const sessionSecret = randomBase64(32);
  await db
    .insert(settings)
    .values({ id: 1, passwordHash: hash, passwordSalt: salt, sessionSecret })
    .onConflictDoUpdate({ target: settings.id, set: { passwordHash: hash, passwordSalt: salt, sessionSecret } });

  const session = await createSessionValue(sessionSecret);
  c.header("set-cookie", sessionCookie(session.value, session.maxAge));
  return c.redirect("/");
});

authRoutes.get("/login", (c) => {
  if (!c.get("settingsRow")?.passwordHash) return c.redirect("/setup");
  return c.html(<LoginPage />);
});

authRoutes.post("/login", async (c) => {
  const row = c.get("settingsRow");
  if (!row?.passwordHash || !row.passwordSalt) return c.redirect("/setup");

  const now = unix();
  if (row.lockedUntil > now) {
    return c.html(<LoginPage error="失败次数过多,请 5 分钟后再试" />);
  }

  const body = await c.req.parseBody();
  const password = typeof body.password === "string" ? body.password : "";
  if (!(await verifyPassword(password, row.passwordSalt, row.passwordHash))) {
    const db = createDb(c.env);
    const failures = row.loginFailures + 1;
    await db
      .update(settings)
      .set({ loginFailures: failures, lockedUntil: failures >= 10 ? now + 300 : 0 })
      .where(eq(settings.id, 1));
    return c.html(<LoginPage error="密码错误" />);
  }

  const db = createDb(c.env);
  await db.update(settings).set({ loginFailures: 0, lockedUntil: 0 }).where(eq(settings.id, 1));
  const session = await createSessionValue(row.sessionSecret!);
  c.header("set-cookie", sessionCookie(session.value, session.maxAge));
  return c.redirect("/");
});

authRoutes.post("/logout", (c) => {
  c.header("set-cookie", clearedSessionCookie());
  return c.redirect("/login");
});
