import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";

export type ExtractResult = {
  title: string | null;
  contentHtml: string;
  text: string;
};

/** 从文章页 HTML 提取正文(Readability);失败返回 null,调用方保留 feed 自带内容 */
export function extractArticle(html: string, url: string): ExtractResult | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- linkedom 与 lib.dom 类型不互通
  const document = parseHTML(html).document as any;
  if (!document?.documentElement) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const parsed = new Readability(document, { keepClasses: false } as any).parse() as any;
  if (!parsed?.content) return null;
  const text = (parsed.textContent ?? "").trim();
  if (text.length < 50) return null;
  return {
    title: typeof parsed.title === "string" ? parsed.title : null,
    contentHtml: parsed.content,
    text,
  };
}
