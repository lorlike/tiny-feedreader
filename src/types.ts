import type { Settings } from "../schema";
import type { AccessIdentity } from "./lib/access";

export type Env = {
  DB: D1Database;
  /** 静态资源(前端 SPA 构建产物) */
  ASSETS: Fetcher;
  /** Cloudflare Workers AI 绑定;provider.kind = workers-ai 时使用 */
  AI?: Ai;
  /** 32 字节随机串;配置后 AI API Key 以 AES-GCM 加密存库 */
  ENCRYPTION_KEY?: string;
  /** Cloudflare Access 团队域名,如 https://acme.cloudflareaccess.com */
  ACCESS_TEAM_DOMAIN?: string;
  /** Cloudflare Access 应用的 Application Audience (AUD) Tag */
  ACCESS_AUD?: string;
  /** Cloudflare AI Gateway 的认证 token;base URL 指向 gateway.ai.cloudflare.com 时使用 */
  AI_GATEWAY_TOKEN?: string;
  /** 本地开发用:设为 1 时跳过 Access 验签(wrangler dev 不经过 Access 网关) */
  ACCESS_DEV_BYPASS?: string;
};

/** Hono 泛型:Bindings + 请求级缓存 */
export type App = {
  Bindings: Env;
  Variables: {
    settingsRow: Settings | null;
    /** 已通过 Access 验签的调用者身份 */
    identity: AccessIdentity;
  };
};

/** 全站统一的 Unix 秒时间 */
export const unix = () => Math.floor(Date.now() / 1000);
