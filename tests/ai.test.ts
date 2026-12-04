import { describe, expect, it } from "vitest";
import { chat, chatStream, chunkBlocks, contentBlocks, parseTranslationList } from "../src/lib/ai";

describe("contentBlocks / splitBlocks", () => {
  it("按顶层块切分,HTML 与文本对齐", () => {
    const html = "<h2>标题</h2><p>第一段</p><p></p><blockquote>引用</blockquote>";
    const blocks = contentBlocks(html);
    expect(blocks.map((b) => b.text)).toEqual(["标题", "第一段", "引用"]);
    expect(blocks[0].html).toBe("<h2>标题</h2>");
  });

  it("纯图块(文本为空)也要保留,否则正文插图会消失", () => {
    const html = '<p>文字</p><figure><img src="https://a/b.png"></figure><p><img src="https://a/c.png"></p>';
    const blocks = contentBlocks(html);
    expect(blocks.map((b) => b.html)).toEqual([
      "<p>文字</p>",
      '<figure><img src="https://a/b.png"></figure>',
      '<p><img src="https://a/c.png"></p>',
    ]);
    expect(blocks[1].text).toBe("");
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

  it("纯图块(空文本)不进入翻译批次", () => {
    expect(chunkBlocks(["文字", "", "更多文字"])).toEqual([[0, 2]]);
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
        [
          {
            id: 1,
            name: "or",
            kind: "openai",
            baseUrl: "https://gateway.ai.cloudflare.com/v1/acc/feedreader/openrouter",
            apiKey: "or-key",
            model: "m",
            gatewayToken: "cf-token",
          },
        ],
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
        [
          {
            id: 2,
            name: "ds",
            kind: "openai",
            baseUrl: "https://api.deepseek.com/v1",
            apiKey: "ds-key",
            model: "deepseek-chat",
            gatewayToken: "cf-token",
          },
        ],
        msgs,
      );
      expect(seen[0]["cf-aig-authorization"]).toBeUndefined();
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

/* ---------------- 提供商降级 ---------------- */

const provider = (over: Partial<import("../src/lib/settings").AiConfig> = {}) => ({
  id: 1,
  name: "A",
  kind: "openai" as const,
  baseUrl: "https://a.example/v1",
  apiKey: "k",
  model: "m",
  ...over,
});

/** 按 URL 返回预设响应的假 fetch */
function mockFetch(handler: (url: string, init: RequestInit) => Response): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => handler(String(url), init)) as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}

const okJson = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    headers: { "content-type": "application/json" },
  });

const sse = (frames: string[]) =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        const enc = new TextEncoder();
        for (const f of frames) controller.enqueue(enc.encode(f));
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );

describe("chat 降级", () => {
  it("第一个失败时尝试下一个,返回成功者", async () => {
    const restore = mockFetch((url) =>
      url.startsWith("https://a.example") ? new Response("boom", { status: 429 }) : okJson("来自 B"),
    );
    try {
      const out = await chat([provider({ id: 1, name: "A" }), provider({ id: 2, name: "B", baseUrl: "https://b.example/v1" })], [
        { role: "user", content: "hi" },
      ]);
      expect(out).toBe("来自 B");
    } finally {
      restore();
    }
  });

  it("全部失败时抛错,且错误里带各提供商名字", async () => {
    const restore = mockFetch(() => new Response("boom", { status: 500 }));
    try {
      await expect(chat([provider({ name: "A" }), provider({ id: 2, name: "B", baseUrl: "https://b.example/v1" })], [{ role: "user", content: "hi" }])).rejects.toThrow(
        /A: .*B: /,
      );
    } finally {
      restore();
    }
  });

  it("没有可用提供商时报错", async () => {
    await expect(chat([], [{ role: "user", content: "hi" }])).rejects.toThrow("未配置可用的 AI 提供商");
  });
});

describe("chatStream 降级", () => {
  it("还没输出任何 token 前失败 → 换下一个提供商", async () => {
    const restore = mockFetch((url) =>
      url.startsWith("https://a.example")
        ? new Response("rate limited", { status: 429 })
        : sse(['data: {"choices":[{"delta":{"content":"来自B"}}]}\n', "data: [DONE]\n"]),
    );
    try {
      const seen: string[] = [];
      const out = await chatStream(
        [provider({ id: 1, name: "A" }), provider({ id: 2, name: "B", baseUrl: "https://b.example/v1" })],
        [{ role: "user", content: "hi" }],
        (d) => seen.push(d),
      );
      expect(out).toBe("来自B");
      expect(seen).toEqual(["来自B"]);
    } finally {
      restore();
    }
  });

  it("已经开始输出后出错 → 直接抛出,不换家(避免文本混杂)", async () => {
    const encoder = new TextEncoder();
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
    });
    const restore = mockFetch((url) =>
      url.startsWith("https://a.example")
        ? new Response(stream, { headers: { "content-type": "text/event-stream" } })
        : sse(['data: {"choices":[{"delta":{"content":"B"}}]}\n']),
    );
    try {
      const seen: string[] = [];
      const pending = chatStream(
        [provider({ id: 1, name: "A" }), provider({ id: 2, name: "B", baseUrl: "https://b.example/v1" })],
        [{ role: "user", content: "hi" }],
        (d) => seen.push(d),
      );
      // 先吐一个 token,再让流报错
      await new Promise((r) => setTimeout(r, 5));
      controller?.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"半"}}]}\n'));
      await new Promise((r) => setTimeout(r, 5));
      controller?.error(new Error("连接中断"));

      await expect(pending).rejects.toThrow();
      expect(seen).toEqual(["半"]); // 只输出了 A 的,没有掺入 B
    } finally {
      restore();
    }
  });
});
