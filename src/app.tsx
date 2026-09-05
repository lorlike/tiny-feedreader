import { Hono } from "hono";
import { parseCookies, verifySessionValue } from "./lib/auth";
import { createDb } from "./lib/db";
import { loadSettings } from "./lib/settings";
import type { App } from "./types";
import { apiRoutes } from "./routes/api";
import { articleRoutes } from "./routes/articles";
import { authRoutes } from "./routes/auth";
import { feedRoutes } from "./routes/feeds";
import { settingsRoutes } from "./routes/settings";

export const app = new Hono<App>();

/**
 * 全局中间件:初始化检查 → CSRF(Origin 校验)→ 会话。
 * 未初始化时一切请求都导向 /setup;公开路径仅 setup/login/healthz。
 */
app.use("*", async (c, next) => {
  const path = c.req.path;
  if (path === "/healthz") return next();

  const row = await loadSettings(createDb(c.env));
  c.set("settingsRow", row);

  // POST 统一校验 Origin,配合 SameSite=Lax 防 CSRF
  if (c.req.method === "POST") {
    const origin = c.req.header("origin");
    if (origin && new URL(origin).host !== c.req.header("host")) {
      return c.text("Forbidden", 403);
    }
  }

  const initialized = Boolean(row?.passwordHash && row.sessionSecret);
  if (!initialized) {
    if (path === "/setup") return next();
    return c.redirect("/setup");
  }
  if (path === "/setup" || path === "/login") return next();

  const cookies = parseCookies(c.req.header("cookie"));
  const authenticated = row?.sessionSecret
    ? await verifySessionValue(row.sessionSecret, cookies.session)
    : false;
  if (!authenticated) {
    if (path.startsWith("/api/")) return c.json({ error: "未登录" }, 401);
    return c.redirect("/login");
  }
  return next();
});

app.route("/", authRoutes);
app.route("/", articleRoutes);
app.route("/", feedRoutes);
app.route("/", settingsRoutes);
app.route("/", apiRoutes);

app.get("/healthz", async (c) => {
  const pending = await c.env.DB.prepare("SELECT count(*) AS n FROM jobs WHERE status IN ('pending', 'running')").first<{
    n: number;
  }>();
  return c.json({ ok: true, pendingJobs: pending?.n ?? 0 });
});

app.notFound((c) => (c.req.path.startsWith("/api/") ? c.json({ error: "not found" }, 404) : c.text("未找到", 404)));

app.onError((err, c) => {
  console.error("unhandled error:", err);
  return c.req.path.startsWith("/api/") ? c.json({ error: "服务器内部错误" }, 500) : c.text("服务器内部错误", 500);
});
