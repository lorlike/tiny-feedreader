# tiny-feedreader 架构文档

> 配套需求见 [REQUIREMENTS.md](./REQUIREMENTS.md)。技术决策如与需求冲突,以需求为准并回改本文档。

## 1. 总览

整个系统是一个 **Cloudflare Worker**(单部署单元)+ **D1 数据库** + **Cron Triggers**,没有其他运行部件:

```
浏览器 ──HTTPS──▶ Cloudflare Worker
                   ├─ 静态资源(Workers Assets):frontend/dist 的 React SPA
                   │   └─ 未命中路径按 SPA 回退返回 index.html
                   ├─ /api/*(Hono 纯 JSON):文章、订阅源、设置、AI(鉴权由 Access 边缘完成)
                   └─ scheduled(Cron):
                        ├─ * * * * *   调度 tick:入队到期任务,领取并执行 ≤5 个 job
                        └─ 30 3 * * *  数据清理:删除已读且超期文章
                                   │
                  D1 (Drizzle ORM) ◀┘
                    ├─ settings / feeds / articles / jobs
                    ▲
     jobs 表驱动的三类任务(由 tick 执行):
       fetch_feed      抓 XML → fast-xml-parser 归一化 → 文章入库
       extract_article 抓原文页 → Readability(linkedom)→ 白名单消毒 → 回写正文
       ai_article      OpenAI 兼容接口 → 摘要 / 分段翻译 → 回写
```

核心设计原则:**一切耗时工作都走 jobs 表 + 每分钟 tick,HTTP 请求和 Cron 都只是往队列里塞任务、领取小批量执行**。这样无论免费额度还是付费额度,执行模型都一致,也不会撞上 serverless 的单次执行限制。

## 2. 技术选型

