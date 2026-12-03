import { beforeAll, describe, expect, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTVerifyGetKey } from "jose";
import {
  AccessError,
  accessConfig,
  accessLogoutUrl,
  accessTokenFromRequest,
  verifyAccessJwt,
} from "../src/lib/access";

const TEAM = "https://acme.cloudflareaccess.com";
const AUD = "a".repeat(64);

let jwks: JWTVerifyGetKey;
let privateKey: CryptoKey;
let otherKey: CryptoKey;
let kid = "test-key-1";

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey as CryptoKey;
  const pub = await exportJWK(pair.publicKey);
  jwks = createLocalJWKSet({ keys: [{ ...pub, kid, alg: "RS256", use: "sig" }] });
  otherKey = (await generateKeyPair("RS256")).privateKey as CryptoKey;
});

function sign(
  claims: Record<string, unknown> = { email: "me@example.com" },
  opts: { iss?: string; aud?: string; key?: CryptoKey; exp?: string } = {},
) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid })
    .setIssuer(opts.iss ?? TEAM)
    .setAudience(opts.aud ?? AUD)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? "5m")
    .sign(opts.key ?? privateKey);
}

const cfg = { teamDomain: TEAM, aud: AUD };

describe("verifyAccessJwt", () => {
  it("合法令牌返回邮箱与 sub", async () => {
    const token = await sign({ email: "me@example.com", sub: "user-1" });
    expect(await verifyAccessJwt(token, cfg, jwks)).toEqual({
      email: "me@example.com",
      sub: "user-1",
      serviceToken: false,
    });
  });

  it("aud 不匹配被拒", async () => {
    const token = await sign({ email: "me@example.com" }, { aud: "b".repeat(64) });
    await expect(verifyAccessJwt(token, cfg, jwks)).rejects.toBeInstanceOf(AccessError);
  });

  it("iss 不匹配被拒", async () => {
    const token = await sign({ email: "me@example.com" }, { iss: "https://evil.cloudflareaccess.com" });
    await expect(verifyAccessJwt(token, cfg, jwks)).rejects.toBeInstanceOf(AccessError);
  });

  it("过期令牌被拒", async () => {
    const token = await new SignJWT({ email: "me@example.com" })
      .setProtectedHeader({ alg: "RS256", kid })
      .setIssuer(TEAM)
      .setAudience(AUD)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 7200)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 3600)
      .sign(privateKey);
    await expect(verifyAccessJwt(token, cfg, jwks)).rejects.toBeInstanceOf(AccessError);
  });

  it("用别的私钥签名被拒", async () => {
    const token = await sign({ email: "me@example.com" }, { key: otherKey });
    await expect(verifyAccessJwt(token, cfg, jwks)).rejects.toBeInstanceOf(AccessError);
  });

  it("篡改 payload 被拒", async () => {
    const token = await sign({ email: "me@example.com" });
    const [h, , s] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ email: "attacker@example.com", sub: "x" })).toString("base64url");
    await expect(verifyAccessJwt(`${h}.${forged}.${s}`, cfg, jwks)).rejects.toBeInstanceOf(AccessError);
  });

  it("没有用户标识的令牌被拒", async () => {
    const token = await sign({ sub: "user-1" });
    await expect(verifyAccessJwt(token, cfg, jwks)).rejects.toBeInstanceOf(AccessError);
  });

  it("Service Token 用 common_name 作为标识", async () => {
    const token = await sign({ common_name: "ci-token", sub: "" });
    expect(await verifyAccessJwt(token, cfg, jwks)).toMatchObject({
      email: "ci-token",
      serviceToken: true,
    });
  });

  it("空令牌被拒", async () => {
    await expect(verifyAccessJwt("  ", cfg, jwks)).rejects.toBeInstanceOf(AccessError);
  });
});

describe("accessConfig", () => {
  it("补齐 https 并去掉尾部斜杠", () => {
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: "acme.cloudflareaccess.com/", ACCESS_AUD: AUD })).toEqual({
      teamDomain: TEAM,
      aud: AUD,
    });
  });

  it("缺配置返回 null(本地开发)", () => {
    expect(accessConfig({})).toBeNull();
    expect(accessConfig({ ACCESS_AUD: AUD })).toBeNull();
  });

  it("ACCESS_DEV_BYPASS=1 时即使配了也放行", () => {
    expect(accessConfig({ ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ACCESS_DEV_BYPASS: "1" })).toBeNull();
  });

  it("登出地址指向 Access", () => {
    expect(accessLogoutUrl("acme.cloudflareaccess.com")).toBe(`${TEAM}/cdn-cgi/access/logout`);
  });
});

describe("accessTokenFromRequest", () => {
  it("优先取 Cf-Access-Jwt-Assertion", () => {
    const req = new Request("https://app.example/", {
      headers: { "cf-access-jwt-assertion": "header-token", cookie: "CF_Authorization=cookie-token" },
    });
    expect(accessTokenFromRequest(req)).toBe("header-token");
  });

  it("没有 header 时回退 CF_Authorization cookie", () => {
    const req = new Request("https://app.example/", {
      headers: { cookie: "other=1; CF_Authorization=cookie-token; x=2" },
    });
    expect(accessTokenFromRequest(req)).toBe("cookie-token");
  });

  it("都没有返回 null", () => {
    expect(accessTokenFromRequest(new Request("https://app.example/"))).toBeNull();
  });
});
