import { randomBase64, timingSafeEqualHex, toBase64Url } from "./crypto";

const encoder = new TextEncoder();
const PBKDF2_ITERATIONS = 100_000;
const SESSION_TTL = 30 * 86400;

/* ---------------- 密码:PBKDF2-SHA256 ---------------- */

export async function hashPassword(password: string, saltB64?: string): Promise<{ hash: string; salt: string }> {
  const salt = saltB64 ?? randomBase64(16);
  const key = await crypto.subtle.importKey("raw", encoder.encode(password.normalize("NFKC")), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: Uint8Array.from(atob(salt), (c) => c.charCodeAt(0)), iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key,
    256,
  );
  const hash = [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { hash, salt };
}

export async function verifyPassword(password: string, salt: string, expectedHash: string): Promise<boolean> {
  const { hash } = await hashPassword(password, salt);
  return timingSafeEqualHex(hash, expectedHash);
}

/* ---------------- 会话:stateless HMAC 签名 cookie ---------------- */

async function hmac(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

export async function createSessionValue(sessionSecret: string): Promise<{ value: string; maxAge: number }> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL;
  const sig = await hmac(sessionSecret, `tf:session:${exp}`);
  return { value: `${exp}.${toBase64Url(sig)}`, maxAge: SESSION_TTL };
}

export async function verifySessionValue(sessionSecret: string, value: string | undefined): Promise<boolean> {
  if (!value) return false;
  const dot = value.indexOf(".");
  if (dot <= 0) return false;
  const exp = Number(value.slice(0, dot));
  if (!Number.isInteger(exp) || exp * 1000 < Date.now()) return false;
  const sigB64 = value.slice(dot + 1).replace(/-/g, "+").replace(/_/g, "/");
  const expected = await hmac(sessionSecret, `tf:session:${exp}`);
  return timingSafeEqualHex(btoa(String.fromCharCode(...expected)).replace(/=+$/, ""), sigB64);
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim());
  }
  return out;
}

export function sessionCookie(value: string, maxAge: number, secure = true): string {
  return `session=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** 请求是否经由 HTTPS(考虑 Cloudflare 的 X-Forwarded-Proto);http 场景不下发 Secure cookie */
export function requestIsSecure(req: Request): boolean {
  const proto = (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol).replace(":", "").toLowerCase();
  return proto === "https";
}

export function clearedSessionCookie(): string {
  return "session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax";
}