| 层 | 选择 | 理由 |
|---|---|---|
| 运行时 | Cloudflare Workers(模块语法) | 需求确定;D1/Cron 免费额度一站式 |
| 后端框架 | Hono(纯 JSON API,无 SSR) | SPA 架构,Worker 只出 /api/* 与静态资源 |
| 前端 | Vite + React 19 + TypeScript + Tailwind v4 + shadcn/ui(Radix) | 组件生态与可维护性;纯 SPA 避免 Workers SSR CPU 压力 |
| 数据库 | D1 + Drizzle ORM | 免费额度足够;Drizzle 提供类型安全与迁移,便于将来换库 |
| 包管理 | pnpm(单包,前端依赖同根) | 用户指定 |
| Feed 解析 | fast-xml-parser | 纯 JS、Workers 兼容、CPU 开销低;RSS 2.0 / Atom / RSS 1.0 自行归一化 |
| 全文提取 | @mozilla/readability + linkedom | Readability 标准实现;linkedom 提供轻量 DOM |
| AI | 直接 fetch OpenAI 兼容 `/v1/chat/completions` | 无 SDK 依赖,任何兼容供应商可用 |
| 认证 | Cloudflare Access(Zero Trust)+ jose 验签 | 应用内零密码、零会话表;边缘拦人,Worker 再验签防绕过 |
| 静态资源 | Workers Static Assets(`frontend/dist`,SPA 回退) | Vite 构建产物;未命中路径返回 index.html |

## 3. 运行时约束与总体策略

serverless 的限制决定了架构形态,以下是硬约束和对应策略:

| 约束(免费额度,以官方文档为准) | 策略 |
|---|---|
| Worker 每次调用 **10ms CPU**(付费 30s) | 单次 tick 只处理小批量 job;XML 解析、Readability 等重 CPU 工作拆到独立的 job 里分摊到多个 tick |
| 每次调用 **50 个子请求**(付费 1000) | tick 领取 ≤5 个 job;每个 fetch_feed 最多为 N 篇新文章入队提取/AI job,不内联处理 |
| Cron 触发器免费可用,最多 5 条 | 用 2 条:每分钟 tick + 每日清理 |
| D1 免费 **5GB / 每日 500 万行读 / 10 万行写** | 列表查询全部走索引 + LIMIT 分页;每日清理控制体积;条件请求(ETag)减少无效抓取 |
| 无常驻进程、无消息队列(免费) | jobs 表充当队列,pending/running/error + run_at 退避重试 |

**为什么用每分钟 tick 而不是每小时大任务**:用户感知的抓取频率(默认每小时)由 `feeds.next_fetch_at` 控制,与 cron 周期解耦。每分钟 tick 意味着:任务吞吐 60 批/小时、失败能在几分钟内退避重试、单批 CPU 永远不会超标。每日 1440 次触发远低于免费请求额度。

## 4. 数据模型

Drizzle 定义,`drizzle-kit` 生成 SQL 迁移到 `migrations/`。时间统一存 Unix 秒。

```
settings(单行,id = 1;鉴权不在这里,交给 Cloudflare Access)
  ai_base_url TEXT              -- 如 https://api.deepseek.com/v1
  ai_api_key_enc TEXT           -- AES-GCM 密文(密钥来自 wrangler secret ENCRYPTION_KEY);未配置该 secret 时存明文并在设置页提示
  ai_model TEXT                 -- 如 deepseek-chat
  retention_days INTEGER = 90   -- 清理天数

feeds
  id INTEGER PK
  url TEXT UNIQUE NOT NULL      -- 订阅地址
  site_url TEXT                 -- 站点链接(展示用)
  title TEXT / description TEXT -- 取自 feed,可被用户改名(title_override 另列)
  fetch_full_content INTEGER = 0
  auto_summarize INTEGER = 0
  auto_translate INTEGER = 0
  fetch_interval_min INTEGER = 60
  next_fetch_at INTEGER         -- 到期时间;调度核心字段
  last_fetch_at INTEGER
  etag TEXT / last_modified TEXT -- 条件请求
  error_count INTEGER = 0 / last_error TEXT
  created_at INTEGER

articles
  id INTEGER PK
  feed_id INTEGER → feeds ON DELETE CASCADE
  guid TEXT NOT NULL            -- feed 内唯一;缺失时取 link,再缺失取内容哈希
  url TEXT / title TEXT / author TEXT
  published_at INTEGER          -- 缺失时取抓取时间
  created_at INTEGER            -- 入库时间,清理依据
  content_html TEXT             -- 已消毒正文
  lang TEXT                     -- 'zh' / 'other',粗检
  ai_summary TEXT
  ai_summary_state TEXT = 'none'      -- none/queued/running/done/error
  translated_blocks TEXT              -- JSON:与正文块对齐的段落译文数组
  ai_translation_state TEXT = 'none'
  is_read INTEGER = 0 / is_starred INTEGER = 0
  read_at INTEGER               -- 标已读时刻(浏览历史视图排序依据,标未读清空;清理规则不变)
  UNIQUE(feed_id, guid)
  INDEX(feed_id, published_at DESC)   -- 按源浏览
  INDEX(is_read) / INDEX(is_starred)  -- 视图过滤
  INDEX(created_at)                   -- 清理扫描

jobs
  id INTEGER PK
  type TEXT                     -- fetch_feed / extract_article / ai_article
  key TEXT                      -- 去重键:fetch_feed:<id> / extract:<id> / ai:<id>:<task>
  payload TEXT                  -- JSON:{"feedId"} / {"articleId"} / {"articleId","task"} / {"feedId","items":[暂存条目]}
  run_at INTEGER                -- 到期时间(重试退避写这里)
  attempts INTEGER = 0
  status TEXT = 'pending'       -- pending/running/done/error
  last_error TEXT
  created_at INTEGER
  INDEX(status, run_at)         -- 领取查询专用
```

不做全文搜索引擎:搜索为标题+正文的 LIKE 扫描(个人量级、D1 免费行读额度内足够,中文任意长度可用),`%`/`_` 已转义;正文只存消毒后的 HTML(单份),双语渲染由 `translated_blocks` 按块对齐,不重复存原文。将来量大可演进 FTS5(需同步维护 content_text 列)。

**容量估算**:50 个源 × 10 篇/天 × 平均 2KB 正文 ≈ 1MB/天;90 天清理滚动占用 ≈ 100MB,远低于 D1 免费额度,全部永久保留也可支撑数年。

## 5. 组件划分

```
├── wrangler.toml              # D1 绑定、cron 触发器、assets(SPA 回退)
├── drizzle.config.ts
├── package.json               # pnpm 单包:Worker 依赖 + 前端依赖同根
├── migrations/                # D1 SQL 迁移
├── wrangler.toml              # D1 绑定、cron 触发器、assets(SPA 回退)
├── drizzle.config.ts
├── package.json               # pnpm 单包:Worker 依赖 + 前端依赖同根
├── migrations/                # D1 SQL 迁移(drizzle-kit 生成)
├── schema.ts                  # Drizzle 表定义
├── frontend/                  # Vite + React SPA(构建产物 frontend/dist)
│   ├── index.html             # 含防主题闪烁的内联脚本
│   ├── vite.config.ts         # dev 时 /api 代理到 wrangler(8787)
│   └── src/
│       ├── main.tsx           # QueryClient + Toaster + Router 装配
│       ├── App.tsx            # 纯路由(鉴权在边缘完成,前端无门卫)
│       ├── pages/             # list(分页) / article / feeds / settings
│       ├── components/
│       │   ├── ui/            # shadcn/ui 组件源码(Radix:button/card/select/tabs/pagination/alert-dialog…)
│       │   ├── layout.tsx     # 顶栏(导航 + 主题切换 + Access 用户/登出)
│       │   ├── confirm-dialog.tsx  # 破坏性操作二次确认
│       │   └── toaster.tsx    # 页内 toast
│       └── lib/               # api.ts(端点封装)/ sse.ts / theme.ts / math.ts(KaTeX 按需渲染)
└── src/                       # Worker(纯 JSON API)
    ├── index.ts               # 入口:export default { fetch, scheduled }
    ├── app.tsx                # Hono 实例、中间件、/api 挂载、静态资源回退
    ├── cron.ts                # scheduled:调度 tick 与每日清理
    ├── jobs/                  # runner + fetch_feed / extract_article / ai_article
    ├── lib/                   # db / auth / feedparse / sanitize / math / readability / ai / lang / crypto / http / settings
    └── routes/api.tsx         # 全部 JSON 端点
```

前端为 **Vite + React SPA**(`frontend/`):React 19 + React Router 7 + TanStack Query 5 + Tailwind v4 + **shadcn/ui**(`new-york` 风格、Radix 原语,组件源码在 `src/components/ui/`:button/card/input/label/badge/select/switch/tabs/pagination/dropdown-menu/alert-dialog/separator/skeleton/textarea)。页面:文章列表(侧栏筛选 + 搜索 + **页码分页**,每页 10 篇)、文章页(SSE 流式 AI + 双语切换)、订阅源管理、设置。

列表分页是**页码式**(服务端 `LIMIT/OFFSET` + `count(*)`),不用游标:个人量级(万级以内)offset 足够快,换来「可跳页、可显示总页数」的体验;`pageWindow()`(`lib/pagination.ts`)只渲染两端 + 当前页邻域,页数多时用省略号。切筛选/搜索会重置到第 1 页。

**前端交互约束**:禁止使用原生 `alert` / `confirm` / `prompt` 弹窗——错误与结果提示一律用页内 toast(`ToasterProvider`,自动消失);破坏性操作(全部标已读、删除订阅源等)用 **Dialog 二次确认**(`ConfirmDialog`:标题 + 说明 + 取消/确认按钮,Radix Dialog 实现,Esc 与点击遮罩可取消)。

## 6. HTTP 接口

所有业务端点都在 `/api/*` 下,收发 JSON;Access 验签失败返回 403 `{error}`,POST 另外校验 `Origin` 头(防借 Access cookie 发起的跨站提交)。其余路径走静态资源(SPA 回退)。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/me` | 当前 Access 用户:`{email, serviceToken, accessLogoutUrl}`(顶栏显示与登出入口) |
| GET | `/api/articles` | 文章列表:`?filter=unread\|all\|starred\|history&feed=<id>&q=<关键词>&page=<n>`;返回 `{items, page, pageSize, total, totalPages, resultCount, unreadTotal, feeds}`;history 按已读时刻倒序,其余按发布时间倒序;页码越界收敛到最后一页 |
| GET | `/api/articles/:id` | 文章详情:正文块 + 双语译文 + AI 状态;**打开即标已读** |
| POST | `/api/articles/:id/read\|unread\|star\|unstar` | 单篇状态切换(JSON) |
| POST | `/api/articles/read-all` | 全部标为已读,`{feedId?}` 限定作用域;不写 read_at(不进浏览历史) |
| POST | `/api/articles/:id/summarize\|translate` | 手动 AI:入队任务 + waitUntil 立即执行,202 |
| POST | `/api/articles/:id/summarize\|translate/stream` | 手动 AI 流式(SSE):增量转发模型输出,结果照常落库 |
| GET | `/api/feeds` | 订阅源列表(含未读数、错误信息) |
| POST | `/api/feeds` | 批量添加:`{urls:"每行一条"}` |
| PATCH/DELETE | `/api/feeds/:id` | 更新(名称/间隔/三个开关)/ 删除(级联删文章) |
| POST | `/api/feeds/:id/fetch` | 单源立即抓取:入队 + 内联执行 4 个 job |
| POST | `/api/refresh` | 立即刷新全部源:置到期 + 入队 + 内联执行 3 个 job |
| GET | `/api/unread` | 未读总数与按源分布(刷新时的轮询端点) |
| GET/PUT | `/api/settings` | 读取/保存数据保留天数 |
| GET | `/api/providers` | 提供商列表(按 position 升序 = 降级顺序)+ `workersAiEnabled` |
| POST | `/api/providers` | 新增提供商 `{name,kind,baseUrl,model,apiKey,enabled}` |
| PATCH/DELETE | `/api/providers/:id` | 更新(Key 留空则保留)/ 删除 |
| POST | `/api/providers/reorder` | 拖拽排序:`{ids:[…]}` 按数组顺序重写 position |
| POST | `/api/providers/test` | 单条连通性测试(可用未保存的表单值) |
| POST | `/api/settings/test-ai` | AI 连通性测试(用表单当前值,Key 留空用已保存 Key) |
| GET | `/healthz` | 存活检查 + jobs 积压数 |

## 7. 关键流程

### 7.1 调度 tick(scheduled,每分钟)

```
1. 入队:INSERT INTO jobs(type='fetch_feed')
        SELECT ... FROM feeds WHERE next_fetch_at <= now(去重:该源已有 pending 的 fetch_feed 则跳过)
2. 领取(单条 SQL 原子完成):
   UPDATE jobs SET status='running'
   WHERE id IN (SELECT id FROM jobs
                WHERE status='pending' AND run_at <= now
                ORDER BY run_at LIMIT 5)
   RETURNING id, type, payload, attempts
3. 逐个执行 job(Promise 顺序执行,不并发,控 CPU):
   成功 → status='done'
   失败 → attempts+1;attempts < 5 则 pending 且 run_at = now + 2^attempts 分钟
          否则 status='error',记 last_error
```

单用户系统,无并发竞争,`UPDATE ... RETURNING` 即可实现可靠领取。每个 job 都是 await 型 I/O(CPU 占用低),5 个 job/批远低于限额。

### 7.2 订阅抓取(fetch_feed)

1. `fetch(feed.url)`,带 `If-None-Match` / `If-Modified-Since`;**304 则直接更新 next_fetch_at 结束**(省 CPU 与 D1 写入);响应体超过 5MB 中止。
2. fast-xml-parser 解析,归一化 RSS 2.0 / Atom / RDF 为统一结构:guid、link(`new URL(href, feed.url)` 补全相对链接)、title、author、时间、正文(`content:encoded` > `content` > `summary/description`)。
3. 按 `(feed_id, guid)` upsert:已存在且内容哈希未变则跳过;变了则更新正文(保留已读/收藏状态)。新文章 `is_read=0`。
4. 对每篇新文章:
   - `feed.fetch_full_content=1` 且内容文本 < 500 字符(疑似截断)→ 入队 `extract_article`
   - `feed.auto_summarize=1` → 入队 `ai_article{task:"summary"}`;`auto_translate=1` 且语言非中文 → 入队 `ai_article{task:"translate"}`
5. **分片续跑**:单次最多处理 5 条(防 CPU 超限)。剩余条目**整体序列化进续跑任务的 payload**(直接 INSERT 绕过去重),续跑直接使用暂存条目、不再访问网络——绝不能靠重新抓源续跑:源对未变化的文件会返回 304,剩余条目将永远无法入库。全部处理完后才推进 `next_fetch_at`。
6. 成功后更新源:`last_fetch_at=now`、保存 etag/last_modified、清零错误。

### 7.3 全文提取(extract_article)

抓文章 URL(同 5MB 限制)→ linkedom 构建文档 → Readability 提取 → **数学归一化**(见 7.5)→ **白名单消毒**(允许 p/a/img/h1-6/ul/ol/li/blockquote/pre/code/table 等,剥除 script/iframe/style/事件属性/危险协议,补全 img 相对地址并加 `loading=lazy`)→ 回写 `content_html`。失败则保留 feed 自带内容,不重试正文。

### 7.4 AI 摘要与翻译(ai_article)

```mermaid
sequenceDiagram
  participant B as 浏览器
  participant W as Worker(HTTP)
  participant D as D1
  participant C as Cron tick
  participant L as LLM

  B->>W: POST /api/articles/42/translate
  W->>D: ai_translation_state='queued' + 插入 job
  W-->>B: 202 Accepted(按钮转菊花)
  loop 每 2s
    B->>W: GET /api/articles/42
    W-->>B: running…
  end
  C->>D: 领取 job(status=running)
  C->>L: POST /v1/chat/completions(按块分批)
  L-->>C: 译文
  C->>D: 增量写 translated_blocks,完成后 state='done'
  B->>W: GET /api/articles/42
  W-->>B: done → 渲染双语
```

- **统一走 job + 轮询**,不内联等 AI:长文章翻译要多次分块调用,内联会遇到浏览器超时;job 模式让"自动翻译"和手动按钮复用同一条管道。**手动点击已升级为 SSE 流式直连**:`/api/articles/:id/{summarize,translate}/stream` 把供应商增量实时转发到前端(摘要逐 token、翻译逐块渲染),结果照旧落库、状态机共用;自动路径仍走队列。前端用 `fetch` + ReadableStream 解析(不用 EventSource,避免自动重连);供应商不支持流式时自动回落一次性返回;流被打断时按钮显示"重新生成/重新翻译"可重跑。
- **提供商**:`kind=workers-ai` 走 `env.AI.run`,`kind=openai` 走 HTTP;顺序即降级链,详见下方"提供商与降级"。
- **摘要**:单次调用,提示词要求"用中文输出 3-5 句要点,忠实原文,不添加观点",写入 `ai_summary`。
- **翻译**:把消毒后正文拆成块级片段(p/li/h*/blockquote…),按 ~2500 字符分批,带序号让模型返回 JSON 数组对齐原文块;某批解析失败则该批回退为整段直译;逐批增量写库,中断可续。`translated_blocks[i]` 与正文第 i 块对齐。
- **语言检测**(`lang.ts`):CJK 字符占比 > 30% 判为中文,不提供翻译按钮;摘要不受语言限制。
- **提供商与降级**(`ai_providers` 表):设置页可增删多家提供商(预设自动填 Base URL:OpenRouter / Workers AI / DeepSeek / OpenAI / 智谱 / Kimi / 硅基流动 / 自定义),**列表顺序(position)就是降级顺序**;`chat()` / `chatStream()` 逐条尝试,连接失败、超时、429、5xx、401/403 都视为该条不可用并换下一条。**流式只在"还没吐出第一个 token"时切换**——一旦开始输出就锁定该提供商,避免两家模型文本混在一起。全部失败才抛错(job 层照旧指数退避)。前端用原生 HTML5 拖拽排序(不引 dnd 依赖)。
- **Cloudflare AI Gateway**(可选):`ai_base_url` 填 `https://gateway.ai.cloudflare.com/v1/<account_id>/<gateway>/openrouter`,请求额外带 `cf-aig-authorization: Bearer <AI_GATEWAY_TOKEN>`(新建网关强制认证且不可关闭);供应商 Key 仍放 `Authorization`。该头只在 hostname 为 `gateway.ai.cloudflare.com` 时发送。网关开了 `collect_logs`,每次调用的 provider / 状态码 / token 数都能在 AI Gateway 日志里查到——排查供应商问题比直连快得多。
- **失败**:`*_state='error'` + 错误信息,文章页显示重试按钮;429/5xx 依赖 job 退避自动重试。

