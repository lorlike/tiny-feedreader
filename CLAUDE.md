# CLAUDE.md

面向后续开发(含 AI 会话)的项目速览。细节见 [ARCHITECTURE.md](./ARCHITECTURE.md)、需求见 [REQUIREMENTS.md](./REQUIREMENTS.md)。

## 项目是什么

单用户极简 RSS 阅读器,类 Miniflux,带 AI 摘要与翻译。部署在 Cloudflare Workers(单 Worker + D1 + Cron),前端为 Vite + React 19 SPA。

- **Worker(`src/`)**:Hono 纯 JSON API(`/api/*`)+ 静态资源回退 + scheduled 定时任务
- **前端(`frontend/`)**:React 19 + React Router 7 + TanStack Query 5 + Tailwind v4 + shadcn/ui(Radix,源码在 `src/components/ui/`)
- **数据**:D1(SQLite);jobs 表充当任务队列(抓取/全文提取/AI 三类)

## 常用命令

```bash
pnpm install
pnpm dev              # wrangler dev(8787,本地 D1)——注意:dev 下 cron 不触发
pnpm dev:web          # Vite 热更新(5173,/api 代理到 8787)
pnpm build:web        # 构建前端到 frontend/dist(改前端后必须重跑,或用 dev:web)
pnpm typecheck        # Worker + 前端两侧 tsc
pnpm test             # vitest(33 个单测)
pnpm db:migrate:local # 应用本地迁移(改 schema 后先 drizzle-kit generate)
pnpm deploy           # = build:web + wrangler deploy
```

## 架构速记(细节见 ARCHITECTURE.md)

- **jobs 表驱动一切耗时工作**:fetch_feed / extract_article / ai_article 三类任务,由每分钟 cron tick 领取执行(每批 5 个);失败指数退避 5 次后落 error。HTTP 端点只入队,必要时代码里用 `executeJobs(env, N)` 内联消化。
- **fetch_feed 分片**:单次最多处理 5 条(CHUNK),剩余条目序列化进续跑任务 payload;**绝不能靠重新抓源续跑**(源会 304)。
- **手动 AI = SSE 流式直连**(`/api/articles/:id/{summarize,translate}/stream`),自动(按源开关)= 任务队列;两条路径共用提示词/分块,结果都落库(`ai_summary` / `translated_blocks` 与正文块对齐)。
- **搜索** = 标题+正文 LIKE(`%`/`_` 已转义),无 FTS。
- **列表分页** = 页码式(`?page=` + `LIMIT/OFFSET` + `count(*)`),每页 10,越界收敛到末页;`lib/pagination.ts` 的 `pageWindow()` 决定页码序列。
- **AI 提供商 = `ai_providers` 表**,`position` 升序即降级顺序(失败/超时/429/5xx 自动换下一条;流式只在第一个 token 前切换)。`kind=openai` 走 HTTP,`kind=workers-ai` 走 `env.AI` 绑定。设置页原生 HTML5 拖拽排序,不引 dnd 依赖。
- **AI 走 Cloudflare AI Gateway** = `ai_base_url` 指向 `gateway.ai.cloudflare.com/v1/<acct>/<gateway>/openrouter`,请求带 `cf-aig-authorization`(`AI_GATEWAY_TOKEN` secret,仅在网关域名下发)。网关日志能看到上游状态码,排查供应商问题先看它。
- **数学公式** = 入库前 `normalizeMath` 把 MathML/`math/tex` script/公式图片/`\[…\]`/HTML 转义统一成 `$…$`、`$$…$$` 明文;前端 KaTeX 动态 import(无公式不下载 JS/CSS)。
- **鉴权** = Cloudflare Access 边缘拦人 + Worker 内 jose 验签(`src/lib/access.ts`,校验 `Cf-Access-Jwt-Assertion` 的签名/iss/aud/exp);应用内**没有**密码、会话表、登录页。前端 `App.tsx` 只剩路由,顶栏用 `GET /api/me` 显示邮箱,「退出」指向 Access 的 `/cdn-cgi/access/logout`。配置在 `wrangler.toml` 的 `[vars]`(`ACCESS_TEAM_DOMAIN`/`ACCESS_AUD`),本地靠 `.dev.vars` 的 `ACCESS_DEV_BYPASS=1` 放行。
- **静态资源** = Workers Assets 指向 `frontend/dist`,not_found_handling 为 SPA 回退;改前端代码后需重新 build:web(wrangler 不热更 dist)。

## 必须遵守的约定

1. **前端禁止原生 alert/confirm/prompt**:错误/结果用 toast(`ToasterProvider` 的 `useToast`);破坏性操作用 `ConfirmDialog`(Radix Dialog)二次确认。见 ARCHITECTURE.md §5。
2. **所有入库 HTML 必须过 `sanitizeHtml`**(lib/sanitize.ts 白名单),模型输出永不直接拼进页面。正文入库顺序固定为 `sanitizeHtml(normalizeMath(原始 HTML), baseUrl)` —— 先归一化数学公式(保留原始 LaTeX),再消毒(白名单会把 `<math>`/`<script>` 剥掉)。
3. **fetch 外部资源必须走 `fetchLimited`**(15s 超时 + 5MB 上限)。
4. **改 `schema.ts` 后**:`pnpm db:generate` → `pnpm db:migrate:local`,部署前 `pnpm db:migrate:remote`。
5. **时间统一 Unix 秒**(`src/types.ts` 的 `unix()`)。
6. Worker 侧无 DOM:正文处理一律用 linkedom(`lib/ai.ts` 的 `contentBlocks`/`htmlToText` 已封装)。linkedom 的 d.ts 用值而非类型(Element/Document 是 class 声明),需要元素类型时用 `any` 或对 `document` 做参数推导。
7. **数学公式** = 纯文本定界符 `$…$`/`$$…$$`(lib/math.ts 归一化),前端文章页用 KaTeX 按需动态 import 渲染;`code/pre/a` 内不渲染。

## 已知坑(踩过的)

- **wrangler dev 下 cron 不触发**:队列积压时,再点一次"立即刷新/抓取"(端点会内联 executeJobs)即可消化。
- **同账号 workers.dev 域名互访会被 Cloudflare 拦**(1042):自建源请绑自定义域名,或用 Service Binding。
- **`ctx.access` 在本项目不可用**:Worker 带 Static Assets,请求经内部 router Worker,Access 不会把 `ctx.access` 传下来,必须自己验 JWT。
- **`ACCESS_AUD` 未配置 = 直接放行**(本地开发用),生产漏配等于裸奔,部署后务必确认 `/api/me` 会 403 无 token 请求。
- pnpm 11 的构建脚本审批在 `pnpm-workspace.yaml`(`allowBuilds`);沙箱里 `pkill` 不可用,用 `kill -9 <pid>`。

## 当前状态(2026-09)

已完成:多源订阅(分片续跑)、全文提取、SSE 流式 AI 摘要/翻译、AI 连通性测试、搜索、收藏、浏览历史、全部标已读、主题切换(浅/深,首次按系统偏好初始化)、Cloudflare Access 鉴权(无应用内登录)。
未做(演进清单):OPML 导入导出、键盘快捷键、FTS5 搜索、AI 多模型按源指定。
