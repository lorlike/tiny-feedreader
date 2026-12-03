import { describe, expect, it } from "vitest";
import { normalizeMath } from "../src/lib/math";
import { sanitizeHtml } from "../src/lib/sanitize";

/** 让 HTML 归一化后的定界符可断言(忽略属性/空白差异) */
const squeeze = (s: string) => s.replace(/\s+/g, " ").trim();

describe("normalizeMath", () => {
  it("MathML annotation 里的 LaTeX 还原成 $$…$$", () => {
    const html =
      '<p>看这个 <math><semantics><mrow><mi>x</mi></mrow>' +
      '<annotation encoding="application/x-tex">\\frac{a}{b}</annotation></semantics></math> 吧</p>';
    expect(squeeze(normalizeMath(html))).toContain("$$\\frac{a}{b}$$");
  });

  it("MathJax 2 的 math/tex script:block 与 inline 分开", () => {
    expect(squeeze(normalizeMath('<script type="math/tex; mode=display">x^2</script>'))).toBe("$$x^2$$");
    expect(squeeze(normalizeMath('<script type="math/tex">y</script>'))).toBe("$y$");
  });

  it("HTML 转义的 LaTeX 被还原", () => {
    const html = '<script type="math/tex; mode=display">&#92;frac&#123;1&#125;&#123;2&#125;</script>';
    expect(squeeze(normalizeMath(html))).toBe("$$\\frac{1}{2}$$");
  });

  it("\\[ … \\] 与 \\( … \\) 统一成 $ 定界符", () => {
    const out = normalizeMath("<p>前 \\[a+b\\] 中 \\(c\\) 后</p>");
    expect(squeeze(out)).toBe("<p>前 $$a+b$$ 中 $c$ 后</p>");
  });

  it("公式图片的 alt 还原成行内公式", () => {
    const out = normalizeMath('<p><img src="/f.png" alt="\\alpha"/></p>');
    expect(squeeze(out)).toBe("<p>$\\alpha$</p>");
  });

  it("代码块内的写法不动", () => {
    const html = "<pre><code>\\[not math\\]</code></pre>";
    expect(squeeze(normalizeMath(html))).toBe("<pre><code>\\[not math\\]</code></pre>");
  });

  it("没有数学内容时原样返回", () => {
    const html = "<p>普通段落,价格 $100</p>";
    expect(normalizeMath(html)).toBe(html);
  });

  it("归一化后可安全通过消毒,公式文本保留", () => {
    const html = '<p><math><annotation encoding="application/x-tex">E=mc^2</annotation></math></p>';
    const out = squeeze(sanitizeHtml(normalizeMath(html)));
    expect(out).toBe("<p>$$E=mc^2$$</p>");
  });
});
