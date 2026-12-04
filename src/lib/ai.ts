import { parseHTML } from "linkedom";
import type { AiConfig } from "./settings";

export class AiError extends Error {
  /** 429/5xx 等瞬时错误交给 job 退避重试;其余(如 401)直接落终态 */
  readonly transient: boolean;
  constructor(message: string, transient = false) {
    super(message);
    this.transient = transient;
  }
}

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

function endpoint(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  return /\/v\d+$/.test(base) ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
}

/** base URL 是否指向 Cloudflare AI Gateway(provider 端点形如 …/{gateway}/openrouter) */
function isAiGatewayUrl(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname === "gateway.ai.cloudflare.com";
  } catch {
    return false;
  }
}

/**
 * 请求头。带认证的 AI Gateway 要求额外的 `cf-aig-authorization`,
 * 但只在 base URL 确实是网关时才发——否则会把 Cloudflare token 泄露给第三方供应商。
 */
function requestHeaders(cfg: AiConfig): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${cfg.apiKey}`,
  };
  if (cfg.gatewayToken && isAiGatewayUrl(cfg.baseUrl)) {
    headers["cf-aig-authorization"] = `Bearer ${cfg.gatewayToken}`;
  }
  return headers;
}

/**
 * 依次尝试各提供商(顺序即降级顺序)。任一成功即返回;
 * 全部失败抛出最后一个错误(错误信息里带上提供商名字,便于排查)。
 */
export async function chat(cfgs: AiConfig[], messages: ChatMessage[], timeoutMs = 120_000): Promise<string> {
  if (cfgs.length === 0) throw new AiError("未配置可用的 AI 提供商", false);
  const failures: string[] = [];
  for (const cfg of cfgs) {
    try {
      return await chatOnce(cfg, messages, timeoutMs);
    } catch (e) {
      failures.push(`${cfg.name}: ${e instanceof Error ? e.message : e}`);
      console.warn(`[ai] provider ${cfg.name} failed:`, e instanceof Error ? e.message : e);
    }
  }
  throw new AiError(summarizeFailures(failures), true);
}

/** 把逐条失败拼成一行,避免回给前端的文案过长 */
function summarizeFailures(failures: string[]): string {
  const text = failures.join(" | ");
  return text.length > 280 ? `${text.slice(0, 280)}…` : text;
}

/** Workers AI binding 没有超时参数,自己兜一层;run() 可能直接返回 Stream,统一归一化 */
function withTimeout<T>(value: Promise<T> | T, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new AiError(`${label}超时(${Math.round(ms / 1000)} 秒)`, true)), ms);
    Promise.resolve(value).then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof AiError ? e : new AiError(`${label}失败:${e instanceof Error ? e.message : e}`, true));
      },
    );
  });
}

/** 一次性输出可能是 `{response}` 或 OpenAI 形状的 `{choices:[{message:{content}}]}` */
function resultText(result: unknown): string {
  const r = result as { response?: unknown; choices?: { message?: { content?: unknown } }[] } | null;
  const fromChoices = r?.choices?.[0]?.message?.content;
  if (typeof fromChoices === "string" && fromChoices.trim()) return fromChoices.trim();
  if (typeof r?.response === "string" && r.response.trim()) return r.response.trim();
  return "";
}

/**
 * 解析一行流式输出。兼容 SSE(`data: {…}` / `data: [DONE]`)与裸 NDJSON(`{…}`):
 * Workers AI 绑定与各家 OpenAI 兼容实现这两种形态都出现过。
 */
function parseStreamLine(line: string): string {
  const raw = line.startsWith("data:") ? line.slice(5).trim() : line;
  if (!raw || raw === "[DONE]") return "";
  if (!raw.startsWith("{")) return ""; // event:/id:/注释行
  try {
    const p = JSON.parse(raw) as { response?: unknown; choices?: { delta?: { content?: unknown } }[] } | null;
    const fromChoices = p?.choices?.[0]?.delta?.content;
    if (typeof fromChoices === "string" && fromChoices) return fromChoices;
    if (typeof p?.response === "string" && p.response) return p.response;
    return "";
  } catch {
    return ""; // 跨块残留等无法解析的行
  }
}

/** 逐行读取 SSE / NDJSON 流,把每个增量交给 onDelta */
async function readStreamLines(stream: ReadableStream<Uint8Array>, onDelta: (text: string) => void): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let full = "";
  let buffer = "";
  for (;;) {
    const { done, value } = await withTimeout(reader.read(), 120_000, "AI 流式读取");
    if (done) break;
    buffer += decoder.decode(value as Uint8Array, { stream: true });
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      const delta = parseStreamLine(line);
      if (delta) {
        full += delta;
        onDelta(delta);
      }
    }
  }
  return full;
}

async function chatOnce(cfg: AiConfig, messages: ChatMessage[], timeoutMs = 120_000): Promise<string> {
  if (cfg.kind === "workers-ai") {
    if (!cfg.workersAi) throw new AiError("未配置 Workers AI 绑定", false);
    const result = await withTimeout(
      cfg.workersAi.run(cfg.model as never, { messages } as never) as Promise<unknown>,
      timeoutMs,
      "Workers AI 调用",
    );
    const text = resultText(result);
    if (!text) throw new AiError("AI 返回内容为空", true);
    return text;
  }

  let res: Response;
  try {
    res = await fetch(endpoint(cfg.baseUrl), {
      method: "POST",
      headers: requestHeaders(cfg),
      body: JSON.stringify({ model: cfg.model, messages, temperature: 0.2 }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new AiError(`AI 接口连接失败:${e instanceof Error ? e.message : e}`, true);
  }
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new AiError(`AI 接口返回 HTTP ${res.status}:${body}`, res.status === 429 || res.status >= 500);
  }
  const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) throw new AiError("AI 返回内容为空", true);
  return content.trim();
}

/**
 * 流式对话:模型每产出一段文本就通过 onDelta 回调,最终返回完整文本。
 * 供应商不支持 stream 时(content-type 非 SSE)回落为一次性返回。
 */
/**
 * 流式版本同样按顺序降级,但**只在还没向调用方吐出任何 token 之前切换**:
 * 一旦开始输出就锁定该提供商,否则两家模型的文本会拼在一起。
 */
export async function chatStream(
  cfgs: AiConfig[],
  messages: ChatMessage[],
  onDelta: (text: string) => void,
  timeoutMs = 120_000,
): Promise<string> {
  if (cfgs.length === 0) throw new AiError("未配置可用的 AI 提供商", false);
  const failures: string[] = [];
  for (const cfg of cfgs) {
    let emitted = false;
    try {
      return await chatStreamOnce(
        cfg,
        messages,
        (delta) => {
          emitted = true;
          onDelta(delta);
        },
        timeoutMs,
      );
    } catch (e) {
      if (emitted) throw e; // 已经输出,不能换家重来
      failures.push(`${cfg.name}: ${e instanceof Error ? e.message : e}`);
      console.warn(`[ai] provider ${cfg.name} failed, trying next:`, e instanceof Error ? e.message : e);
    }
  }
  throw new AiError(summarizeFailures(failures), true);
}

async function chatStreamOnce(
  cfg: AiConfig,
  messages: ChatMessage[],
  onDelta: (text: string) => void,
  timeoutMs = 120_000,
): Promise<string> {
  if (cfg.kind === "workers-ai") {
    if (!cfg.workersAi) throw new AiError("未配置 Workers AI 绑定", false);
    const stream = await withTimeout(
      cfg.workersAi.run(cfg.model as never, { messages, stream: true } as never) as Promise<unknown>,
      timeoutMs,
      "Workers AI 调用",
    );
    if (!(stream instanceof ReadableStream)) {
      const text = resultText(stream);
      if (!text) throw new AiError("AI 返回内容为空", true);
      onDelta(text);
      return text;
    }
    const full = await readStreamLines(stream, onDelta);
    if (!full.trim()) throw new AiError("AI 返回内容为空", true);
    return full.trim();
  }

  let res: Response;
  try {
    res = await fetch(endpoint(cfg.baseUrl), {
      method: "POST",
      headers: requestHeaders(cfg),
      body: JSON.stringify({ model: cfg.model, messages, temperature: 0.2, stream: true }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new AiError(`AI 接口连接失败:${e instanceof Error ? e.message : e}`, true);
  }
  if (!res.ok) {
    const body = (await res.text()).slice(0, 300);
    throw new AiError(`AI 接口返回 HTTP ${res.status}:${body}`, res.status === 429 || res.status >= 500);
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream")) {
    const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new AiError("AI 返回内容为空", true);
    onDelta(content);
    return content.trim();
  }

  const full = await readStreamLines(res.body!, onDelta);
  if (!full.trim()) throw new AiError("AI 返回内容为空", true);
  return full.trim();
}

/* ---------------- 摘要 ---------------- */

const SUMMARY_SYSTEM =
  "你是阅读助手。根据给出的文章用简体中文输出 3~5 句要点摘要:忠实原文、不添加观点、不编造信息。只输出摘要正文,不要任何前缀或格式标记。";

export function summaryMessages(title: string, plainText: string): ChatMessage[] {
  const body = plainText.length > 8000 ? `${plainText.slice(0, 8000)}…(后文截断)` : plainText;
  return [
    { role: "system", content: SUMMARY_SYSTEM },
    { role: "user", content: `标题:${title}\n\n正文:\n${body}` },
  ];
}

export async function summarize(cfgs: AiConfig[], title: string, plainText: string): Promise<string> {
  return chat(cfgs, summaryMessages(title, plainText));
}

/* ---------------- 正文分块(翻译与双语渲染共用,保证对齐) ---------------- */

const textEncoder = new TextEncoder();

/** linkedom 解析片段必须包成完整文档,否则 body/documentElement 可能缺失 */
function parseFragment(html: string) {
  return parseHTML(`<!doctype html><html><head></head><body>${html}</body></html>`);
}

/** 提取纯文本(数学节点已在入库前由 normalizeMath 归一为 $…$ 文本,会原样进入文本) */
export function htmlToText(html: string): string {
  const { document } = parseFragment(html);
  return (document.body?.textContent ?? "").replace(/\s+/g, " ").trim();
}

/**
 * 正文顶层块。先看直接子元素,若没有可用块(正文被单个 div 包着一层),
 * 再降级看孙节点,避免整篇正文变成一块。
 * (linkedom 的类型声明都是值而非类型,这里用 inferred 的局部类型)
 */
/**
 * 该元素是否有可渲染内容:文字非空,**或者含图片**。
 * 纯图块(figure>img、只包一张图的 p)文本为空,但必须保留,否则正文里的插图会整块消失。
 */
function isRenderableBlock(el: any): boolean {
  if ((el.textContent ?? "").trim() !== "") return true;
  return Boolean(el.querySelector?.("img"));
}

function blockElements(document: ReturnType<typeof parseFragment>["document"]) {
  const body = document.body;
  if (!body) return [];
  const tops = [...body.children].filter(isRenderableBlock);
  if (tops.length > 0) return tops;
  const inner = [];
  for (const el of body.children) {
    const kids = [...el.children].filter(isRenderableBlock);
    if (kids.length > 0) inner.push(...kids);
  }
  return inner.length > 0 ? inner : [];
}

/**
 * 把消毒后的正文拆成顶层块级片段,返回各块的 HTML 与纯文本。
 * 翻译前与渲染时都调用本函数,只要 content_html 不变即天然对齐。
 */
export function contentBlocks(contentHtml: string): { html: string; text: string }[] {
  const { document } = parseFragment(contentHtml);
  const blocks = blockElements(document).map((el) => ({
    html: el.outerHTML,
    text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
  }));
  if (blocks.length === 0) {
    const t = htmlToText(contentHtml);
    if (t) blocks.push({ html: contentHtml, text: t });
  }
  return blocks;
}

export function splitBlocks(contentHtml: string): string[] {
  return contentBlocks(contentHtml).map((b) => b.text);
}

/** 按累计字符数与块数上限分组,返回每组包含的下标 */
export function chunkBlocks(blocks: string[], maxChars = 2500, maxBlocks = 20): number[][] {
  const groups: number[][] = [];
  let current: number[] = [];
  let sum = 0;
  blocks.forEach((block, i) => {
    // 纯图块没有文字,不需要翻译(但保留在正文块里参与渲染)
    if (!block.trim()) return;
    if (current.length > 0 && (sum + textEncoder.encode(block).length > maxChars || current.length >= maxBlocks)) {
      groups.push(current);
      current = [];
      sum = 0;
    }
    current.push(i);
    sum += textEncoder.encode(block).length;
  });
  if (current.length > 0) groups.push(current);
  return groups;
}

const TRANSLATE_SYSTEM =
  "你是翻译引擎。用户会给出编号的文本段落,把它们全部翻译成简体中文。只输出一个 JSON 数组:第 n 个元素是编号 n 段落的译文,元素个数必须与输入段落数一致。不要合并、拆分或遗漏段落,不要输出数组以外的任何内容。";

/** 翻译一组块(下标),返回与传入下标对齐的译文;解析失败的块为 null */
export async function translateGroup(cfgs: AiConfig[], blocks: string[], indexes: number[]): Promise<(string | null)[]> {
  const payload = indexes.map((i) => `${i + 1}. ${blocks[i]}`).join("\n\n");
  const raw = await chat(cfgs, [
    { role: "system", content: TRANSLATE_SYSTEM },
    { role: "user", content: payload },
  ]);
  const parsed = parseTranslationList(raw, indexes.length);
  return parsed;
}

/**
 * 宽容解析模型输出:优先 JSON 数组(容忍 ```json 围栏与前后缀文本),
 * 失败则回退按 "1. 译文" 逐行解析;缺失项为 null。
 */
export function parseTranslationList(raw: string, expected: number): (string | null)[] {
  const out: (string | null)[] = Array.from({ length: expected }, () => null);
  let trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();

  let arr: unknown = null;
  try {
    arr = JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("[");
    const end = trimmed.lastIndexOf("]");
    if (start >= 0 && end > start) {
      try {
        arr = JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        arr = null;
      }
    }
  }

  if (Array.isArray(arr)) {
    let filled = 0;
    for (let i = 0; i < expected; i++) {
      const v = arr[i];
      if (typeof v === "string" && v.trim()) {
        out[i] = v.trim();
        filled++;
      }
    }
    if (filled > 0) return out;
    return out; // 数组存在但全空,仍按失败处理(全 null)
  }

  // 回退:按行解析,行数必须与段落数一致才采信(防止把模型拒绝语当译文)
  const lines = trimmed.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  if (lines.length !== expected) return out;
  let idx = 0;
  for (const line of lines) {
    if (idx >= expected) break;
    const m = line.match(/^\d+\s*[.、)】:：]\s*(.+)$/);
    out[idx++] = (m ? m[1] : line).trim() || null;
  }
  return out;
}
