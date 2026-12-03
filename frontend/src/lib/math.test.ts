import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseHTML } from "linkedom";

// KaTeX 依赖真实 DOM 与 css 加载,这里换成记录调用的假渲染器
vi.mock("katex/dist/katex.min.css", () => ({}));
vi.mock("katex", () => ({
  default: {
    render: (tex: string, el: HTMLElement, options?: { displayMode?: boolean }) => {
      el.textContent = options?.displayMode ? `[D:${tex}]` : `[I:${tex}]`;
    },
  },
}));

const { renderMath } = await import("./math");

/** 用 linkedom 造一个页面,渲染结果直接读 innerHTML 断言 */
function mount(html: string) {
  const { window, document } = parseHTML(`<!doctype html><html><body><div id="root">${html}</div></body></html>`);
  Object.assign(globalThis, { window, document });
  return document.getElementById("root")!;
}

describe("renderMath", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("行内公式渲染成行内节点", async () => {
    const root = mount("<p>前后 $a^2+b^2$ 结束</p>");
    expect(await renderMath(root)).toBe(true);
    expect(root.innerHTML).toBe("<p>前后 <span class=\"math-inline\">[I:a^2+b^2]</span> 结束</p>");
  });

  it("独占一行的 $$…$$ 渲染成块级", async () => {
    const root = mount("<p>$$\\int_0^1 x^2$$</p>");
    await renderMath(root);
    expect(root.innerHTML).toBe('<p><div class="math-display">[D:\\int_0^1 x^2]</div></p>');
  });

  it("夹在文字中的 $$…$$ 视作行内", async () => {
    const root = mount("<p>见 $$x$$ 式</p>");
    await renderMath(root);
    expect(root.innerHTML).toContain('[I:x]');
  });

  it("代码块与链接里的 $ 不动", async () => {
    const root = mount("<pre><code>$x$</code></pre><p><a href=\"#\">$y$</a></p>");
    expect(await renderMath(root)).toBe(false);
    expect(root.innerHTML).toBe('<pre><code>$x$</code></pre><p><a href="#">$y$</a></p>');
  });

  it("没有公式时不触发加载", async () => {
    const root = mount("<p>纯文本,价格 $100</p>");
    expect(await renderMath(root)).toBe(false);
  });

  it("译文段落里的公式同样渲染", async () => {
    const root = mount('<div class="trans">译文 $E=mc^2$ 结束</div>');
    await renderMath(root);
    expect(root.innerHTML).toContain("[I:E=mc^2]");
  });
});
