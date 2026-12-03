import { describe, expect, it } from "vitest";
import { chat, chunkBlocks, contentBlocks, parseTranslationList } from "../src/lib/ai";

describe("contentBlocks / splitBlocks", () => {
  it("按顶层块切分,HTML 与文本对齐", () => {
    const html = "<h2>标题</h2><p>第一段</p><p></p><blockquote>引用</blockquote>";
    const blocks = contentBlocks(html);
    expect(blocks.map((b) => b.text)).toEqual(["标题", "第一段", "引用"]);
    expect(blocks[0].html).toBe("<h2>标题</h2>");
  });

  it("无块级元素时整体作为一块", () => {
    const blocks = contentBlocks("纯文本内容");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].text).toBe("纯文本内容");
  });
});

describe("chunkBlocks", () => {
  it("按字符上限分组且保持顺序", () => {
    const blocks = Array.from({ length: 10 }, (_, i) => "x".repeat(900) + i);
    const groups = chunkBlocks(blocks, 2500);
    const flat = groups.flat();
    expect(flat).toEqual(blocks.map((_, i) => i));
    for (const g of groups) expect(g.length).toBeLessThanOrEqual(3);
  });

  it("单块超上限时独立成组", () => {
    const groups = chunkBlocks(["y".repeat(5000), "z"]);
    expect(groups[0]).toEqual([0]);
    expect(groups[1]).toEqual([1]);
  });
});

describe("parseTranslationList", () => {
  it("解析纯 JSON 数组", () => {
    const out = parseTranslationList('["甲","乙","丙"]', 3);
    expect(out).toEqual(["甲", "乙", "丙"]);
  });

  it("容忍 ```json 围栏", () => {
    const out = parseTranslationList('```json\n["甲","乙"]\n```', 2);
    expect(out).toEqual(["甲", "乙"]);
  });

  it("容忍数组前后的说明文字", () => {
    const out = parseTranslationList('译文如下:["甲","乙"] 希望有帮助', 2);
    expect(out).toEqual(["甲", "乙"]);
  });

  it("JSON 失败时回退编号行解析", () => {
    const raw = "1. 甲\n2. 乙\n3. 丙";
    expect(parseTranslationList(raw, 3)).toEqual(["甲", "乙", "丙"]);
  });

  it("缺失项为 null,多余项忽略", () => {
    const out = parseTranslationList('["甲"]', 3);
    expect(out).toEqual(["甲", null, null]);
    const over = parseTranslationList('["甲","乙","丙","丁"]', 3);
    expect(over).toEqual(["甲", "乙", "丙"]);
  });

  it("完全无法解析时全部为 null", () => {
    expect(parseTranslationList("抱歉我做不到", 2)).toEqual([null, null]);
  });
});

describe("AI Gateway 请求头", () => {
  const msgs: { role: "user"; content: string }[] = [{ role: "user", content: "ping" }];
  it("base URL 是网关时带 cf-aig-authorization", async () => {
    const seen: Record<string, string>[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      seen.push(init.headers as Record<string, string>);
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    try {
      await chat(
        { baseUrl: "https://gateway.ai.cloudflare.com/v1/acc/feedreader/openrouter", apiKey: "or-key", model: "m", gatewayToken: "cf-token" },
        msgs,
      );
      expect(seen[0]["cf-aig-authorization"]).toBe("Bearer cf-token");
      expect(seen[0].authorization).toBe("Bearer or-key");
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("直连第三方时不泄露 Cloudflare token", async () => {
    const seen: Record<string, string>[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      seen.push(init.headers as Record<string, string>);
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), {
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;
    try {
      await chat(
        { baseUrl: "https://api.deepseek.com/v1", apiKey: "ds-key", model: "deepseek-chat", gatewayToken: "cf-token" },
        msgs,
      );
      expect(seen[0]["cf-aig-authorization"]).toBeUndefined();
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
