import { parseHTML } from "linkedom";

/**
 * 入库前的数学公式归一化:把各种 LaTeX / MathML / 公式图片写法统一成
 * 纯文本定界符 —— 行内 `$…$`,块级 `$$…$$`。
 *
 * 归一化必须发生在入库之前:消毒白名单会剥掉 <math>/<annotation>/<script>,
 * 原始 LaTeX 只存在于这些节点里,一旦被剥壳就永久丢失。
 *
 * 为什么要还原 HTML 转义:MathJax 系生成器(Hexo/Hugo/Pelican/公众号导出)
 * 会把 `$` 写成 `&#36;`、把 `\` 写成 `&#92;`,只取 textContent
 * 会得到 `\frac` 这种根本没法解析的公式。
 */

/** 只还原公式相关的字符引用,不碰 &amp; &lt; 等 HTML 语法字符 */
const MATH_ENTITIES: Record<string, string> = {
  "#36": "$",
  "#x24": "$",
  "#92": "\\",
  "#x5c": "\\",
  "#123": "{",
  "#x7b": "{",
  "#125": "}",
  "#x7d": "}",
  amp: "&",
  nbsp: " ",
  quot: '"',
  apos: "'",
};

const ENTITY_RE = /&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g;

function decodeMathEntities(input: string): string {
  const out = input.replace(ENTITY_RE, (whole, name: string) => {
    const mapped = MATH_ENTITIES[name];
    if (mapped !== undefined) return mapped;
    if (name.startsWith("#x") || name.startsWith("#X")) {
      const code = Number.parseInt(name.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    if (name.startsWith("#")) {
      const code = Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return whole;
  });
  // markdown 里对美元符号的转义(`\$100`)在公式里没有意义
  return out.replace(/\\\$/g, "$");
}

// MathJax 用 math/tex;MathML 标准写法是 application/x-tex,两种都要认
const LATEX_ANNOTATION = /(x-)?tex|latex/i;
const LATEX_SCRIPT_TYPE = /math\/(tex|latex|x-tex)/i;

/** 代码/链接:里面的内容一律不改造 */
const VERBATIM = /^(code|pre|a)$/i;

function insideVerbatim(el: any): boolean {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    if (VERBATIM.test(String(p.tagName ?? ""))) return true;
  }
  return false;
}

/** `<annotation encoding="application/x-tex">` 里的原始 LaTeX */
function texAnnotation(mathEl: any): string | null {
  for (const node of [...mathEl.querySelectorAll("annotation")]) {
    const type = String(node.getAttribute?.("encoding") ?? node.getAttribute?.("type") ?? "");
    if (!LATEX_ANNOTATION.test(type)) continue;
    const tex = decodeMathEntities(String(node.textContent ?? "")).trim();
    if (tex) return tex;
  }
  return null;
}

/** `<script type="math/tex; mode=display">`(MathJax 2 就地渲染前的形态) */
function texScript(el: any): string | null {
  if (String(el.tagName ?? "").toLowerCase() !== "script") return null;
  const type = String(el.getAttribute?.("type") ?? "");
  if (!LATEX_SCRIPT_TYPE.test(type)) return null;
  const tex = decodeMathEntities(String(el.textContent ?? "")).trim();
  if (!tex) return null;
  return /display|block/i.test(type) ? `$$${tex}$$` : `$${tex}$`;
}

/** 公式图片的 alt/title(WordPress、公众号导出的常见写法) */
function imageTex(el: any): string | null {
  if (String(el.tagName ?? "").toLowerCase() !== "img") return null;
  for (const candidate of [el.getAttribute?.("alt"), el.getAttribute?.("title")]) {
    const trimmed = String(candidate ?? "").trim();
    if (!trimmed) continue;
    // 已经是 $…$ 形式的原样保留
    if (/^\${1,2}[\s\S]*\${1,2}$/.test(trimmed)) return trimmed;
    // 否则要像 LaTeX:含反斜杠命令
    if (!/\\[a-zA-Z]{2,}/.test(trimmed)) continue;
    return `$${trimmed}$`;
  }
  return null;
}

/** 把一个元素还原成 LaTeX 文本;不是公式元素返回 null */
function elementTex(el: any): string | null {
  if (String(el.tagName ?? "").toLowerCase() === "math") {
    const tex = texAnnotation(el);
    // 没有 LaTeX annotation 就没法还原:交给正常剥壳流程
    return tex ? `$$${tex}$$` : null;
  }
  return texScript(el) ?? imageTex(el);
}

/** `\[ … \]` → `$$ … $$`;`\( … \)` → `$ … $` */
function normalizeDelimiters(s: string): string {
  return s
    .replace(/\\\[([\s\S]+?)\\\]/g, (_m, body: string) => `$$${body}$$`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_m, body: string) => `$${body}$`);
}

/** 没有这些迹象就快速返回,避免每篇文章都多解析一次 DOM */
const FAST_PATH = /<math|<script|<img|\\[[(]|math\/tex/i;

/**
 * 数学归一化主入口。输入为 feed / 原文页的原始 HTML,输出仍是 HTML:
 * 1. 公式元素(<math> 的 tex annotation、math/tex script、公式图片)就地换成定界符文本
 * 2. `\[…\]` / `\(…\)` 统一成 `$$…$$` / `$…$`
 * 3. 行内代码、代码块、链接内一律不动
 * 输出应再交给 sanitizeHtml 消毒后入库。
 */
export function normalizeMath(html: string): string {
  if (!html || !FAST_PATH.test(html)) return html;

  const { document } = parseHTML(`<!doctype html><html><head></head><body>${html}</body></html>`);
  const body = document.body;
  if (!body) return html;

  // 文档序:父节点(<math>)先于子节点(annotation)处理,嵌套安全
  for (const el of [...body.querySelectorAll("*")]) {
    if (!el.parentNode) continue; // 已被父节点替换掉
    const tex = elementTex(el);
    if (tex === null) continue;
    if (insideVerbatim(el)) continue;
    el.replaceWith(document.createTextNode(tex));
  }

  const walker = document.createTreeWalker(body, 4 /* SHOW_TEXT */);
  const textNodes: any[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) textNodes.push(node);
  for (const node of textNodes) {
    const parent = node.parentElement;
    if (parent && VERBATIM.test(String(parent.tagName ?? ""))) continue;
    const next = normalizeDelimiters(String(node.data ?? ""));
    if (next !== node.data) node.data = next;
  }

  return body.innerHTML ?? html;
}
