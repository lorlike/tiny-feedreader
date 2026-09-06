import type { Child, FC } from "hono/jsx";

const dateFmt = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function fmtDate(unixSeconds: number | null | undefined): string {
  if (!unixSeconds) return "";
  return dateFmt.format(new Date(unixSeconds * 1000));
}

export const Layout: FC<{ title: string; children?: Child }> = ({ title, children }) => (
  <html lang="zh-CN">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title} · tiny-feedreader</title>
      <link
        rel="icon"
        href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23f80'/%3E%3Ccircle cx='9' cy='23' r='3' fill='%23fff'/%3E%3Cpath d='M6 13a13 13 0 0 1 13 13h-4a9 9 0 0 0-9-9zM6 6a20 20 0 0 1 20 20h-4a16 16 0 0 0-16-16z' fill='%23fff'/%3E%3C/svg%3E"
      />
      <link rel="stylesheet" href="/style.css" />
      <script src="/app.js" defer />
    </head>
    <body>{children}</body>
  </html>
);

export const Nav: FC<{ refresh?: boolean }> = ({ refresh = true }) => (
  <header class="topbar">
    <a class="brand" href="/">
      tiny-feedreader
    </a>
    <nav>
      {refresh && (
        <button class="navlink" type="button" id="refresh-btn" data-action="refresh">
          刷新
        </button>
      )}
      <a class="navlink" href="/feeds">
        订阅源
      </a>
      <a class="navlink" href="/settings">
        设置
      </a>
      <form method="post" action="/logout" class="inline">
        <button class="navlink" type="submit">
          退出
        </button>
      </form>
    </nav>
  </header>
);

export const Flash: FC<{ msg?: string }> = ({ msg }) =>
  msg ? (
    <p class="flash" role="status">
      {msg}
    </p>
  ) : null;