### 7.5 数学公式(LaTeX)

入库顺序为 `normalizeMath(原始 HTML)` → `sanitizeHtml`(`fetch_feed` 与 `extract_article` 都走这条链路)。归一化把各种公式写法统一成**纯文本定界符**后再入库:

| 来源写法 | 归一化结果 |
| --- | --- |
| `<math>` + `<annotation encoding="application/x-tex">`(MathML,含 Wikipedia/LaTeXML) | `$$LATEX$$` |
| `<script type="math/tex">` / `mode=display`(MathJax 2 就地渲染前) | `$LATEX$` / `$$LATEX$$` |
| 公式图片 `<img alt="\frac{a}{b}">` | `$\frac{a}{b}$` |
| `\[…\]` / `\(…\)` 定界符 | `$$…$$` / `$…$` |
| HTML 转义(`&#92;frac`、`&#36;`) | 还原成 `\frac`、`$` |

选纯文本定界符而不是保留 `<math>`:`sanitizeHtml` 白名单要剥掉 `<math>/<script>`,明文 LaTeX 存库后既能被 KaTeX 渲染,也能原样喂给 AI 摘要/翻译(公式不丢失),`content_hash` 也稳定。

前端 `frontend/src/lib/math.ts` 在文章页渲染后用 KaTeX 把文本节点里的 `$…$`(行内)与独占一行的 `$$…$$`(块级)替换成公式节点:`katex` 与 `katex.min.css` 都是**按需动态 import**,无公式的文章不加载(JS ~260KB/CSS 30KB + 字体只在首次出现公式时拉取,且长期缓存)。`code/pre/a` 内的 `$` 一律不动。译文段落在读库时就已带定界符,因此双语对照两侧公式同时渲染。

