import { describe, expect, it } from "vitest";
import { chat, chatStream, chunkBlocks, contentBlocks, parseTranslationList } from "../src/lib/ai";
import { aiConfig } from "../src/lib/settings";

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

/* ---------------- Workers AI binding 分支 ---------------- */

/** 造一个假的 AI 绑定:run 直接返回给定结果 */
function fakeAi(result: unknown): Ai {
  return { run: async () => result } as unknown as Ai;
}

/** 造一个假绑定:run 返回一段 SSE 字节流(Workers AI 的流式形态) */
function streamAi(frames: string[]): Ai {
  const encoder = new TextEncoder();
  return {
    run: async () => {
      return new ReadableStream<Uint8Array>({
        start(controller) {
          for (const frame of frames) controller.enqueue(encoder.encode(frame));
          controller.close();
        },
      });
    },
  } as unknown as Ai;
}

const cfCfg = (ai: Ai) => ({ baseUrl: "", apiKey: "", model: "@cf/meta/llama-4-scout-17b-16e-instruct", workersAi: ai });
const ping: { role: "user"; content: string }[] = [{ role: "user", content: "ping" }];

describe("Workers AI 一次性输出", () => {
  it("兼容 {response} 形状", async () => {
    expect(await chat(cfCfg(fakeAi({ response: "正常" })), ping)).toBe("正常");
  });

  it("兼容 OpenAI 形状 {choices:[{message:{content}}]}", async () => {
    expect(await chat(cfCfg(fakeAi({ choices: [{ message: { content: "正常" } }] })), ping)).toBe("正常");
  });

  it("空输出报错", async () => {
    await expect(chat(cfCfg(fakeAi({ response: "" })), ping)).rejects.toThrow("AI 返回内容为空");
  });
});

describe("Workers AI 流式输出", () => {
  it("逐帧回调并拼接全文", async () => {
    const ai = streamAi([
      'data: {"response":"你"}\n\n',
      'data: {"response":"好"}\n\n',
      "data: [DONE]\n\n",
    ]);
    const seen: string[] = [];
    expect(await chatStream(cfCfg(ai), ping, (t) => seen.push(t))).toBe("你好");
    expect(seen).toEqual(["你", "好"]);
  });

  it("兼容 OpenAI 形状的 delta", async () => {
    const ai = streamAi([
      'data: {"choices":[{"delta":{"content":"正"}}]}\n',
      'data: {"choices":[{"delta":{"content":"常"}}]}\n',
      "data: [DONE]\n",
    ]);
    expect(await chatStream(cfCfg(ai), ping, () => {})).toBe("正常");
  });

  it("跨块截断的 SSE 帧会先拼接再解析", async () => {
    const ai = streamAi(['data: {"response":"半', '截"}\n', 'data: {"response":"整"}\n']);
    expect(await chatStream(cfCfg(ai), ping, () => {})).toBe("半截整");
  });

  it("无法解析的行被忽略,不影响其它帧", async () => {
    const ai = streamAi(['data: not-json\n', 'data: {"response":"整"}\n']);
    expect(await chatStream(cfCfg(ai), ping, () => {})).toBe("整");
  });

  it("整段空输出报错", async () => {
    await expect(chatStream(cfCfg(streamAi(["data: [DONE]\n"])), ping, () => {})).rejects.toThrow(
      "AI 返回内容为空",
    );
  });
});

describe("aiConfig 供应商判定", () => {
  const row = (over: Record<string, unknown>) => ({ id: 1, aiBaseUrl: "", aiApiKeyEnc: null, aiModel: "", retentionDays: 90, ...over }) as never;
  const db = {} as never;

  it("@cf/ 模型 + 绑定 → 可直接用,不需要 Base URL / Key", async () => {
    const cfg = await aiConfig(db, row({ aiModel: "@cf/google/gemma-4-26b-a4b-it" }), undefined, fakeAi({}));
    expect(cfg).toMatchObject({ model: "@cf/google/gemma-4-26b-a4b-it" });
    expect(cfg?.workersAi).toBeDefined();
  });

  it("@cf/ 模型但没绑定 → 视为未配置", async () => {
    expect(await aiConfig(db, row({ aiModel: "@cf/google/gemma-4-26b-a4b-it" }), undefined)).toBeNull();
  });

  it("非 @cf/ 模型仍要求 Base URL + Key", async () => {
    expect(await aiConfig(db, row({ aiModel: "deepseek-chat" }), undefined)).toBeNull();
    expect(await aiConfig(db, row({ aiModel: "deepseek-chat", aiBaseUrl: "https://api.deepseek.com/v1" }), undefined)).toBeNull();
  });

  it("没配模型 → null", async () => {
    expect(await aiConfig(db, row({}), undefined, fakeAi({}))).toBeNull();
  });
});

describe("流式帧解析容错", () => {
  it("裸 NDJSON(无 data: 前缀)也能解析", async () => {
    const ai = streamAi(['{"response":"裸"}\n', '{"response":"流"}\n']);
    expect(await chatStream(cfCfg(ai), ping, () => {})).toBe("裸流");
  });
});
