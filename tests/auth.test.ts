import { describe, expect, it } from "vitest";
import { createSessionValue, hashPassword, verifyPassword, verifySessionValue } from "../src/lib/auth";

describe("密码哈希", () => {
  it("哈希后可验证;错误密码不可通过", async () => {
    const { hash, salt } = await hashPassword("correct horse battery staple");
    expect(hash).not.toContain("correct");
    expect(await verifyPassword("correct horse battery staple", salt, hash)).toBe(true);
    expect(await verifyPassword("wrong password", salt, hash)).toBe(false);
  });

  it("同密码不同盐产生不同哈希", async () => {
    const a = await hashPassword("same-password");
    const b = await hashPassword("same-password");
    expect(a.hash).not.toBe(b.hash);
  });
});

describe("会话 cookie", () => {
  const secret = "unit-test-secret";

  it("签发后可验证", async () => {
    const { value } = await createSessionValue(secret);
    expect(await verifySessionValue(secret, value)).toBe(true);
  });

  it("篡改签名不可通过", async () => {
    const { value } = await createSessionValue(secret);
    const tampered = `${value.slice(0, -2)}xx`;
    expect(await verifySessionValue(secret, tampered)).toBe(false);
  });

  it("换 secret 后旧会话失效", async () => {
    const { value } = await createSessionValue(secret);
    expect(await verifySessionValue("another-secret", value)).toBe(false);
  });

  it("畸形输入不抛异常", async () => {
    expect(await verifySessionValue(secret, undefined)).toBe(false);
    expect(await verifySessionValue(secret, "garbage")).toBe(false);
    expect(await verifySessionValue(secret, "12345678.notsig")).toBe(false);
  });
});
