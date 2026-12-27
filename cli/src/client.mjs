import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { loadConfig, saveConfig, getConfigPath, USER_AGENT } from './config.mjs';

const AI_SEARCH_MIN_INTERVAL_MS = 3000;
const REQUEST_TIMEOUT_MS = 30000;
const DOWNLOAD_TIMEOUT_MS = 120000;

export class ApiError extends Error {
  constructor(message, { status = 0, retryAfter = null, body = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.retryAfter = retryAfter;
    this.body = body;
  }
}

function extractWhutDidCookie(response) {
  let setCookies = [];
  if (typeof response.headers.getSetCookie === 'function') {
    setCookies = response.headers.getSetCookie();
  } else {
    const raw = response.headers.get('set-cookie');
    if (raw) setCookies = [raw];
  }
  for (const header of setCookies) {
    const match = String(header).match(/(?:^|,\s*)(whut_did=[a-f0-9]+\.[a-f0-9]+)/i);
    if (match && match[1]) {
      return match[1];
    }
  }
  return '';
}

export function sanitizeFilename(rawName) {
  const base = path.basename(String(rawName || 'download').replace(/\\/g, '/'));
  const cleaned = base
    .replace(/[\x00-\x1f<>:"/\\|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  return cleaned || 'download';
}

export function encodePathSegments(key) {
  return String(key || '')
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map(seg => encodeURIComponent(seg))
    .join('/');
}

export function formatBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = num;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export class WhutResourceClient {
  constructor(overrides = {}) {
    this._overrides = {
      baseUrl: overrides.baseUrl ? overrides.baseUrl.replace(/\/+$/, '') : undefined,
      token: overrides.token !== undefined ? overrides.token : undefined
    };
    this.persistCookies = overrides.persistCookies !== false;
    this._configStamp = null;
    this.baseUrl = '';
    this.token = '';
    this.deviceCookie = '';
    this.lastAiSearchAt = 0;
    this.reloadConfig({ force: true });
  }

  _readConfigStamp() {
    try {
      const stat = fs.statSync(getConfigPath());
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return 'missing';
    }
  }

  reloadConfig({ force = false } = {}) {
    const stamp = this._readConfigStamp();
    if (!force && stamp === this._configStamp) return false;
    const cfg = loadConfig();
    this.baseUrl = this._overrides.baseUrl || cfg.baseUrl;
    this.token = this._overrides.token !== undefined ? this._overrides.token : cfg.token;
    this.deviceCookie = cfg.deviceCookie || '';
    this.lastAiSearchAt = cfg.lastAiSearchAt || 0;
    this._configStamp = stamp;
    return true;
  }

  requireToken() {
    this.reloadConfig();
    if (!this.token) {
      throw new Error('尚未登录。请先在网页「管理 → CLI 令牌」生成令牌，然后运行 `whut-resource login` 或设置环境变量 WHUT_RESOURCE_TOKEN。');
    }
  }

  buildHeaders(extra = {}) {
    const headers = {
      'User-Agent': USER_AGENT,
      'Accept': 'application/json',
      ...extra
    };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }
    if (this.deviceCookie) {
      headers['Cookie'] = this.deviceCookie;
    }
    return headers;
  }

  captureDeviceCookie(response) {
    const did = extractWhutDidCookie(response);
    if (did && did !== this.deviceCookie) {
      this.deviceCookie = did;
      if (this.persistCookies) {
        saveConfig({ deviceCookie: did });
        this._configStamp = this._readConfigStamp();
      }
    }
  }

  async fetchJson(pathname, { method = 'GET', query = null, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
    this.requireToken();
    const url = new URL(pathname, this.baseUrl);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') {
          url.searchParams.set(k, String(v));
        }
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetch(url, {
        method,
        headers: this.buildHeaders(),
        signal: controller.signal
      });
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw new Error(`请求超时（>${Math.round(timeoutMs / 1000)}s）：${url.pathname}`);
      }
      throw new Error(`网络请求失败：${err?.message || err}`);
    } finally {
      clearTimeout(timer);
    }

    this.captureDeviceCookie(response);

    let data = null;
    const text = await response.text();
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      const retryAfter = response.headers.get('Retry-After');
      const serverMsg = data?.error || data?.message || `HTTP ${response.status}`;
      let hint = serverMsg;
      if (response.status === 429 && retryAfter) {
        hint = `${serverMsg}（请等待 ${retryAfter} 秒后再试）`;
      } else if (response.status === 401) {
        hint = `${serverMsg}（令牌可能已过期或被吊销，请重新登录）`;
      } else if (response.status === 503 && data?.maintenance) {
        hint = `系统维护中：${data.message || serverMsg}`;
      }
      throw new ApiError(hint, { status: response.status, retryAfter, body: data });
    }

