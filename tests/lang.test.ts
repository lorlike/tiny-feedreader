import { describe, expect, it } from "vitest";
import { detectLang } from "../src/lib/lang";

describe("detectLang", () => {
  it("中文为主判定为 zh", () => {
    expect(detectLang("这是一段中文内容,用于测试语言检测功能。")).toBe("zh");
  });

  it("英文为主判定为 other", () => {
    expect(detectLang("This is an English article about software engineering.")).toBe("other");
  });

  it("中英混合但中文占比超过阈值判定为 zh", () => {
    expect(detectLang("这篇文章讲的是 TypeScript 类型体操的技巧与实践。TypeScript is awesome.")).toBe("zh");
  });

  it("空内容判定为 other(允许翻译)", () => {
    expect(detectLang("")).toBe("other");
  });
});
