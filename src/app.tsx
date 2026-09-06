import { Hono } from "hono";
import { parseCookies, verifySessionValue } from "./lib/auth";
import { createDb } from "./lib/db";
import { loadSettings } from "./lib/settings";
import type { App } from "./types";
import { apiRoutes } from "./routes/api";

export const app = new Hono<App>();

/**
 * 全局中间件:初始化检查 → CSRF(Origin 校验)→ 会话。
 * SPA 架构:所有页面由前端路由承担,Worker 只提供 /api/* JSON 与静态资源回退。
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
      return c.json({ error: "Forbidden" }, 403);
    }
  }

  const initialized = Boolean(row?.passwordHash && row.sessionSecret);
  const publicPaths = ["/api/session", "/api/setup", "/api/login"];

  if (!initialized) {
    if (publicPaths.includes(path)) return next();
    return c.json({ error: "未完成初始化" }, 401);
  }
  if (publicPaths.includes(path)) return next();

  const cookies = parseCookies(c.req.header("cookie"));
  const authenticated = row?.sessionSecret
    ? await verifySessionValue(row.sessionSecret, cookies.session)
    : false;
  if (!authenticated) return c.json({ error: "未登录" }, 401);
  return next();
});

app.route("/", apiRoutes);

app.get("/healthz", async (c) => {
  const pending = await c.env.DB.prepare("SELECT count(*) AS n FROM jobs WHERE status IN ('pending', 'running')").first<{
    n: number;
  }>();
  return c.json({ ok: true, pendingJobs: pending?.n ?? 0 });
});

app.onError((err, c) => {
  console.error("unhandled error:", err);
  return c.json({ error: "服务器内部错误" }, 500);
});

// 其余路径(如 /article/3)交由静态资源层处理:命中文件直出,
// 未命中按 SPA 回退返回 index.html(见 wrangler.toml not_found_handling)
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));
