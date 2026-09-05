/**
 * 粗略语言检测:按 CJK 字符占比判断是否中文,无需额外依赖。
 * 返回 "zh" / "other";空内容返回 "other"(视为可翻译)。
 */
export function detectLang(text: string): "zh" | "other" {
  const sample = text.slice(0, 2000);
  const cjk = (sample.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g) ?? []).length;
  const latin = (sample.match(/[A-Za-z]/g) ?? []).length;
  if (cjk + latin === 0) return "other";
  return cjk / (cjk + latin) >= 0.3 ? "zh" : "other";
}
