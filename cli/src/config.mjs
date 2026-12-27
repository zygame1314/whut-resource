import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_BASE_URL = 'https://resource.haolishare.com';
export const CLI_VERSION = '0.1.0';
export const USER_AGENT = `whut-resource-cli/${CLI_VERSION} (+https://github.com/zygame1314/whut-resource)`;

export function getConfigDir() {
  if (process.env.WHUT_RESOURCE_CONFIG_DIR) {
    return path.resolve(process.env.WHUT_RESOURCE_CONFIG_DIR);
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'whut-resource');
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'whut-resource');
}

export function getConfigPath() {
  return path.join(getConfigDir(), 'config.json');
}

export function loadConfig() {
  const filePath = getConfigPath();
  let parsed = {};
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const data = JSON.parse(raw);
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        parsed = data;
      }
    }
  } catch {
    parsed = {};
  }
  return {
    baseUrl: normalizeBaseUrl(process.env.WHUT_RESOURCE_URL || parsed.baseUrl || DEFAULT_BASE_URL),
    token: process.env.WHUT_RESOURCE_TOKEN || (typeof parsed.token === 'string' ? parsed.token : ''),
    deviceCookie: typeof parsed.deviceCookie === 'string' ? parsed.deviceCookie : '',
    lastAiSearchAt: typeof parsed.lastAiSearchAt === 'number' ? parsed.lastAiSearchAt : 0,
    _filePath: filePath,
    _tokenFromEnv: Boolean(process.env.WHUT_RESOURCE_TOKEN)
  };
}

export function saveConfig(partial = {}) {
  const dir = getConfigDir();
  const filePath = getConfigPath();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let existing = {};
  try {
    if (fs.existsSync(filePath)) {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        existing = data;
      }
    }
  } catch {
    existing = {};
  }
  const next = { ...existing, ...partial };
  delete next._filePath;
  delete next._tokenFromEnv;
  if (next.baseUrl) {
    next.baseUrl = normalizeBaseUrl(next.baseUrl);
  }
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    if (process.platform !== 'win32') {
      fs.chmodSync(filePath, 0o600);
    }
  } catch {
    // ignore chmod failures on restricted filesystems
  }
  return next;
}

export function normalizeBaseUrl(raw) {
  const url = new URL(String(raw || DEFAULT_BASE_URL).trim());
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`不支持的协议: ${url.protocol}，仅支持 http/https`);
  }
  return url.origin;
}
