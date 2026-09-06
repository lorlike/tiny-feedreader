import type { Settings } from "../schema";

export type Env = {
  DB: D1Database;
  /** 静态资源(前端 SPA 构建产物) */
  ASSETS: Fetcher;
  /** 32 字节随机串;配置后 AI API Key 以 AES-GCM 加密存库 */
  ENCRYPTION_KEY?: string;
};

/** Hono 泛型:Bindings + 请求级缓存 */
export type App = {
  Bindings: Env;
  Variables: {
    settingsRow: Settings | null;
  };
};

/** 全站统一的 Unix 秒时间 */
export const unix = () => Math.floor(Date.now() / 1000);
