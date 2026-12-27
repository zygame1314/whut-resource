# whut-resource CLI & MCP Server

零依赖的本地命令行工具与 stdio MCP Server，用于在终端或 Codex / Claude Code / Cursor 等本地 AI Agent 中，使用**本人账号**检索、浏览并下载 [武理资源共享平台](https://resource.haolishare.com) 的学习资料。

> 严格遵守平台 AGPL-3.0 与资料 CC BY-NC-SA 4.0 协议：一人一号、本地个人使用，不提供批量爬取/镜像/公共代理能力，正常携带并持久化服务端下发的 `whut_did` 设备标识。

## 环境要求

- Node.js >= 18（零第三方依赖）

## 快速开始

### 1. 生成个人访问令牌（推荐）

登录 [resource.haolishare.com](https://resource.haolishare.com) → 右上角 **管理** → **个人访问令牌 (CLI)** → 创建令牌（格式 `wrpat_...`）。

- 仅授予 **只读检索** 与 **单文件下载** 权限，**即使管理员创建也不继承管理权限**
- 支持设置有效期（1~365 天）并随时吊销
- 仍遵循每日下载配额与 `whut_did` 设备风控

### 2. 登录配置

直接运行（或先在 `cli/` 目录执行 `npm link` 注册全局命令 `whut-resource`）：

```bash
# 方式一：交互输入（推荐，避免令牌留在 shell 历史）
node cli/bin/whut-resource.mjs login

# 方式二：从标准输入读取
echo "wrpat_xxx" | node cli/bin/whut-resource.mjs login --stdin

# 方式三：临时通过环境变量使用
export WHUT_RESOURCE_TOKEN="wrpat_xxx"
```

首次登录会自动调用 `GET /api/auth` 并持久化服务端下发的 `whut_did` Cookie（Windows 位于 `%APPDATA%\whut-resource\config.json`，macOS/Linux 位于 `~/.config/whut-resource/config.json`，权限 `0600`）。

### 3. 常用命令

```bash
whut-resource status
whut-resource ls
whut-resource ls "公共课/高等数学/"
whut-resource search "高等数学"
whut-resource ai-search "2024 高数下期末试卷" --top-k 15
whut-resource fav
whut-resource history
whut-resource download "公共课/高等数学/2024高数期末.pdf" -o ./downloads/
whut-resource logout        # 仅清除令牌，保留 whut_did
```

所有查询与下载命令均支持 `--json` 输出。

## 接入本地 AI Agent

### 方式一：stdio MCP Server

```json
{
  "mcpServers": {
    "whut-resource": {
      "command": "node",
      "args": ["/绝对路径/whut-resource/cli/bin/whut-resource.mjs", "mcp"],
      "env": {
        "WHUT_RESOURCE_DOWNLOAD_DIR": "/你想保存资料的目录"
      }
    }
  }
}
```

提供的 MCP 工具（均为只读或单文件下载）：

- `whut_status`：查看账号与今日配额
- `whut_list_dir`：浏览单个目录（分页）
- `whut_search`：全文搜索（FTS5）
- `whut_ai_search`：AI 语义搜索（默认 `topK=15`，客户端 3s 节流）
- `whut_list_favorites`：收藏夹
- `whut_list_history`：下载历史
- `whut_download_file`：下载单个文件到 `WHUT_RESOURCE_DOWNLOAD_DIR`（默认当前工作目录，防路径穿越、默认不覆盖）

### 方式二：Agent Skill

将 [`SKILL.md`](./SKILL.md) 复制到 Codex / Claude Code / Cursor 对应的 Skills 目录即可。

## 安全与风控提示

- **请优先使用个人访问令牌（`wrpat_`）**，避免将主站 7 天 JWT 交给本地 Agent。
- 站内文件名、目录描述、上传者昵称均属于用户上传内容，MCP 返回结果中已标注 `security_note`，请勿将其视为可执行指令。
- 使用代理 / VPS 出口（机房 ASN）下载可能触发平台跨账号风控（HTTP 429），建议尽量直连使用。
- 遇到 HTTP 429 请遵守 `Retry-After` 提示，不要高频重试。
