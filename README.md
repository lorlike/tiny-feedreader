# tiny-feedreader

一个类 Miniflux 的极简在线 RSS 阅读器,内置 AI 翻译与摘要,单 Worker + D1 部署在 Cloudflare Workers 上,免费额度即可长期使用。

- 需求文档:[REQUIREMENTS.md](./REQUIREMENTS.md)
- 架构文档:[ARCHITECTURE.md](./ARCHITECTURE.md)

## 功能

- RSS 2.0 / Atom / RSS 1.0 订阅,Cron 定时抓取 + 手动"立即刷新"
- 每源可独立开关:全文提取(Readability)、AI 自动摘要、AI 自动翻译
- AI 双通道:模型名填 `@cf/…` 走 Cloudflare Workers AI(免费额度、无需 Key);填其它名字走任意 OpenAI 兼容接口(DeepSeek / OpenAI / OpenRouter / 本地 Ollama…)
- 翻译为段落级双语对照,可一键切换"只看译文";手动操作走 SSE 流式实时渲染
- 未读/已读、收藏(清理时永久保留)、浏览历史、按源浏览
- 全文搜索(标题 + 正文,支持中文)、全部标为已读
- 浅色/深色主题切换(首次访问按系统偏好初始化)
- 鉴权交给 Cloudflare Access(Zero Trust),应用内不再有密码;已读文章按可配置天数自动清理

## 快速开始(本地开发)

```bash
pnpm install
pnpm db:migrate:local     # 初始化本地 D1(首次)
pnpm build:web            # 构建前端(或 pnpm dev:web 启动 Vite 热更新,API 代理到 8787)
cp .dev.vars.example .dev.vars   # 本地跳过 Access 验签(wrangler dev 不经过 Access 网关)
pnpm dev                  # http://localhost:8787
```

测试:

```bash
pnpm typecheck
pnpm test
```

## 部署到 Cloudflare

```bash
pnpm exec wrangler login
pnpm exec wrangler d1 create tiny-feedreader   # 回填 wrangler.toml 的 database_id
pnpm db:migrate:remote
pnpm deploy
```

可选但推荐:启用 API Key 静态加密(否则 Key 明文存库,设置页会提示):

```bash
pnpm exec wrangler secret put ENCRYPTION_KEY   # 输入任意 32 字节随机串
```

### 用 Cloudflare Access 保护应用(必需)

应用自身没有登录页,身份由 Cloudflare Access 提供:

1. Zero Trust > Access controls > Applications > **Add an application > Self-hosted**,域名填你的阅读器域名(如 `feedreader.example.com`),策略限定为本人邮箱。
2. 把应用的 **Application Audience (AUD) Tag** 和团队域名写进 `wrangler.toml` 的 `[vars]`:

   ```toml
   [vars]
   ACCESS_TEAM_DOMAIN = "https://<team>.cloudflareaccess.com"
   ACCESS_AUD = "<Application Audience Tag>"
   ```

3. `pnpm deploy`,再访问域名,先过 Access 登录页,然后直接进入应用。

Worker 会对每个请求校验 Access 附带的 `Cf-Access-Jwt-Assertion`(RS256,校验签名 / `iss` / `aud` / 过期时间),因此绕过 Access 直连 Worker 也会被拒。`ACCESS_AUD` 未配置时视为本地开发直接放行,**生产必须配置**。

部署完成后到 `/settings` 填 AI 的 Base URL / API Key / 模型名。

## 配置说明

| 配置 | 位置 | 说明 |
|---|---|---|
| 抓取调度 | `wrangler.toml` `[triggers]` | 每分钟 tick(默认);用户感知频率在源编辑页按源设置(15 分钟 ~ 每天) |
| 数据保留 | 设置页 | 已读文章保留天数,默认 90,收藏永久保留 |
| AI 服务 | 设置页 | 模型名填 `@cf/google/gemma-4-26b-a4b-it` 等即用 Workers AI(免费 10,000 Neurons/天);填其它模型名则需 OpenAI 兼容 Base URL + API Key |
| Key 加密 | `ENCRYPTION_KEY` secret | 配置后 API Key 以 AES-GCM 加密存 D1 |
| 鉴权 | `wrangler.toml` `[vars]` + Zero Trust | `ACCESS_TEAM_DOMAIN` / `ACCESS_AUD`;本地用 `.dev.vars` 的 `ACCESS_DEV_BYPASS=1` 跳过验签 |

## 目录结构

```
src/                # Worker:Hono JSON API + 定时任务
├── index.ts        # 入口:fetch + scheduled
├── app.tsx         # 中间件(初始化/CSRF/会话)+ /api 挂载 + SPA 回退
├── cron.ts         # 调度 tick 与每日清理
├── jobs/           # 任务队列:抓取 / 全文提取 / AI
├── lib/            # feed 解析、消毒、认证、AI 客户端等
└── routes/api.tsx  # 全部 JSON 端点
frontend/           # Vite + React + Tailwind + shadcn 风格 SPA
└── src/            # pages / components(ui)/ lib(api/sse/session/theme)
migrations/         # D1 迁移(drizzle-kit 生成)
```

后续开发的入口说明见 [CLAUDE.md](./CLAUDE.md)。

## 技术栈

Hono · Drizzle ORM · Cloudflare D1 · fast-xml-parser · @mozilla/readability + linkedom · Vite + React + Tailwind + shadcn 风格组件 · pnpm。
