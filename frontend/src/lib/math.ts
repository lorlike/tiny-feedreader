/**
 * KaTeX 按需加载:只有文章里真的出现公式时才去加载渲染引擎与样式,
 * 不拖慢普通文章的打开速度。
 *
 * 公式来源是入库前 `lib/math.ts` 归一化出来的纯文本定界符:
 * 正文 HTML 里的 `$…$` / `$$…$$`、以及译文段落里的同样写法。
 */

type KatexRenderer = (tex: string, el: HTMLElement, displayMode: boolean) => void;
type KatexModule = {
  render: (tex: string, el: HTMLElement, options?: Record<string, unknown>) => void;
};

let rendererPromise: Promise<KatexRenderer | null> | null = null;

async function loadRenderer(): Promise<KatexRenderer | null> {
  rendererPromise ??= (async () => {
    try {
      // CSS 动态 import:Vite 会把它单独打包(含字体),首次有公式时才加载
      await import("katex/dist/katex.min.css");
      const mod = (await import("katex")) as unknown as KatexModule & { default?: KatexModule };
      const katex = mod.default ?? mod;
      if (typeof katex.render !== "function") return null;
      return (tex, el, displayMode) =>
        katex.render(tex, el, {
          displayMode,
          throwOnError: false,
          trust: false,
          strict: false,
          output: "html",
        });
    } catch {
      return null;
    }
  })();
  return rendererPromise;
}

const BLOCK_TAGS = new Set(["P", "DIV", "LI", "TD", "TH", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "FIGCAPTION"]);

/** `$$…$$` 独占一行(前后只有空白)时按块级公式渲染 */
function looksDisplay(text: string, matchStart: number, matchEnd: number): boolean {
  const before = text.slice(0, matchStart).trim();
  const after = text.slice(matchEnd).trim();
  return before === "" && after === "";
}

/**
 * 在 root 内的文本节点里查找公式并就地渲染。
 * 跳过 code/pre/a/已有的 .katex,避免二次渲染与破坏代码块。
 */
function renderInTextNode(textNode: Text, render: KatexRenderer): boolean {
  const parent = textNode.parentElement;
  if (!parent) return false;
  if (parent.closest("code, pre, a, .katex")) return false;
  const text = textNode.data;
  if (!text.includes("$")) return false;

  const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  const matches = [...text.matchAll(re)];
  if (matches.length === 0) return false;

  const frag = document.createDocumentFragment();
  let last = 0;
  let rendered = false;

  for (const m of matches) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (start > last) frag.appendChild(document.createTextNode(text.slice(last, start)));

    const tex = (m[1] ?? m[2] ?? "").trim();
    const display = m[1] !== undefined && looksDisplay(text, start, end) && BLOCK_TAGS.has(parent.tagName);

    if (!tex) {
      frag.appendChild(document.createTextNode(m[0]));
    } else {
      const holder = document.createElement(display ? "div" : "span");
      holder.className = display ? "math-display" : "math-inline";
      try {
        render(tex, holder, display);
        rendered = true;
      } catch {
        holder.textContent = m[0];
      }
      frag.appendChild(holder);
    }
    last = end;
  }
  if (!rendered) return false;
  if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));

  textNode.replaceWith(frag);
  return true;
}

/**
 * 渲染 root 下所有公式。要求 root 已经在 DOM 中(KaTeX 需要可测量高度)。
 * 返回本次是否真的渲染过公式,调用方可据此决定是否再等样式表加载。
 */
export async function renderMath(root: Element): Promise<boolean> {
  const textNodes: Text[] = [];
  const walker = document.createTreeWalker(root, 4 /* SHOW_TEXT */);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = (node as Text).data;
    if (value.includes("$")) textNodes.push(node as Text);
  }
  if (textNodes.length === 0) return false;

  const render = await loadRenderer();
  if (!render) return false;

  let changed = false;
  for (const node of textNodes) {
    if (!node.isConnected) continue;
    if (renderInTextNode(node, render)) changed = true;
  }
  return changed;
}