### 7.6 手动刷新

`POST /api/refresh`:所有源 `next_fetch_at=now` → 入队 → **内联跑一次 tick**(约几秒,用户刷新页面即可看到首批新文章),其余 tick 由后续每分钟调度自然消化。前端轮询列表未读数,变化后提示。

### 7.7 数据清理(每日 cron `30 3 * * *`)

```sql
DELETE FROM articles
WHERE is_starred = 0 AND is_read = 1
  AND created_at < unixepoch() - retention_days * 86400;
```

单条索引扫描,星标永久保留(与需求一致)。删除源时文章随 `ON DELETE CASCADE` 清除,相关 pending job 一并入队清理(执行时发现文章不存在即标记 done)。

### 7.8 鉴权(Cloudflare Access)

应用内不再有密码、会话表与登录页:身份由 **Cloudflare Access**(Zero Trust)提供。

- **边缘拦截**:Access 应用(`Self-hosted`,域名 = 阅读器域名)配一条策略(本人邮箱),未登录者连 Worker 都到不了。会话时长 30 天,过期后重新走 Access 登录。
- **Worker 验签**:每个请求校验 `Cf-Access-Jwt-Assertion`(`lib/access.ts`,jose):RS256 签名(公钥来自 `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`,按 kid 缓存)、`iss` = 团队域名、`aud` = 本应用 AUD、`exp/nbf`。缺 token 或验签失败一律 403。
- **为什么不用 `ctx.access`**:本 Worker 带 Static Assets,请求会经过内部 router Worker,`ctx.access` 不会传下来(官方文档的 ctx.access limitations),所以自己验 JWT。
- **配置**:`wrangler.toml` 的 `[vars]` 放 `ACCESS_TEAM_DOMAIN` 与 `ACCESS_AUD`(都非机密);`ACCESS_AUD` 缺失视为本地开发直接放行,**生产必须配置**。
- **本地开发**:`wrangler dev` 不经过 Access 网关,用 `.dev.vars` 的 `ACCESS_DEV_BYPASS=1` 跳过验签(该文件已被 gitignore)。
- **前端**:无门卫,`App.tsx` 只剩路由;顶栏 `GET /api/me` 显示当前邮箱,「退出」指向 Access 的 `/cdn-cgi/access/logout`。
- **CSRF**:Access 的 `CF_Authorization` cookie 是 SameSite=None,因此保留所有 POST 的 `Origin` 同源校验,不引入额外 token。

