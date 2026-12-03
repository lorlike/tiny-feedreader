import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

/**
 * Cloudflare Access 鉴权:验证 Access 在请求上附带的
 * `Cf-Access-Jwt-Assertion`(RS256,签发者是团队域名,aud 是本应用的 AUD tag)。
 *
 * 为什么自己验而不是用 `ctx.access`:本 Worker 带 Static Assets,
 * Access 的请求会经过内部 router Worker,`ctx.access` 不会传下来
 * (见 Cloudflare Workers 文档 "Cloudflare Access" 的 ctx.access limitations)。
 *
 * 请求本身已经过 Access 网关(未登录者根本到不了 Worker),这里验签是第二道防线:
 * 确认请求确实来自我们团队的 Access,而不是绕过 Access 的直连。
 */

export type AccessIdentity = {
  /** 用户邮箱;服务令牌(Service Token)没有邮箱,退回 common_name */
  email: string;
  /** JWT 的 sub;服务令牌为空 */
  sub: string;
  /** 是否为 Service Token(机器调用,无交互登录) */
  serviceToken: boolean;
};

export type AccessConfig = {
  /** https://<team>.cloudflareaccess.com */
  teamDomain: string;
  /** Access 应用的 Application Audience (AUD) Tag */
  aud: string;
};

/** 团队域名补全协议并去掉尾部斜杠 */
function normalizeTeamDomain(input: string): string {
  const trimmed = input.trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/**
 * 从环境变量读取 Access 配置;缺任一项返回 null(本地开发)。
 * `ACCESS_DEV_BYPASS=1` 时也返回 null:显式放行,用于 wrangler dev / 局域网调试。
 */
export function accessConfig(env: { ACCESS_TEAM_DOMAIN?: string; ACCESS_AUD?: string; ACCESS_DEV_BYPASS?: string }): AccessConfig | null {
  if (env.ACCESS_DEV_BYPASS === "1" || env.ACCESS_DEV_BYPASS === "true") return null;
  const teamDomain = env.ACCESS_TEAM_DOMAIN?.trim();
  const aud = env.ACCESS_AUD?.trim();
  if (!teamDomain || !aud) return null;
  return { teamDomain: normalizeTeamDomain(teamDomain), aud };
}

/** Access 登出地址:清掉 CF_Authorization cookie 后回到应用 */
export function accessLogoutUrl(teamDomain: string): string {
  return `${normalizeTeamDomain(teamDomain)}/cdn-cgi/access/logout`;
}

/** 按团队域名缓存 JWKS(jose 内部还有 kid 级缓存与冷却,这里只避免重复建对象) */
const jwksCache = new Map<string, JWTVerifyGetKey>();

function jwksFor(cfg: AccessConfig): JWTVerifyGetKey {
  let jwks = jwksCache.get(cfg.teamDomain);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${cfg.teamDomain}/cdn-cgi/access/certs`));
    jwksCache.set(cfg.teamDomain, jwks);
  }
  return jwks;
}

export class AccessError extends Error {}

/**
 * 验证 token 并返回身份。`jwks` 可注入(单测用本地密钥集)。
 * 校验:签名(RS256)、iss === 团队域名、aud 包含本应用 AUD、exp/nbf。
 */
export async function verifyAccessJwt(
  token: string,
  cfg: AccessConfig,
  jwks: JWTVerifyGetKey = jwksFor(cfg),
): Promise<AccessIdentity> {
  if (!token.trim()) throw new AccessError("缺少 Access 令牌");
  let payload;
  try {
    ({ payload } = await jwtVerify(token, jwks, {
      issuer: cfg.teamDomain,
      audience: cfg.aud,
      algorithms: ["RS256"],
    }));
  } catch (e) {
    throw new AccessError(`Access 令牌校验失败:${e instanceof Error ? e.message : String(e)}`);
  }

  const email = typeof payload.email === "string" ? payload.email : "";
  const commonName = typeof payload.common_name === "string" ? payload.common_name : "";
  const sub = typeof payload.sub === "string" ? payload.sub : "";
  if (!email && !commonName) throw new AccessError("Access 令牌缺少用户标识");
  return { email: email || commonName, sub, serviceToken: Boolean(commonName) && !email };
}

/**
 * 从请求里取 Access 令牌:优先 header(官方推荐),
 * 其次 CF_Authorization cookie(部分反代/子请求只带 cookie)。
 */
export function accessTokenFromRequest(req: Request): string | null {
  const header = req.headers.get("cf-access-jwt-assertion");
  if (header?.trim()) return header.trim();
  const cookie = req.headers.get("cookie");
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== "CF_Authorization") continue;
    const value = part.slice(eq + 1).trim();
    return value ? decodeURIComponent(value) : null;
  }
  return null;
}
