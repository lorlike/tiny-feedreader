import { parseHTML } from "linkedom";

/**
 * HTML 白名单消毒:feed 与原文页内容入库前的唯一防线。
 * - 危险标签(script/iframe/form/…)连子树删除
 * - 白名单之外的标签剥壳保留文本
 * - 属性仅保留各标签白名单;URL 校验协议
 */

const DROP_WITH_SUBTREE = new Set([
  "script", "style", "iframe", "frame", "frameset", "object", "embed", "applet",
  "form", "input", "button", "textarea", "select", "option", "optgroup",
  "link", "meta", "base", "title", "noscript", "template", "svg", "math",
  "video", "audio", "source", "track", "canvas", "dialog", "slot", "portal",
]);

const ALLOWED = new Set([
  "p", "br", "hr", "a", "img", "picture",
  "h1", "h2", "h3", "h4", "h5", "h6",
  "ul", "ol", "li", "dl", "dt", "dd", "blockquote", "q", "cite",
  "pre", "code", "kbd", "samp", "var",
  "em", "strong", "b", "i", "u", "s", "del", "ins", "mark", "small", "sub", "sup", "abbr",
  "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "col", "colgroup",
  "figure", "figcaption", "details", "summary", "span", "div", "center", "font", "time", "wbr",
]);

const TAG_ATTRS: Record<string, string[]> = {
  a: ["href", "title"],
  img: ["src", "alt", "title", "width", "height"],
  font: ["color"],
  ol: ["start"],
  li: ["value"],
  th: ["colspan", "rowspan"],
  td: ["colspan", "rowspan"],
  col: ["span"],
  colgroup: ["span"],
  time: ["datetime"],
};

const URL_ATTRS = new Set(["href", "src"]);
const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

function resolveUrl(value: string, baseUrl: string | undefined, isImg: boolean): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (isImg && /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(trimmed)) return trimmed;
  const scheme = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (scheme) {
    const protocol = `${scheme[1].toLowerCase()}:`;
    return SAFE_PROTOCOLS.has(protocol) ? trimmed : null;
  }
  if (trimmed.startsWith("#")) return null;
  if (!baseUrl) return null;
  try {
    return new URL(trimmed, baseUrl).href;
  } catch {
    return null;
  }
}

export function sanitizeHtml(html: string, baseUrl?: string): string {
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const body = document.body;
  if (!body) return "";

  const stack = [...body.children];
  while (stack.length > 0) {
    const el = stack.shift()!;
    const tag = el.tagName.toLowerCase();

    if (DROP_WITH_SUBTREE.has(tag)) {
      el.remove();
      continue;
    }

    if (!ALLOWED.has(tag)) {
      // 剥壳:子节点上移,继续处理
      const parent = el.parentNode;
      if (!parent) continue;
      const kids = [...el.childNodes];
      for (const kid of kids) parent.insertBefore(kid, el);
      el.remove();
      stack.unshift(...kids.filter((k) => k.nodeType === 1));
      continue;
    }

    const isImg = tag === "img";
    const allowedAttrs = new Set(TAG_ATTRS[tag] ?? []);
    for (const attrName of [...el.getAttributeNames()]) {
      const name = attrName.toLowerCase();
      if (!allowedAttrs.has(name) || name.startsWith("on")) {
        el.removeAttribute(attrName);
        continue;
      }
      if (URL_ATTRS.has(name)) {
        const resolved = resolveUrl(el.getAttribute(attrName) ?? "", baseUrl, isImg);
        if (resolved === null) el.removeAttribute(attrName);
        else el.setAttribute(attrName, resolved);
      }
    }
    if (isImg) {
      // 不用 loading="lazy":源里的图大多没写 width/height,懒加载时初始尺寸是 0×0,
      // IntersectionObserver 对零面积元素不触发,图片会一直不加载。
      el.setAttribute("decoding", "async");
      // 不带 Referer:很多图床(B 站、微博等)对第三方 referer 直接 403,直链却能打开
      el.setAttribute("referrerpolicy", "no-referrer");
    }
    if (tag === "a" && el.getAttribute("href")) {
      el.setAttribute("rel", "noopener noreferrer");
      el.setAttribute("target", "_blank");
    }

    stack.push(...el.children);
  }

  return body.innerHTML.replace(/<!--[\s\S]*?-->/g, "");
}
