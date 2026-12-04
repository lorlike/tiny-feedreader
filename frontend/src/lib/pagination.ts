/**
 * 页码窗口:两端固定显示,当前页左右各 1 页,其余用省略号。
 * 例(total=20, current=10) → [1, "ellipsis", 9, 10, 11, "ellipsis", 20]
 */
export type PageEntry = number | "ellipsis";

export function pageWindow(current: number, total: number): PageEntry[] {
  if (total <= 7) return Array.from({ length: Math.max(0, total) }, (_, i) => i + 1);
  const out: PageEntry[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) out.push("ellipsis");
  for (let i = start; i <= end; i++) out.push(i);
  if (end < total - 1) out.push("ellipsis");
  out.push(total);
  return out;
}
