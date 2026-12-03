import { describe, expect, it } from "vitest";
import { chunkBlocks, contentBlocks, parseTranslationList } from "../src/lib/ai";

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