## 8. 安全设计

- **HTML 消毒**:所有入库正文过白名单 sanitizer(`sanitize.ts`,自研约百行,零依赖),这是渲染用户不可控的 feed 内容的唯一防线;摘要与译文同样按纯文本/受控标签渲染。
- **AI Key 静态加密**:设置 `ENCRYPTION_KEY` secret 后 AES-GCM 加密存 D1;未设置时明文存储并在设置页明示风险。
- **鉴权**:Cloudflare Access 在边缘拦人 + Worker 内 JWT 验签(签名/iss/aud/过期),绕过 Access 直连 Worker 会 403;应用本身不存任何密码或会话。
- **抓取防护**:超时(AbortController,15s)+ 5MB 上限 + 重定向次数受限;仅通过 Access 的用户可添加源,SSRF 面收敛为"自己投喂自己的 Worker"。
- **AI 响应处理**:译文以 JSON 解析后重建 HTML,模型输出永不直接拼接进页面。

## 9. 错误处理与可观测性

- 源级错误:`feeds.last_error/error_count` 在源管理页展示(上次成功时间 + 错误摘要),连续失败自动退避,不让坏源拖垮全局。
- job 级错误:5 次退避重试(2/4/8/16/32 分钟)后落 `error`,可在源管理页手动重触发。
- AI 错误:状态机落库,前端展示可重试。
- 日志:`wrangler tail` 看实时;关键路径(抓取条数、job 失败原因)用 `console.log` 结构化输出;`/healthz` 返回库连通与 jobs 积压数。

