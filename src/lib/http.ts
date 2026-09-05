const MAX_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

export const USER_AGENT = "tiny-feedreader/1.0 (RSS reader; +https://github.com/lorlike/tiny-feedreader)";

export type LimitedResponse = {
  status: number;
  ok: boolean;
  headers: Headers;
  text: string;
};

/**
 * 带超时与体积上限的 GET:流式读取,超过 MAX_BYTES 立即中止,
 * 防止恶意/异常源拖垮 Worker(内存与 CPU)。
 */
export async function fetchLimited(url: string, headers: Record<string, string> = {}): Promise<LimitedResponse> {
  const res = await fetch(url, {
    headers: { "user-agent": USER_AGENT, ...headers },
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > MAX_BYTES) {
    await res.body?.cancel();
    throw new Error(`响应体超过 ${MAX_BYTES / 1024 / 1024}MB 上限`);
  }

  if (!res.body) {
    return { status: res.status, ok: res.ok, headers: res.headers, text: "" };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error(`响应体超过 ${MAX_BYTES / 1024 / 1024}MB 上限`);
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { status: res.status, ok: res.ok, headers: res.headers, text: new TextDecoder().decode(merged) };
}
