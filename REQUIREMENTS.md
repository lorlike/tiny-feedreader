# tiny-feedreader 需求文档

一个类 Miniflux 的极简在线 RSS 阅读器,内置 AI 翻译与摘要,部署在 Cloudflare Workers 上。

## 1. 架构与部署

- **平台**: Cloudflare Workers(单一目标平台,不考虑 Vercel)
- **数据库**: Cloudflare D1(SQLite),通过 Drizzle ORM 访问,便于将来换库
- **定时抓取**: Workers Cron Triggers 后台定时拉取(频率可配,默认每小时),页面另提供"立即刷新"按钮
- **账号**: 仅自己用。鉴权交给 **Cloudflare Access**(Zero Trust),应用内不实现密码/登录页;策略限定本人邮箱,未登录者被边缘拦下
- **界面语言**: 中文(固定,不做 i18n)
- **暗色模式**: 手动切换浅色/深色(不提供"跟随系统"选项;首次访问无记录时按 `prefers-color-scheme` 初始化并记住)

## 2. 核心功能

### 订阅源管理
- 添加 / 编辑 / 删除 RSS 与 Atom 源
- 每个源可单独设置(添加和编辑时指定):
  - **全文提取**: 开 / 关。开启后服务端抓取原文页,用 Readability 提取正文(用于只输出摘要的源)
  - **自动摘要**: 开 / 关。开启后新文章入库时自动生成摘要
  - **自动翻译**: 开 / 关。开启后新文章入库时自动翻译(默认全部关闭 = 纯手动)
- 不做 OPML 导入导出,支持一次粘贴多条订阅地址批量添加

### 阅读体验
- **布局**: 列表 + 文章页(Miniflux 同款):列表点开进全文页,返回回列表;移动端友好
- 未读 / 已读状态;视图:全部文章、未读、收藏、浏览历史、按订阅源浏览
- **全文搜索**:侧栏搜索框,按关键词检索标题与正文(LIKE 实现,支持中文,个人量级足够)
- **收藏/加星**: 收藏文章单独列表,清理旧文章时永久保留
- 文章按时间倒序,支持按源名称分组浏览

### AI 功能(BYOK)
- **模型接入**: OpenAI 兼容接口,设置页配置 Base URL + API Key + 模型名(DeepSeek / OpenAI / Kimi / OpenRouter / 本地 Ollama 等)
- **能力**: 摘要 + 翻译(自动检测源语言,译文为中文)
- **触发**: 由订阅源设置决定自动 / 手动;文章页始终提供"生成摘要""翻译"手动按钮
- **翻译展示**: 双语对照(段落级原文 + 译文交替),阅读时可一键切换为纯译文

## 3. 数据管理

- **自动清理**: Cron 每天顺手删除"已读且超过 N 天"的文章(N 默认 90,设置页可改);星标文章永久保留
- 数据库体积控制在 D1 免费额度内

## 4. 非目标(第一版不做)

- OPML 导入导出
- 键盘快捷键
- 多用户 / 开放注册
- Vercel 或其他平台适配
- Feed 发现、推荐等增值功能
- 全文搜索引擎(FTS5 等);当前 LIKE 检索在个人量级足够,后续可演进

以上均为后续可选迭代项。

## 5. 实现选型

- **包管理器**: pnpm(单包,前端与 Worker 依赖同根)
- **后端**: Hono(Workers 原生,纯 JSON API,无 SSR)
- **前端**: Vite + React 19 + TypeScript + Tailwind v4 + shadcn/ui 风格组件(React Router 7 + TanStack Query 5)
- **RSS 解析**: fast-xml-parser(Workers 兼容)
- **正文提取**: @mozilla/readability + linkedom(Workers 兼容)
- **鉴权**: Cloudflare Access(Zero Trust 自托管应用)+ Worker 内 jose 验签 `Cf-Access-Jwt-Assertion`(RS256 / iss / aud / exp)
- **AI 调用**: 直接 fetch OpenAI 兼容 `/v1/chat/completions`,无 SDK 依赖
