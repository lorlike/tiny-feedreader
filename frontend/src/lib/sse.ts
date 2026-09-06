/** 手动 AI:消费流式端点的 SSE 事件(delta / blocks / done / error) */
export async function consumeSSE(
  res: Response,
  onEvent: (event: Record<string, unknown>) => void,
): Promise<void> {
  if (!res.body) throw new Error("响应不含数据流");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let newline: number;
    while ((newline = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, newline).trim();
      buf = buf.slice(newline + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload) onEvent(JSON.parse(payload) as Record<string, unknown>);
    }
  }
}