    if (!data || data.success === false) {
      throw new ApiError(data?.error || data?.message || '服务端返回异常', { status: response.status, body: data });
    }
    return data;
  }

  async getStatus() {
    return await this.fetchJson('/api/auth');
  }

  async listDir(prefix = '', cursor = null) {
    const query = {};
    if (prefix) query.prefix = prefix;
    if (cursor && typeof cursor === 'object') {
      if (cursor.is_dir !== undefined) query.c_is_dir = cursor.is_dir;
      if (cursor.is_link !== undefined) query.c_is_link = cursor.is_link;
      if (cursor.name !== undefined) query.c_name = cursor.name;
      if (cursor.key !== undefined) query.c_key = cursor.key;
    }
    return await this.fetchJson('/api/files', { query });
  }

  async search(keyword) {
    const q = String(keyword || '').trim();
    if (!q) throw new Error('搜索关键词不能为空');
    return await this.fetchJson('/api/files', { query: { search: q } });
  }

  async aiSearch(query, { topK = 15, skipThrottle = false } = {}) {
    const q = String(query || '').trim();
    if (!q) throw new Error('搜索描述不能为空');
    const safeTopK = Math.min(Math.max(parseInt(String(topK), 10) || 15, 1), 50);
    this.reloadConfig();
    if (!skipThrottle) {
      const elapsed = Date.now() - this.lastAiSearchAt;
      if (this.lastAiSearchAt > 0 && elapsed < AI_SEARCH_MIN_INTERVAL_MS) {
        const waitMs = AI_SEARCH_MIN_INTERVAL_MS - elapsed;
        await new Promise(resolve => setTimeout(resolve, waitMs));
      }
    }
    this.lastAiSearchAt = Date.now();
    if (this.persistCookies) {
      saveConfig({ lastAiSearchAt: this.lastAiSearchAt });
      this._configStamp = this._readConfigStamp();
    }
    return await this.fetchJson('/api/ai-search', { query: { query: q, topK: safeTopK } });
  }

  async listFavorites({ limit = 30, cursor = null } = {}) {
    const safeLimit = Math.min(Math.max(parseInt(String(limit), 10) || 30, 1), 100);
    return await this.fetchJson('/api/files', {
      query: { action: 'favorites', limit: safeLimit, cursor: cursor || undefined }
    });
  }

  async listHistory({ limit = 20, cursor = null } = {}) {
    const safeLimit = Math.min(Math.max(parseInt(String(limit), 10) || 20, 1), 50);
    return await this.fetchJson('/api/files', {
      query: { action: 'downloadHistory', limit: safeLimit, cursor: cursor || undefined }
    });
  }

  async listRecentUploads({ limit = 10 } = {}) {
    const safeLimit = Math.min(Math.max(parseInt(String(limit), 10) || 10, 1), 50);
    return await this.fetchJson('/api/files', {
      query: { action: 'recentUploads', limit: safeLimit }
    });
  }

  async downloadFile(key, { outPath = null, allowedBaseDir = null, overwrite = false } = {}) {
    this.requireToken();
    const cleanKey = String(key || '').replace(/^\/+/, '').trim();
    if (!cleanKey || cleanKey.endsWith('/')) {
      throw new Error('请提供具体的文件路径 key（不支持下载文件夹）');
    }
    if (cleanKey.split('/').some(seg => seg === '..')) {
      throw new Error('无效的文件路径');
    }

    const encodedPath = encodePathSegments(cleanKey);
    const url = new URL(`/api/download/${encodedPath}`, this.baseUrl);
    const fallbackName = sanitizeFilename(cleanKey.split('/').pop());

    let targetPath;
    if (outPath) {
      const resolved = path.resolve(outPath);
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
        targetPath = path.join(resolved, fallbackName);
      } else {
        targetPath = resolved;
      }
    } else {
      const base = allowedBaseDir ? path.resolve(allowedBaseDir) : process.cwd();
      targetPath = path.join(base, fallbackName);
    }

    if (allowedBaseDir) {
      const baseResolved = path.resolve(allowedBaseDir);
      const rel = path.relative(baseResolved, targetPath);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error(`目标路径超出允许的下载目录：${baseResolved}`);
      }
    }

    if (fs.existsSync(targetPath) && !overwrite) {
      throw new Error(`文件已存在：${targetPath}（如需覆盖请显式传入 overwrite / --overwrite）`);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
    let response;
    try {
      response = await fetch(url, {
        method: 'GET',
        headers: this.buildHeaders({ 'Accept': '*/*' }),
        signal: controller.signal
      });
    } catch (err) {
      clearTimeout(timer);
      if (err?.name === 'AbortError') {
        throw new Error(`下载超时（>${Math.round(DOWNLOAD_TIMEOUT_MS / 1000)}s）：${cleanKey}`);
      }
      throw new Error(`下载请求失败：${err?.message || err}`);
    }

    try {
      this.captureDeviceCookie(response);
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = null; }
        const retryAfter = response.headers.get('Retry-After');
        const msg = data?.error || data?.message || `HTTP ${response.status}`;
        const hint = response.status === 429 && retryAfter ? `${msg}（请等待 ${retryAfter} 秒后再试）` : msg;
        throw new ApiError(hint, { status: response.status, retryAfter, body: data });
      }

      if (!response.body) {
        throw new Error('服务端未返回文件内容流');
      }

      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      const tmpPath = `${targetPath}.${process.pid}.part`;
      try {
        await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(tmpPath));
        fs.renameSync(tmpPath, targetPath);
      } catch (err) {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch { /* ignore */ }
        throw err;
      }

      const stat = fs.statSync(targetPath);
      return {
        key: cleanKey,
        path: targetPath,
        size: stat.size,
        contentType: response.headers.get('Content-Type') || 'application/octet-stream'
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
