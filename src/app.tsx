import { Hono } from "hono";
import { AccessError, accessConfig, accessTokenFromRequest, verifyAccessJwt } from "./lib/access";
import { createDb } from "./lib/db";
import { loadSettings } from "./lib/settings";
import type { App } from "./types";
import { apiRoutes } from "./routes/api";

export const app = new Hono<App>();

/**
 * 全局中间件:Cloudflare Access 鉴权 → CSRF(Origin 校验)→ 站点设置。
 * SPA 架构:所有页面由前端路由承担,Worker 只提供 /api/* JSON 与静态资源回退。
 */
app.use("*", async (c, next) => {
  const path = c.req.path;
  if (path === "/healthz") return next();

  // 鉴权:请求已过 Access 网关,这里验签确认它确实来自本团队的 Access
  const cfg = accessConfig(c.env);
  if (!cfg) {
    // 未配置 Access(仅本地开发):显式放行,生产必须设置 ACCESS_TEAM_DOMAIN + ACCESS_AUD
    c.set("identity", { email: "dev@localhost", sub: "dev", serviceToken: false });
  } else {
    const token = accessTokenFromRequest(c.req.raw);
    if (!token) return c.json({ error: "未通过 Cloudflare Access 鉴权" }, 403);
    try {
      c.set("identity", await verifyAccessJwt(token, cfg));
    } catch (e) {
      if (e instanceof AccessError) return c.json({ error: e.message }, 403);
      throw e;
    }
  }

  // POST 统一校验 Origin,防跨站提交(借 Access cookie 发起的 CSRF)
  if (c.req.method === "POST") {
    const origin = c.req.header("origin");
    if (origin && new URL(origin).host !== c.req.header("host")) {
      return c.json({ error: "Forbidden" }, 403);
    }
  }

  c.set("settingsRow", await loadSettings(createDb(c.env)));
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
app.all("*", async (c) => {
  const res = await c.env.ASSETS.fetch(c.req.raw);
  const headers = new Headers(res.headers);
  // 页面级关掉 Referer:很多图床对第三方 referer 直接 403。可在设置页关闭。
  if (c.get("settingsRow")?.noReferrer !== false) headers.set("referrer-policy", "no-referrer");
  // HTML 不缓存:否则改了 Worker 但 index.html 没变时,浏览器 304 会沿用旧响应头,
  // 新加的 referrer-policy 迟迟不生效。静态资源本身仍是带 hash 的强缓存。
  if ((res.headers.get("content-type") ?? "").includes("text/html")) {
    headers.set("cache-control", "no-store");
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
});
