# WHUT Resource | 武理资源共享平台

> 以一灯传诸灯，终至灯火通明

武汉理工大学非营利性学习资源共享平台，聚合历年考试试卷、课件、笔记等学术资料，为同学们提供便捷的资源浏览、搜索与上传服务。

**在线访问**: [resource.haolishare.com](https://resource.haolishare.com)

---

## 功能概览

### 📂 文件浏览与管理
- 目录树侧边栏导航（懒加载）+ 面包屑路径
- 列表/网格视图切换、多种排序方式
- 文件类型筛选（文件夹 / 链接 / PDF / 文档 / 图片 / 视频）
- 分页浏览（每页 20 条）
- 收藏夹 + 文件夹订阅（更新提醒）

### 🔍 智能搜索
- **全文搜索**：基于 SQLite FTS5，支持中文逐字分词与缩写匹配
- **AI 语义搜索**：向量嵌入 (Qwen3-Embedding) + 重排序 (bge-reranker)，理解自然语言查询意图
- **搜索历史 / 吸顶搜索栏**：本地记录与快速复用，滚动时自动停靠

### 📤 文件上传
- 拖拽上传 / 文件选择器 / 外部链接上传
- 可视化目录路径选择器 + AI 上传路径推荐
- PDF 自动水印注入（pdf-lib）
- 上传结果面板（成功/失败汇总）

### 📥 下载管理与防刷
- 单文件下载（R2 签名 URL，含设备签名校验）
- 批量打包下载（JSZip，单次上限 50 项且校验剩余配额，链接有效期 30 分钟）
- 下载队列 + 进度追踪
- WebSocket 实时下载日志
- **防换号接力保护**：`HttpOnly` 签名设备 Cookie（`whut_did`）+ 同设备多号跨账号软上限（24h 内 ≥2 号且 ≥60 次阻断）+ 无 Cookie 同 IP 跨号兜底（24h ≥2 号且 ≥30 次）+ 950+ 机房/VPS ASN 识别与 PoW 加严（豁免 Office 预览）+ 未核验账号 8 次/日限额（完成校内认证后为 20 次/日）；批量下载独立计次（同目录，⌈n/2⌉ 折算上限 5）

### 💬 留言板 & AI 治理
- 资源求片 & 社区交流
- **AI 自动审核**：自动识别违规内容，建议驳回/隐藏/封禁
- **AI 资源匹配**：理解求片意图，语义检索匹配资源并自动回复
- **TODO 关联**：将求片留言关联为待办任务，跟踪解决进度
- **实时通知**：基于 WebSocket 的实时通知中心，支持留言状态变更、回复提醒及即时界面同步
- 点赞、状态管理（未解决/已解决/已驳回）

### 🔔 站内通知
- 文件夹更新、留言回复、公告统一通知中心
- WebSocket 实时推送 + 未读徽标，支持分页与已读管理

### ⚡ 文件助推与评论
- 文件助推（boost）+ 评论，含 AI 自动审核
- 助推数统计，热门资源聚合

### 👤 用户系统
- 仅限 `@whut.edu.cn` 邮箱注册 + 邮箱验证
- 武汉理工统一认证 (CAS/SSO) 登录
- **Passkey / WebAuthn** 无密码登录
- **个人访问令牌（PAT）与本地 CLI / MCP Server**：仅授予只读检索与单文件下载权限（不继承管理员权限），支持哈希存储、有效期设置与随时吊销；配套零依赖 `cli/` 工具、stdio MCP Server 与 `SKILL.md`
- **统一人机验证网关**：PoW + 触发式原生 SVG 验证码，注册/重置/登录防刷
- 隐私浏览器 / 无 GPU 环境可走“加强人机验证”降级
- JWT 认证 + 角色权限（user / admin / super_admin）

### 🔑 OAuth2 提供方
- 本平台同时作为 **OAuth2 / OIDC 提供方** 对外输出统一认证
- 授权码流程 + PKCE；提供 OIDC Discovery 与 JWKS
- 端点 `/api/oauth/authorize` `/api/oauth/token` `/api/oauth/userinfo`
- 超管可管理第三方客户端（`/api/oauth-admin`）
- 接入教程见 `docs/SSO集成教程.md`

### 🛡️ 管理后台
- 公告管理（Markdown 支持）
- 留言板 AI 辅助审核
- 删除审批流（`admin_requests`，通过后直接入队异步删除 R2 文件）
- 操作审计日志（admin_logs）
- 维护模式开关
- 用户管理（封禁、配额调整、admin-management）
- **风控审计面板**（`admin-risk`：同设备多号、目录跨号互斥接力、跨目录满额扫描，支持 24h/7d 切换、游标翻页与一键批量封禁）
- OAuth 客户端管理
- 向量索引重建（reindex，异步分片）
- 批量删除（异步分片任务）
- R2 全量同步 / 无效记录清理（异步分片）

### 📋 其他
- 知识图谱可视化
- 文件预览（PDF.js / 图片 / 视频 / 文本）
- 外部链接安全检测（Google Safe Browsing）
- 站点统计（在线人数、GitHub 提交记录）
- 捐助弹窗 / 下载后分享引导
- 应用内浏览器检测引导
- 帮助页查看器（下载帮助 / 留言规范 / 上传指南 / 搜索技巧 / 分享规范）
- Shepherd.js 新手引导
- PWA 离线缓存 + 可安装应用
- 10 套主题（含自动昼夜切换）+ 粒子背景

---

## 归属

本站由 **毫厘**、**zygame1314** 及全体管理员、贡献者共同维护。源代码以 AGPL-3.0 开源，站内学习资料按 CC BY-NC-SA 4.0 共享；任何一方均无权以“本站官方”名义收费或招商。

---

## 技术栈

### 前端
| 技术 | 用途 |
|---|---|
| Vanilla JavaScript (ES6+) | 全部前端逻辑，模块化构建打包 |
| 自定义 CSS（13 模块架构） | 主题、动画、响应式 |
| Marked.js + KaTeX + Highlight.js | Markdown 渲染、数学公式、代码高亮 |
| marked-footnote / marked-highlight / marked-katex-extension | Marked 插件（脚注、高亮、公式） |
| DOMPurify | XSS 过滤 |
| JSZip | 客户端 ZIP 打包 |
| pdf-lib | PDF 水印注入 |
| PDF.js | PDF 预览 |
| Shepherd.js | 新手引导 |

### 后端（Cloudflare 全家桶）
| 技术 | 用途 |
|---|---|
| Cloudflare Workers + Static Assets | 静态站点与 Serverless API 统一托管 |
| Cloudflare D1 | SQLite 数据库 |
| Cloudflare R2 | 对象存储 |
| Cloudflare Vectorize | 向量索引（AI 语义搜索） |
| Cloudflare Durable Objects | WebSocket 实时日志 + 在线计数 |
| Cloudflare Email Workers | 邮箱验证码接收/解析 |
| Cloudflare Queues | 异步任务：留言板 AI 审核、文件 R2 搬移/删除、向量索引同步、R2 全量同步/清理、向量重建、批量删除（独立 consumer Worker） |
| Cloudflare Workers AI | 文本向量化、搜索结果重排序、Clef 决策审核与主对话渠道失败回退 |

> AI 能力由 Cloudflare Workers AI（向量嵌入 / 结果重排 / Clef 审核 / 对话回退）与兼容 OpenAI 的推理服务（主对话模型与轻量语义辅助）共同提供。需配置 `AI_API_URL`、`AI_API_KEY`、`JWT_SECRET`、`JWT_PRIVATE_KEY`、`BOT_EMAIL`、`GOOGLE_SAFE_BROWSING_API_KEY`、`POW_GATEWAY_URL`、`POW_GATEWAY_SECRET` 等；队列 consumer（`worker-ai/`）需单独配置 `AI_API_URL` 与 `AI_API_KEY`。

### AI 服务
| 模型 / 服务 | 用途 |
|---|---|
| @cf/qwen/qwen3-embedding-0.6b (Workers AI) | 文本向量化（MRL 256 维） |
| @cf/baai/bge-reranker-base (Workers AI) | 搜索结果重排序 |
| whut-resource（`AI_MODEL` 可配，具体模型由中转后端配置） | 留言板 AI 审核与回复主模型、检索词解析及异常回退审核 |
| @cf/zai-org/glm-4.7-flash (Workers AI) | 主推理渠道失败时自动回退（关闭思考模式） |
| @cf/cloudflare/clef (Workers AI) | 昵称/评论/留言决策审核 |

### 构建工具
| 技术 | 用途 |
|---|---|
| Node.js 自定义构建脚本 | 模块打包、压缩、缓存哈希 |
| Terser | JS 压缩 |
| clean-css | CSS 压缩 |
| html-minifier-terser | HTML 压缩 |
| Wrangler | Cloudflare 部署 |

---

## 项目结构

> 除 `sw.js` 与 `worker.js` 外，根目录下的前端 JS/CSS（如 `script.js`、`auth.js`、`css/style.css` 等）均为**构建产物**，由 `src/` 经 `scripts/dev.js`（开发态，未压缩）或 `build.js`（生产态，压缩+哈希）生成，请勿直接编辑。

```
├── index.html                  # 主页（文件浏览器）
├── upload.html                 # 上传页
├── about.html                  # 关于页
├── authorize.html              # OAuth2 授权确认页
├── download_help.html          # 帮助页：下载与预览
├── guestbook_rules.html        # 帮助页：留言规范
├── how_to_upload.html          # 帮助页：上传指南
├── search_tips.html            # 帮助页：搜索技巧
├── sharing_rules.html          # 帮助页：分享规范
├── privacy.html                # 隐私政策（个人信息保护）
├── terms.html                  # 用户协议（使用条款）
├── worker.js                   # Worker 入口：API 路由、WebSocket、OIDC、代理与静态资源
├── wrangler.jsonc              # 主站 Worker 配置（Assets/D1/R2/Vectorize/Queues/DO/AI）
├── wrangler.toml               # 旧 Pages 配置（兼容保留）
├── _headers                    # 安全响应头与缓存策略
├── sw.js                       # Service Worker 源文件（构建时注入版本）
├── theme-init.js               # 构建产物（源文件 src/js/theme-init.js）
├── manifest.json               # PWA 清单
├── *.js / css/                 # 构建产物（见 src/ 源文件）
├── src/
│   ├── js/
│   │   ├── config.js           # API 端点、全局配置、请求缓存
│   │   ├── core.js             # 文件浏览核心逻辑
│   │   ├── main.js             # 主页初始化、搜索、主题
│   │   ├── actions.js          # 文件操作（下载/删除/移动/分享）
│   │   ├── upload_main.js      # 上传页初始化
│   │   ├── utils.js            # 工具函数
│   │   ├── globals.js          # DOM 引用与全局状态
│   │   ├── theme-init.js       # 主题初始化源文件
│   │   ├── ui/
│   │   │   ├── render.js        # 文件列表渲染、分页
│   │   │   ├── modals.js        # 弹窗组件
│   │   │   └── folder-tree-lazy.js  # 懒加载目录树
│   │   └── modules/
│   │       ├── auth/           # 认证模块（pow/state/utils/ui/api-core/api-admin/init + modals/）
│   │       ├── guestbook/      # 留言板（state/utils/api/render/modals/actions/ai/todos/init）
│   │       ├── upload/         # 上传模块（ui/handlers/path-selector/links）
│   │       ├── oauth.js        # OAuth2 授权页客户端逻辑
│   │       ├── announcements.js
│   │       ├── graph.js        # 知识图谱
│   │       ├── preview.js      # 文件预览
│   │       ├── batch.js        # 批量操作
│   │       ├── download-manager.js / download-manager-ui.js
│   │       ├── download-log.js # WebSocket 下载日志客户端
│   │       ├── tutorial.js     # 新手引导
│   │       ├── search-history.js / search-dock.js  # 搜索历史 / 吸顶搜索栏
│   │       ├── notifications.js # 通知中心
│   │       ├── lazy-loader.js  # 模块懒加载器
│   │       ├── site-stats.js   # 站点统计
│   │       ├── browser-guide.js # 应用内浏览器引导
│   │       ├── page-viewer.js  # 帮助页 AJAX 查看器
│   │       ├── donation-popup.js / share-popup.js # 捐助 / 分享引导
│   │       ├── particles.js    # 主题粒子背景
│   │       ├── popup-queue.js  # 弹窗队列
│   │       └── time.js         # 时间解析与格式化
│   └── css/
│       └── modules/            # 13 模块 CSS（base/animations/layout/components/pages/dynamic/tutorial/graph/authorize/browser-guide/page-viewer/notifications/friend-links）
├── functions/                  # API 模块（由 worker.js 路由）
│   ├── utils.js                # JWT、哈希、CORS、AI、向量搜索、队列任务
│   ├── whut-email.js           # Email Worker（邮件解析）
│   ├── .well-known/            # OIDC Discovery 与 JWKS
│   │   ├── openid-configuration.js
│   │   └── jwks.json.js
│   └── api/
│       ├── _middleware.js      # 维护模式中间件
│       ├── auth.js             # 认证 API
│       ├── files.js            # 文件 CRUD、搜索、收藏、订阅
│       ├── upload.js           # 上传 API
│       ├── preview.js          # 预览签名链接
│       ├── download/[[path]].js # 动态路径下载
│       ├── guestbook.js        # 留言板 API
│       ├── guestbook-ai.js     # AI 审核 API
│       ├── ai-search.js        # AI 语义搜索 API
│       ├── announcements.js    # 公告管理
│       ├── batch-download.js   # 批量打包下载
│       ├── maintenance.js      # 维护模式
│       ├── path-recommend.js   # 上传路径推荐
│       ├── admin-logs.js       # 操作审计日志
│       ├── admin-management.js # 用户/管理员管理与审批工作流
│       ├── admin-risk.js       # 防换号接力风控审计与批量处置
│       ├── datacenter-asns.js  # 数据中心/VPS/代理出口 ASN 列表（950 项）
│       ├── file-boosts.js      # 文件助推/评论 + AI 审核
│       ├── notifications.js    # 站内通知
│       ├── passkey.js          # Passkey/WebAuthn
│       ├── tokens.js           # 个人访问令牌（PAT）管理
│       ├── reindex.js          # 向量索引重建 / 文件任务重试
│       ├── site-stats.js       # 站点统计
│       ├── sso-utils.js        # SSO/CAS 工具（RSA 验签）
│       ├── sync.js             # R2/D1/Vectorize 数据同步
│       ├── todos.js            # TODO 任务管理
│       ├── url-safety.js       # 链接安全检测
│       ├── ws.js               # WebSocket 路由
│       ├── oauth-admin.js      # OAuth 客户端管理
│       └── oauth/
│           ├── authorize.js    # OAuth2 授权端点
│           ├── token.js        # OAuth2 令牌端点
│           └── userinfo.js     # OAuth2 用户信息端点
├── worker/
│   ├── download_logger.js      # DownloadLogger Durable Object（WebSocket 日志 + 在线计数）
│   └── wrangler.toml           # DO Worker 独立部署配置
├── worker-ai/
│   ├── index.js                # 队列 consumer（按 type 分流：AI 审核 / file 文件任务 / maintenance 分片任务）
│   └── wrangler.toml           # consumer Worker 独立部署配置（绑定同一 D1/Vectorize/R2 与密钥，同时作为两个队列的生产者与消费者）
├── scripts/
│   ├── build/                  # 构建脚本（config.js / tasks.js / utils.js）
│   ├── dev.js                  # 开发热更新
│   ├── clean.js                # 清理构建产物
│   ├── sync-deps.js            # postinstall：同步第三方库到 lib/
│   ├── export-context.mjs      # 生成 AI 分析上下文包
│   └── search-smoke.mjs        # 检索链路冒烟测试
├── lib/                        # 第三方库（由 sync-deps.js 同步，pdfjs 手动维护）
├── docs/
│   └── SSO集成教程.md           # OAuth2/OIDC 接入文档
├── cli/                        # 本地 CLI、stdio MCP Server 与 SKILL.md（零第三方依赖）
│   ├── bin/whut-resource.mjs   # CLI 入口
│   ├── src/                    # config / client / mcp
│   ├── SKILL.md                # AI Agent 技能说明
│   └── README.md               # CLI 与 MCP 接入指南
├── dist/                       # 生产构建产物（npm run build 输出）
├── schema.sql                  # D1 数据库 Schema（31 张表 + files_fts 虚拟表）
└── build.js                    # 构建入口
```

### 数据库表（schema.sql）

`users` `files` `files_fts`(FTS5 虚拟表) `downloads` `announcements` `guestbook` `guestbook_likes` `file_reactions` `pending_registrations` `pending_resets` `pending_email_changes` `system_stats` `admin_logs` `system_cache` `admin_requests` `login_attempts` `file_boosts` `vector_sync_failures` `file_task_failures` `maintenance_jobs` `user_passkeys` `personal_access_tokens` `oauth_clients` `oauth_authorization_codes` `oauth_access_tokens` `oauth_authorizations` `pow_challenges` `todos` `todo_guestbook` `favorites` `folder_subscriptions` `notifications`

> **时间约定**：D1 中的所有时间统一为 UTC。字符串存在两种来源——SQLite 默认 `CURRENT_TIMESTAMP` 写入 `YYYY-MM-DD HH:MM:SS`（无时区标记），业务代码写入 `toISOString()` 得到 `...T...Z`。
> - 后端统一用 `parseUtcTimestamp`（[functions/utils.js](functions/utils.js)）解析，数据库内比较保持同格式或用 `julianday()`/`datetime()`，不要让两种格式直接比较。
> - 前端统一用 `parseServerTime` / `formatServerDateTime` / `formatServerRelativeTime`（[src/js/modules/time.js](src/js/modules/time.js)）解析与格式化，按用户系统时区展示，不再硬编码 `Asia/Shanghai`。
> - 相对时间（刚刚/N 分钟前）由同一组函数生成，避免各模块各写一套。

---

## 快速开始

### 环境要求

- Node.js >= 18
- Cloudflare 账户（部署时需要）

### 开发

```bash
# 安装依赖（postinstall 会自动同步第三方库到 lib/）
npm install

# 启动开发模式（监听 src/ 变更，自动合并到根目录，不压缩）
npm run dev

# 本地静态服务（另开终端，默认请求线上 API）
npx -y http-server .

# 或本地运行 Worker + 静态资源（API 同源）
npm run build
npx wrangler dev -c wrangler.jsonc --port 8788
```

### 构建

```bash
# 生产构建（输出到 dist/，含压缩 + 缓存哈希）
npm run build

# 预览构建产物
npm run preview

# 清理构建产物
npm run clean
```

### AI 分析上下文

将仓库源码打包成单个 Markdown 文件，便于发给大模型做代码/架构分析（排除 `node_modules`、构建产物、图片/视频与私钥）：

```bash
# 平衡版：后端全文 + 前端核心（默认压缩）
npm run context

# 代码全量 + CSS 摘要
npm run context:code

# 全量零丢失（含全部 CSS）
npm run context:full

# 不压缩，保留原始缩进与空行（token 约多 18%，便于人工阅读）
npm run context:readable
```

输出到仓库根目录 `whut-resource-ai-context*.md`。全文源码会按 `--compress` 级别压缩，**不混淆标识符、不改变语义**：

| 级别 | 做法 | token |
|---|---|---|
| `min`（默认） | terser 去空白/注释压成单行、clean-css level 2、html-minifier 折叠空白 | -18% |
| `flat` | 只去掉行首缩进与多余空行，行号不变 | -9% |
| `none` | 原始源码 | 基准 |

也可直接调用脚本自定义模式、压缩级别、输出路径和预算：

```bash
node scripts/export-context.mjs --mode full --compress flat --out /tmp/context.md --budget 400000
```

> token 数使用 `o200k` 分词器统计；未安装 devDependencies 时会退化为字符估算。

### 部署

```bash
# 构建主站资源
npm run build

# 部署主站 Worker（静态资源 + API）
npx wrangler deploy -c wrangler.jsonc

# 部署辅助 Worker：Durable Object + 队列 consumer
npm run deploy
# 等价于：
# wrangler deploy -c worker-ai/wrangler.toml
# wrangler deploy -c worker/wrangler.toml

# consumer Worker 密钥
wrangler secret put AI_API_URL --config worker-ai/wrangler.toml
wrangler secret put AI_API_KEY --config worker-ai/wrangler.toml
```

> 主站也可通过 Cloudflare Workers Builds 连接仓库自动构建部署（使用 `wrangler.jsonc`）。

> **首次开通队列**：需先创建队列 `npx wrangler queues create whut-resource-ai` 和 `npx wrangler queues create whut-resource-file`。主站 `wrangler.jsonc` 声明 `queues.producers` 绑定，`worker-ai/wrangler.toml` 同时声明 `[[queues.producers]]` 与 `[[queues.consumers]]`（维护任务需自我续跑，consumer 也必须是 producer）。

> **异步文件任务**：文件夹/文件的重命名、移动、删除会先把 D1 变更同步落地，再通过 `FILE_QUEUE` 队列异步执行 R2 物理搬移/删除与向量索引同步，避免大目录操作阻塞请求。重命名/移动/删除的 R2 操作与向量任务会合并进同一条队列消息（携带 `unindexIds`/`indexIds`），减少队列操作计费。

> **分片维护任务**：R2 全量同步、无效记录清理、向量索引重建、批量删除（批量删除上限 2000 项）均通过该队列以分片任务异步执行，进度记录在 `maintenance_jobs` 表，前端提交后轮询 `jobStatus` 查看，可关闭页面后回来查看。R2 同步分片每批 1000 个对象、向量重建按 `id > ?` 游标每批 200 条。管理员审批 `delete_file`/`delete_folder` 通过后，服务端直接创建删除任务并入队，不再依赖提交审批的管理员页面保持在线；仅在未绑定 `FILE_QUEUE` 时回退为前端删除。

> **失败兜底**：队列消费失败会记录到 `file_task_failures` 表（写入时自动清理 7 天前已解决记录），可通过 `/api/reindex` 的 `action=retryFileTasks` 重试、`action=fileTaskFailures` 查询、`action=clearFileTaskFailures` 清理；向量同步失败记录在 `vector_sync_failures`，通过 `action=retryFailed` / `action=clearFailures` 处理。

> **数据库初始化**：调用 `/api/sync`（`action=init`）会执行 `ensureSchema`，自动创建缺失的表（含 `oauth_authorizations`、`personal_access_tokens` 及其索引）并将 `maintenance_jobs` 索引迁移为 `(created_at DESC)`、删除废弃索引 `idx_vector_sync_file_id`。

### 环境变量 / Secret

在主站 Worker（`whut-resource`）的环境变量 / Secret 中配置：
- `AI_API_URL` — 兼容 OpenAI 的 Chat Completions 接口完整地址（建议以 Secret 配置，避免暴露中转地址；`worker-ai/` consumer 也需配置）
- `AI_API_KEY` — 对话/审核与轻量语义辅助模型密钥（`worker-ai/` consumer 也需配置）
- `AI_MODEL` — 可选，对话模型名，默认 `whut-resource`（具体模型由中转后端配置）
- `JWT_SECRET` — JWT 签名密钥（内部 access_token 验证用，HS256）。**必须配置且不能使用 `secret` 等弱默认值**，否则所有 `/api/*` 请求会直接返回 500；建议使用 ≥32 字符的随机值（如 `openssl rand -hex 32`）
- `JWT_PRIVATE_KEY` — OpenID Connect ID Token 签名用 RSA 私钥（PKCS#8 PEM 格式，RS256），JWKS 公钥由其动态推导
- `BOT_EMAIL` — 发件邮箱
- `GOOGLE_SAFE_BROWSING_API_KEY` — 链接安全检测密钥
- `POW_GATEWAY_URL` / `POW_GATEWAY_SECRET` — 统一人机验证网关地址与密钥
- `DATACENTER_ASNS` — 可选，逗号分隔的额外机房/代理 ASN 编号，追加到内置 `DATA_CENTER_ASNS`
- `PROXY_SECRET` — 上游代理密钥，用于校验 `X-Forwarded-Host` 透传并还原真实域名/IP
- `CDN_DOMAIN` — 对外资源域名（`wrangler.jsonc` 默认 `resource.haolishare.com`）

---

## API 端点

所有接口由 `worker.js` 统一路由：API 前缀 `/api/`，OIDC 发现位于 `/.well-known/`。

| 端点 | 方法 | 说明 |
|---|---|---|
| `/.well-known/openid-configuration` | GET | OIDC Discovery |
| `/.well-known/jwks.json` | GET | ID Token 验签公钥 |
| `/api/auth` | POST | 注册/登录/密码重置/SSO/资料修改（人机验证由 PoW 网关完成） |
| `/api/files` | GET/POST/PUT/DELETE | 文件 CRUD、搜索、统计、点赞、收藏、订阅；`POST ?action=batchDelete` 批量删除（异步任务），`GET ?action=jobStatus&jobId=` 查询任务进度 |
| `/api/upload` | POST | 文件/链接上传至 R2 + D1 |
| `/api/preview` | GET | 生成预览签名链接 |
| `/api/download/*` | GET | 动态路径下载 |
| `/api/guestbook` | GET/POST/PUT/DELETE | 留言板 CRUD、点赞、管理 |
| `/api/guestbook-ai` | POST | AI 留言审核与回复 |
| `/api/ai-search` | GET | AI 语义搜索 |
| `/api/announcements` | GET/POST/PUT/DELETE | 公告管理 |
| `/api/batch-download` | POST | 批量打包下载 |
| `/api/maintenance` | GET/POST | 维护模式 |
| `/api/path-recommend` | GET | 上传路径推荐 |
| `/api/admin-logs` | GET | 操作审计日志 |
| `/api/admin-management` | GET/POST/PUT | 用户/管理员管理与审批工作流 |
| `/api/admin-risk` | GET/POST | 风控审计榜单（游标翻页）与批量封禁 |
| `/api/file-boosts` | GET/POST | 文件助推/评论（含 AI 审核） |
| `/api/notifications` | GET/POST/DELETE | 站内通知（列表 / 已读 / 删除） |
| `/api/passkey` | POST/DELETE | Passkey/WebAuthn 凭证 |
| `/api/tokens` | GET/POST/DELETE | 个人访问令牌（PAT，仅网页 JWT 可管理；令牌仅限只读检索与单文件下载） |
| `/api/reindex` | POST | 向量索引重建；`action=reindexAsync` 异步任务、`action=jobStatus` 查询进度、`action=retryFailed`/`clearFailures` 处理向量失败、`action=retryFileTasks`/`fileTaskFailures`/`clearFileTaskFailures` 处理文件任务失败 |
| `/api/site-stats` | GET | 站点统计 |
| `/api/sync` | POST | R2/D1/Vectorize 数据同步；`action=startSync`/`startCleanup` 提交异步分片任务（返回 jobId）、`action=jobStatus` 查询进度、`action=init` 初始化表与索引、`action=repair` 修复目录 |
| `/api/todos` | GET/POST/PUT/DELETE | TODO 任务管理 |
| `/api/url-safety` | POST | 链接安全检测 |
| `/api/oauth-admin` | GET/POST/PUT/DELETE | OAuth 客户端管理 |
| `/api/oauth/authorize` | GET/POST | OAuth2 授权端点 |
| `/api/oauth/token` | POST | OAuth2 令牌端点 |
| `/api/oauth/userinfo` | GET | OAuth2 用户信息端点 |
| `/api/ws` | WebSocket | 实时下载日志 / 通知广播 |

---

## 隐私与数据

线上文档：[`privacy.html`](./privacy.html)（隐私政策）与 [`terms.html`](./terms.html)（用户协议）。隐私政策实现层面的对应关系：

| 数据 | 存放位置 | 保留策略 |
|---|---|---|
| 账号（邮箱前缀/邮箱、昵称、密码哈希、学号、角色、配额） | D1 `users` | 账号存续期间 |
| 待验证注册/重置/改绑记录 | D1 `pending_*` | 30 分钟（`expires_at` 过期清理） |
| 登录失败计数 | D1 `login_attempts` | 15 分钟窗口 |
| 下载/预览记录（账号、文件、目录、IP、匿名 `device_id`、大小、时间） | D1 `downloads` | 30 天 |
| 管理员操作日志 | D1 `admin_logs` | 3 天 |
| OAuth 授权流水（含 IP、User-Agent） | D1 `oauth_authorizations` | 90 天 |
| 站内通知 | D1 `notifications` | 60 天 |
| 收藏与文件夹订阅 | D1 `favorites` / `folder_subscriptions` | 账号存续期间 |
| 个人访问令牌（仅存 SHA-256 哈希、前缀、权限与到期时间） | D1 `personal_access_tokens` | 1~365 天或永久，直至过期或用户吊销 |
| 上传文件 | R2 `resource` 桶 | 直至删除 |
| 匿名设备标识（`whut_did`） | 浏览器 `HttpOnly` Cookie（HMAC 签名） | 180 天 |
| 登录令牌与偏好 | 浏览器 localStorage | 令牌 7 天，其余手动清除 |

第三方处理者：Cloudflare（托管/存储/队列/向量/Workers AI）、兼容 OpenAI 的推理服务（AI 审核、回复与轻量语义解析）、pow-gateway（人机验证）、Google Safe Browsing（外链检测）、学校统一身份认证（SSO）。页面文案与保留期变更时，请同步更新 `privacy.html` 与本节。

---

## 致谢

- 参与站点运营、内容审核与社区维护的全体管理员
- 参与代码、文档、测试与反馈的各位贡献者
- 所有上传和分享资源的同学们
- [Cloudflare](https://www.cloudflare.com/) 提供的 Serverless 基础设施

---

## 📜 许可证声明 (License)

**平台源代码（Source Code）**：采用 [AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html) 开源协议，著作权归开发者 **zygame1314** 所有。任何基于本项目的修改、部署及网络服务均须开放完整源代码，严禁闭源商用。

**站内学习资料与图文内容（Content & Assets）**：采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 许可协议，著作权归各上传者或原作者所有。仅限非商业性学习交流，演绎作品须以相同方式免费共享，严禁任何形式的倒卖。

- 源代码协议全文：[LICENSE](./LICENSE)
- 内容许可范围与条款说明：[LICENSE-CONTENT.md](./LICENSE-CONTENT.md)

> 注意区分：`LICENSE` 只覆盖平台源代码，站内资料与图文内容以 `LICENSE-CONTENT.md` 为准；两者均非“可自由商用”。