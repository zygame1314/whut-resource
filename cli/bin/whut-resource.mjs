#!/usr/bin/env node
import readline from 'node:readline';
import { WhutResourceClient, formatBytes } from '../src/client.mjs';
import { loadConfig, saveConfig, getConfigPath, DEFAULT_BASE_URL, CLI_VERSION } from '../src/config.mjs';
import { runMcpServer } from '../src/mcp.mjs';

const BOOLEAN_FLAGS = new Set(['json', 'stdin', 'all', 'overwrite', 'help', 'h', 'version', 'v']);

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (!BOOLEAN_FLAGS.has(key) && next !== undefined && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg.startsWith('-') && arg.length === 2) {
      const short = arg[1];
      const next = argv[i + 1];
      if (!BOOLEAN_FLAGS.has(short) && next !== undefined && !next.startsWith('-')) {
        flags[short] = next;
        i++;
      } else {
        flags[short] = true;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function readStdinAll() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => { data += chunk; });
    process.stdin.on('end', () => resolve(data.trim()));
    process.stdin.on('error', reject);
  });
}

function promptLine(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function printHelp() {
  console.log(`whut-resource v${CLI_VERSION} — 武理资源共享平台本地 CLI & MCP Server

用法:
  whut-resource <命令> [参数] [选项]

命令:
  login [--token <t> | --stdin] [--url <u>]   保存个人访问令牌（推荐 wrpat_...）并获取设备标识
  logout [--all]                              退出登录（默认保留 whut_did 设备标识）
  status [--json]                             查看账号状态与当日下载配额
  ls [目录路径] [--cursor <json>] [--json]     浏览单个目录（每页最多 50 项）
  search <关键词> [--json]                     FTS5 全文搜索
  ai-search <描述> [--top-k <n>] [--json]     AI 语义搜索（默认 15 条，自带 3s 节流）
  fav [--limit <n>] [--cursor <c>] [--json]   查看收藏夹
  history [--limit <n>] [--cursor <c>] [--json] 查看下载历史
  recent [--limit <n>] [--json]                查看最近上传
  download <key> [-o <路径>] [--overwrite] [--json] 下载单个文件
  mcp                                         启动本地 stdio MCP Server
  help                                        显示本帮助

环境变量:
  WHUT_RESOURCE_TOKEN        覆盖本地保存的令牌
  WHUT_RESOURCE_URL          覆盖站点地址（默认 ${DEFAULT_BASE_URL}）
  WHUT_RESOURCE_DOWNLOAD_DIR MCP 下载允许的根目录（默认当前工作目录）
  WHUT_RESOURCE_CONFIG_DIR   覆盖配置文件目录

配置文件: ${getConfigPath()}`);
}

function printItems(directories = [], files = []) {
  if (directories.length === 0 && files.length === 0) {
    console.log('（无结果）');
    return;
  }
  for (const d of directories) {
    console.log(`[目录] ${d.key}`);
  }
  for (const f of files) {
    const tag = f.is_link ? '[外链]' : '[文件]';
    const size = f.is_link ? (f.link_url || '') : formatBytes(f.size);
    const meta = [size, `${f.downloads || 0} 次下载`].filter(Boolean).join(' · ');
    console.log(`${tag} ${f.key}  (${meta})`);
  }
}

function formatStatus(data) {
  const u = data.user || {};
  const lines = [
    `账号: ${u.nickname || '-'} (${u.email || '-'})`,
    `角色: ${u.role || 'user'}`,
    `认证方式: ${data.auth_type === 'pat' ? `个人访问令牌 (${data.token_info?.name || '-'} / ${data.token_info?.prefix || '-'})` : '网页 JWT'}`
  ];
  if (data.auth_type === 'pat' && data.token_info) {
    const expiryLabel = data.token_info.is_permanent || !data.token_info.expires_at ? '永不过期' : data.token_info.expires_at;
    lines.push(`令牌权限: ${(data.token_info.scopes || []).join(', ')} · 到期: ${expiryLabel}`);
  }
  if (data.token_info?.unlimited_quota) {
    lines.push('今日配额: 无限（管理员令牌，接口限流仍生效）');
  } else {
    lines.push(`今日配额: 已用 ${u.quota_used ?? 0} / ${u.quota_limit ?? 0}（剩余 ${u.quota_remaining ?? 0}）${u.quota_capped ? ' [新号 48h 限额]' : ''}`);
  }
  if (data.maintenance) {
    lines.push(`维护状态: 维护中 (${data.maintenance_message || ''})`);
  }
  return lines.join('\n');
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0] || 'help';
  const asJson = Boolean(flags.json);

  if (cmd === 'version' || flags.version || flags.v) {
    console.log(CLI_VERSION);
    return;
  }
  if (cmd === 'help' || flags.help || flags.h) {
    printHelp();
    return;
  }

  if (cmd === 'mcp') {
    await runMcpServer();
    return;
  }

  if (cmd === 'login') {
    let token = typeof flags.token === 'string' ? flags.token.trim() : '';
    if (!token && flags.stdin) {
      token = await readStdinAll();
    }
    if (!token) {
      console.error('请在网页「管理 → CLI 令牌」生成一个令牌（推荐）。');
      token = await promptLine('请粘贴令牌: ');
    }
    if (!token) {
      throw new Error('令牌不能为空');
    }
    const baseUrl = typeof flags.url === 'string' ? flags.url : loadConfig().baseUrl;
    const client = new WhutResourceClient({ baseUrl, token, persistCookies: true });
    const data = await client.getStatus();
    if (!token.startsWith('wrpat_')) {
      console.error('提示：你导入的是网页 JWT（7 天过期且权限较大）。建议改用「CLI 令牌」，仅限只读检索与单文件下载且可随时吊销。');
    }
    saveConfig({ baseUrl: client.baseUrl, token, deviceCookie: client.deviceCookie });
    if (asJson) {
      console.log(JSON.stringify(data, null, 2));
    } else {
      console.log(`登录成功！配置已保存到 ${getConfigPath()}\n`);
      console.log(formatStatus(data));
    }
    return;
  }

  if (cmd === 'logout') {
    if (flags.all) {
      saveConfig({ token: '', deviceCookie: '' });
      console.log('已清除本地令牌和设备标识。');
    } else {
      saveConfig({ token: '' });
      console.log('已清除本地令牌（已保留 whut_did 设备标识以配合风控）。');
    }
    return;
  }

  const client = new WhutResourceClient(typeof flags.url === 'string' ? { baseUrl: flags.url } : {});

  if (cmd === 'status') {
    const data = await client.getStatus();
    console.log(asJson ? JSON.stringify(data, null, 2) : formatStatus(data));
    return;
  }

  if (cmd === 'ls') {
    const prefix = positionals[1] || '';
    let cursor = null;
    if (typeof flags.cursor === 'string' && flags.cursor.trim()) {
      cursor = JSON.parse(flags.cursor);
    }
    const data = await client.listDir(prefix, cursor);
    if (asJson) {
      console.log(JSON.stringify(data, null, 2));
    } else {
      printItems(data.directories, data.files);
      if (data.hasMore && data.cursor) {
        console.log(`\n还有更多结果，下一页请加参数: --cursor '${JSON.stringify(data.cursor)}'`);
      }
    }
    return;
  }

  if (cmd === 'search') {
    const query = positionals.slice(1).join(' ').trim();
    if (!query) throw new Error('请提供搜索关键词，例如: whut-resource search 高等数学');
    const data = await client.search(query);
    if (asJson) {
      console.log(JSON.stringify(data, null, 2));
    } else {
      if (data.message) console.log(data.message);
      printItems(data.directories, data.files);
    }
    return;
  }

  if (cmd === 'ai-search') {
    const query = positionals.slice(1).join(' ').trim();
    if (!query) throw new Error('请提供搜索描述，例如: whut-resource ai-search "2024 高数下期末"');
    const topK = flags['top-k'] || flags.topK || 15;
    const data = await client.aiSearch(query, { topK });
    if (asJson) {
      console.log(JSON.stringify(data, null, 2));
    } else {
      if (data.constraintNote) console.log(`说明: ${data.constraintNote}`);
      if (data.message) console.log(data.message);
      printItems(data.directories, data.files);
    }
    return;
  }

  if (cmd === 'fav' || cmd === 'favorites') {
    const data = await client.listFavorites({ limit: flags.limit || 30, cursor: flags.cursor || null });
    if (asJson) {
      console.log(JSON.stringify(data, null, 2));
    } else {
      printItems([], data.files);
      if (data.hasMore && data.nextCursor) {
        console.log(`\n还有更多，下一页请加参数: --cursor "${data.nextCursor}"`);
      }
    }
    return;
  }

  if (cmd === 'history') {
    const data = await client.listHistory({ limit: flags.limit || 20, cursor: flags.cursor || null });
    if (asJson) {
      console.log(JSON.stringify(data, null, 2));
    } else {
      const files = data.files || [];
      if (files.length === 0) {
        console.log('（暂无下载历史）');
      } else {
        for (const f of files) {
          console.log(`${f.downloaded_at || ''}  ${f.key} (${formatBytes(f.size)})`);
        }
      }
      if (data.hasMore && data.nextCursor) {
        console.log(`\n还有更多，下一页请加参数: --cursor "${data.nextCursor}"`);
      }
    }
    return;
  }

  if (cmd === 'recent') {
    const data = await client.listRecentUploads({ limit: flags.limit || 10 });
    if (asJson) {
      console.log(JSON.stringify(data, null, 2));
    } else {
      const files = data.files || [];
      if (files.length === 0) {
        console.log('（暂无最近上传）');
      } else {
        for (const f of files) {
          console.log(`${f.uploaded || ''}  ${f.key} (${formatBytes(f.size)})`);
        }
      }
    }
    return;
  }

  if (cmd === 'download' || cmd === 'dl') {
    const key = positionals[1];
    if (!key) throw new Error('请提供文件 key，例如: whut-resource download "公共课/高数/笔记.pdf"');
    const outPath = flags.o || flags.out || null;
    const overwrite = Boolean(flags.overwrite);
    const result = await client.downloadFile(key, { outPath, overwrite });
    if (asJson) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`下载完成: ${result.path} (${formatBytes(result.size)})`);
    }
    return;
  }

  throw new Error(`未知命令: ${cmd}（运行 whut-resource help 查看帮助）`);
}

main().catch((err) => {
  console.error(`错误: ${err?.message || err}`);
  process.exit(1);
});
