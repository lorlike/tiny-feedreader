import { describe, expect, it } from "vitest";
import { isAuthFailure } from "./api";

/** 只需要 type/status 两个字段,不构造真实 Response(status 0 无法构造) */
const fake = (type: ResponseType, status: number) => ({ type, status }) as unknown as Response;

describe("isAuthFailure", () => {
  it("Access 的 302 在 redirect:manual 下是 opaqueredirect", () => {
    expect(isAuthFailure(fake("opaqueredirect", 0))).toBe(true);
  });

  it("Worker 验签失败的 403 带 Access 文案", () => {
    expect(isAuthFailure(fake("basic", 403), "未通过 Cloudflare Access 鉴权")).toBe(true);
  });

  it("普通 403(如 Origin 校验)不当作会话过期", () => {
    expect(isAuthFailure(fake("basic", 403), "Forbidden")).toBe(false);
  });

  it("正常响应与其它错误码不受影响", () => {
    expect(isAuthFailure(fake("basic", 200))).toBe(false);
    expect(isAuthFailure(fake("basic", 500), "服务器内部错误")).toBe(false);
    expect(isAuthFailure(fake("basic", 404), "文章不存在")).toBe(false);
  });
});
