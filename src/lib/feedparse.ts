import { XMLParser } from "fast-xml-parser";

export type NormalizedItem = {
  guid: string;
  url: string | null;
  title: string;
  author: string | null;
  /** Unix 秒;源未提供时由调用方落抓取时间 */
  publishedAt: number | null;
  contentHtml: string | null;
};

export type NormalizedFeed = {
  title: string | null;
  description: string | null;
  siteUrl: string | null;
  items: NormalizedItem[];
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
});

type XmlNode = string | number | boolean | XmlNode[] | { [k: string]: XmlNode };

function asArray(value: unknown): XmlNode[] {
  if (value == null) return [];
  return (Array.isArray(value) ? value : [value]) as XmlNode[];
}

/** 取节点文本:string 直取;对象取 #text;xhtml 子树递归序列化文本 */
function text(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return text(value[0]);
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (typeof obj["#text"] === "string") return obj["#text"].trim() || null;
    for (const key of Object.keys(obj)) {
      if (key.startsWith("@_")) continue;
      const inner = text(obj[key]);
      if (inner) return inner;
    }
  }
  return null;
}

function parseDate(value: unknown): number | null {
  const s = text(value);
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
}

function attr(node: unknown, name: string): string | null {
  if (node && typeof node === "object" && !Array.isArray(node)) {
    const v = (node as Record<string, unknown>)[`@_${name}`];
    return typeof v === "string" ? v : null;
  }
  return null;
}

/** Atom 的 rel 属性:无 rel 或 rel=alternate 视为正文链接 */
function atomLink(entry: unknown): string | null {
  for (const link of asArray((entry as Record<string, unknown>)?.link)) {
    const rel = attr(link, "rel");
    const href = attr(link, "href");
    if (href && (!rel || rel === "alternate")) return href;
  }
  return null;
}

function contentHashFallback(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return `hash:${(h >>> 0).toString(36)}`;
}

export function parseFeed(xml: string): NormalizedFeed {
  const doc = parser.parse(xml) as Record<string, unknown>;

  // RSS 2.0
  const rss = doc.rss as Record<string, unknown> | undefined;
  if (rss?.channel) {
    const channel = rss.channel as Record<string, unknown>;
    const items = asArray(channel.item).map((raw): NormalizedItem => {
      const item = raw as Record<string, unknown>;
      const link = text(item.link);
      const guid = text(item.guid) ?? link ?? contentHashFallback(JSON.stringify(item).slice(0, 500));
      const content = text(item["content:encoded"]) ?? text(item.content) ?? text(item.description);
      return {
        guid,
        url: link,
        title: text(item.title) ?? "(无标题)",
        author: text(item.author) ?? text(item["dc:creator"]),
        publishedAt: parseDate(item.pubDate) ?? parseDate(item["dc:date"]),
        contentHtml: content,
      };
    });
    return {
      title: text(channel.title),
      description: text(channel.description),
      siteUrl: text(channel.link),
      items,
    };
  }

  // RSS 1.0 (RDF)
  const rdf = doc["rdf:RDF"] as Record<string, unknown> | undefined;
  if (rdf) {
    const channel = rdf.channel as Record<string, unknown> | undefined;
    const items = asArray(rdf.item).map((raw): NormalizedItem => {
      const item = raw as Record<string, unknown>;
      const link = text(item.link);
      const guid = text(item["dc:identifier"]) ?? link ?? contentHashFallback(JSON.stringify(item).slice(0, 500));
      return {
        guid,
        url: link,
        title: text(item.title) ?? "(无标题)",
        author: text(item["dc:creator"]),
        publishedAt: parseDate(item["dc:date"]),
        contentHtml: text(item.description),
      };
    });
    return {
      title: text(channel?.title),
      description: text(channel?.description),
      siteUrl: text(channel?.link),
      items,
    };
  }

  // Atom
  const feed = doc.feed as Record<string, unknown> | undefined;
  if (feed) {
    const items = asArray(feed.entry).map((raw): NormalizedItem => {
      const entry = raw as Record<string, unknown>;
      const link = atomLink(entry);
      const guid = text(entry.id) ?? link ?? contentHashFallback(JSON.stringify(entry).slice(0, 500));
      const content = text(entry.content) ?? text(entry.summary);
      return {
        guid,
        url: link,
        title: text(entry.title) ?? "(无标题)",
        author: text((entry.author as Record<string, unknown> | undefined)?.name),
        publishedAt: parseDate(entry.published) ?? parseDate(entry.updated),
        contentHtml: content,
      };
    });
    return {
      title: text(feed.title),
      description: text(feed.subtitle),
      siteUrl: atomLink(feed),
      items,
    };
  }

  throw new Error("无法识别的 feed 格式(仅支持 RSS 2.0 / Atom / RSS 1.0)");
}
