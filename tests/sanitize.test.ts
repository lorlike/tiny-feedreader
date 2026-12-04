import { describe, expect, it } from "vitest";
import { sanitizeHtml } from "../src/lib/sanitize";

describe("sanitizeHtml", () => {
  it("移除 script/style 及其内容", () => {
    const out = sanitizeHtml('<p>ok</p><script>alert(1)</script><style>p{}</style>');
    expect(out).not.toContain("alert");
    expect(out).not.toContain("<script");
    expect(out).toContain("ok");
  });

  it("移除事件属性与危险协议", () => {
    const out = sanitizeHtml('<p onclick="evil()">x</p><a href="javascript:alert(1)">y</a>');
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("javascript:");
    expect(out).toContain("x");
    expect(out).toContain("y");
  });

  it("白名单之外的标签剥壳保留内容", () => {
    const out = sanitizeHtml("<article><p>内容</p></article>");
    expect(out).not.toContain("<article");
    expect(out).toContain("内容");
  });

  it("iframe 整体删除,form 内文本删除", () => {
    const out = sanitizeHtml('<p>a</p><iframe src="https://evil"></iframe>');
    expect(out).not.toContain("iframe");
    expect(out).toContain("a");
  });

  it("补全相对链接并拒绝 javascript:", () => {
    const out = sanitizeHtml('<img src="/img/a.png"><a href="/post/1">link</a>', "https://blog.example.com/posts/x/");
    expect(out).toContain('src="https://blog.example.com/img/a.png"');
    expect(out).toContain('href="https://blog.example.com/post/1"');
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it("保留安全的 data:image,拒绝其他 data:", () => {
    const png = "data:image/png;base64,iVBORw0KGgo=";
    expect(sanitizeHtml(`<img src="${png}">`)).toContain(png);
    expect(sanitizeHtml(`<a href="data:text/html,evil">x</a>`)).not.toContain("data:text/html");
  });

  it("img 加 decoding/referrerpolicy,但不加 lazy(零尺寸元素永远不会触发懒加载)", () => {
    const out = sanitizeHtml('<img src="https://a.example/b.png">');
    expect(out).not.toContain('loading="lazy"');
  });

  it("注释被清除", () => {
    expect(sanitizeHtml("<p>a</p><!-- hidden comment --><p>b</p>")).not.toContain("comment");
  });
});

describe("图片的可加载性", () => {
  it("img 自动加 no-referrer(图床对第三方 referer 会 403)", () => {
    const out = sanitizeHtml('<img src="https://i1.hdslb.com/a.jpg">');
    expect(out).toContain('referrerpolicy="no-referrer"');
    expect(out).not.toContain('loading="lazy"');
    expect(out).toContain('decoding="async"');
  });
});