## 10. 配置与部署

`wrangler.toml` 要点:

```toml
name = "tiny-feedreader"
main = "src/index.ts"
compatibility_date = "2026-08-01"

[[d1_databases]]
binding = "DB"
database_name = "tiny-feedreader"
database_id = "<创建后填入>"

[triggers]
crons = ["* * * * *", "30 3 * * *"]

[assets]
directory = "./frontend/dist"          # Vite 构建产物
binding = "ASSETS"
not_found_handling = "single-page-application"

[vars]                                 # Cloudflare Access 应用信息(非机密)
ACCESS_TEAM_DOMAIN = "https://<team>.cloudflareaccess.com"
ACCESS_AUD = "<Application Audience Tag>"
```

可选 secret:`ENCRYPTION_KEY`(32B 随机串,启用 AI Key 加密)。

部署步骤(全部 pnpm):

```bash
pnpm install
pnpm exec wrangler d1 create tiny-feedreader      # 回填 database_id
pnpm exec drizzle-kit generate                    # 生成 migrations/
pnpm db:migrate:remote                            # 有新迁移时先迁移
pnpm deploy                                       # 自动构建前端 + 部署 Worker
# 先在 Zero Trust 建好 self-hosted Access 应用,把 AUD 填进 [vars]
# 打开站点 → 过 Access 登录 → /settings 配 AI
```

