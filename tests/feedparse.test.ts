import { describe, expect, it } from "vitest";
import { parseFeed } from "../src/lib/feedparse";

const RSS = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>示例博客</title>
    <link>https://blog.example.com/</link>
    <description>一个示例</description>
    <item>
      <title>第一篇文章</title>
      <link>https://blog.example.com/posts/1</link>
      <guid isPermaLink="false">post-1</guid>
      <pubDate>Thu, 01 Jan 2026 08:00:00 GMT</pubDate>
      <dc:creator>张三</dc:creator>
      <description>短摘要</description>
      <content:encoded><![CDATA[<p>全文内容 <b>加粗</b></p>]]></content:encoded>
    </item>
    <item>
      <title>第二篇文章</title>
      <link>https://blog.example.com/posts/2</link>
      <guid>https://blog.example.com/posts/2</guid>
      <pubDate>invalid-date</pubDate>
      <description>只有摘要</description>
    </item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Atom Feed</title>
  <subtitle>原子订阅</subtitle>
  <link rel="self" href="https://atom.example.com/feed"/>
  <link rel="alternate" href="https://atom.example.com/"/>
  <entry>
    <id>urn:uuid:aaa-bbb</id>
    <title>原子条目</title>
    <link rel="alternate" href="https://atom.example.com/entry/1"/>
    <published>2026-02-01T10:00:00Z</published>
    <author><name>李四</name></author>
    <content type="html">&lt;p&gt;原子正文&lt;/p&gt;</content>
  </entry>
</feed>`;

const RDF = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel rdf:about="https://rdf.example.com/">
    <title>RDF 站点</title>
    <link>https://rdf.example.com/</link>
    <description>RDF 描述</description>
  </channel>
  <item rdf:about="https://rdf.example.com/1">
    <title>RDF 文章</title>
    <link>https://rdf.example.com/1</link>
    <dc:date>2026-03-01T00:00:00Z</dc:date>
    <description>RDF 正文</description>
  </item>
</rdf:RDF>`;

describe("parseFeed", () => {
  it("解析 RSS 2.0:content:encoded 优先,creator 可读", () => {
    const feed = parseFeed(RSS);
    expect(feed.title).toBe("示例博客");
    expect(feed.siteUrl).toBe("https://blog.example.com/");
    expect(feed.items).toHaveLength(2);
    expect(feed.items[0]).toMatchObject({
      guid: "post-1",
      url: "https://blog.example.com/posts/1",
      title: "第一篇文章",
      author: "张三",
    });
    expect(feed.items[0].contentHtml).toContain("加粗");
    expect(feed.items[0].publishedAt).toBe(Math.floor(Date.parse("2026-01-01T08:00:00Z") / 1000));
  });

  it("RSS 日期无效时返回 null,由调用方兜底", () => {
    const feed = parseFeed(RSS);
    expect(feed.items[1].publishedAt).toBeNull();
  });

  it("解析 Atom:alternate 链接、content 实体解码", () => {
    const feed = parseFeed(ATOM);
    expect(feed.title).toBe("Atom Feed");
    expect(feed.siteUrl).toBe("https://atom.example.com/");
    const item = feed.items[0];
    expect(item.guid).toBe("urn:uuid:aaa-bbb");
    expect(item.url).toBe("https://atom.example.com/entry/1");
    expect(item.author).toBe("李四");
    expect(item.contentHtml).toContain("原子正文");
    expect(item.publishedAt).toBe(Math.floor(Date.parse("2026-02-01T10:00:00Z") / 1000));
  });

  it("解析 RSS 1.0 (RDF)", () => {
    const feed = parseFeed(RDF);
    expect(feed.title).toBe("RDF 站点");
    expect(feed.items[0]).toMatchObject({
      guid: "https://rdf.example.com/1",
      title: "RDF 文章",
    });
  });

  it("非 feed 内容抛错", () => {
    expect(() => parseFeed("<html><body>hello</body></html>")).toThrow(/无法识别/);
  });
});
