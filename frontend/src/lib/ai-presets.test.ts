import { describe, expect, it } from "vitest";
import { baseUrlTag } from "./ai-presets";

describe("baseUrlTag", () => {
  it("AI Gateway 取 provider 段", () => {
    expect(baseUrlTag("https://gateway.ai.cloudflare.com/v1/acc/feedreader/openrouter")).toBe("gateway/openrouter");
  });

  it("普通域名去掉 api/www 前缀", () => {
    expect(baseUrlTag("https://api.deepseek.com/v1")).toBe("deepseek");
    expect(baseUrlTag("https://api.openai.com/v1")).toBe("openai");
    expect(baseUrlTag("https://openrouter.ai/api/v1")).toBe("openrouter");
    expect(baseUrlTag("https://open.bigmodel.cn/api/paas/v4")).toBe("bigmodel");
    expect(baseUrlTag("https://api.moonshot.cn/v1")).toBe("moonshot");
  });

  it("无法解析或为空时返回空串", () => {
    expect(baseUrlTag("")).toBe("");
    expect(baseUrlTag("not a url")).toBe("");
  });
});