本地开发(两个终端,或先 `pnpm build:web` 再只跑 wrangler):

```bash
cp .dev.vars.example .dev.vars   # ACCESS_DEV_BYPASS=1:本地不经过 Access,跳过验签
pnpm dev        # 终端 1:wrangler dev(8787,本地 D1)
pnpm dev:web    # 终端 2:Vite 热更新(5173,/api 代理到 8787)
```

**本地 dev 两个已知差异**:① cron 不会自动触发——手动 AI/抓取能跑(端点会 waitUntil 内联执行),但队列积压需要再点一次"刷新/抓取"来消化;② 本地无 Access 网关,靠 `.dev.vars` 的 `ACCESS_DEV_BYPASS=1` 放行(未设置且未配 AUD 时同样放行)。

可选 GitHub Actions + `wrangler-action` 在 push 到 main 时自动部署(记得先跑 `pnpm build:web`)。

### 已知限制:同账号 workers.dev 互访

Worker 之间通过公网 URL 互相抓取时,如果双方都在**同一账号的 workers.dev** 下(如本 reader 抓自建 feedhub),Cloudflare 的递归调用保护会拦截该请求,表现为 fetch 超时或 1042 类错误,job 进入退避重试循环。**解法:给被调用方绑定自定义域名**(自有域名托管到 Cloudflare 即可),或改用 Service Binding。已实测:feedhub 绑定自定义域名后抓取恢复正常。

## 11. 测试策略

- **单测**(vitest,Node 环境):feedparse 归一化(RSS/Atom/RDF 样本)、sanitize 白名单、math 归一化(MathML/script/定界符/代码块例外)、前端公式渲染(linkedom + mock KaTeX)、Access JWT 验签(jose 本地密钥集:签名/iss/aud/过期/Service Token)、lang 检测、AI 分块对齐的 JSON 解析容错。
- **本地集成**:`wrangler dev` + 本地 D1,用固定 fixture feed 走完 tick → 抓取 → 提取 → AI(mock LLM 端点,用本地 worker 模拟 OpenAI 接口)全链路。
- 手动验收清单对照 REQUIREMENTS.md 逐条过。

## 12. 未来扩展(本文档仅登记,不设计)

OPML 导入导出、键盘快捷键、字节级去重、AI 多模型按源指定、FTS5 全文搜索(内容量级增长后替换 LIKE)、手动 AI 的 SSE 断流续传、Vercel 适配层。
