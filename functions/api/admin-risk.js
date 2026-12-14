import { getUserFromRequest, addCorsHeaders, isAdmin, isSuperAdmin, logAdminAction, OFFICE_PREVIEW_DEVICE_ID } from '../utils.js';

const VALID_TABS = new Set(['devices', 'relays', 'scanners']);

function isMissingRiskColumnError(err) {
  const msg = String(err?.message || err || '');
  return /no such column:\s*(device_id|parent_path)/i.test(msg);
}

function parseWindowParam(raw) {
  if (raw === '7d') return { key: '7d', modifier: '-7 days', label: '近 7 天' };
  return { key: '24h', modifier: '-24 hours', label: '近 24 小时' };
}

function parseTabParam(raw) {
  return VALID_TABS.has(raw) ? raw : 'devices';
}

function parseLimitParam(raw, defaultLimit, maxLimit) {
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return defaultLimit;
  return Math.min(n, maxLimit);
}

function parseTwoPartCursor(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const sep = raw.indexOf('|');
  if (sep <= 0) return null;
  const num = parseInt(raw.slice(0, sep), 10);
  const key = raw.slice(sep + 1);
  if (!Number.isFinite(num) || !key) return null;
  return { num, key };
}

function parseThreePartCursor(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const parts = raw.split('|');
  if (parts.length !== 3) return null;
  const a = parseInt(parts[0], 10);
  const b = parseInt(parts[1], 10);
  const c = parseInt(parts[2], 10);
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) return null;
  return { a, b, c };
}

async function queryMultiAccountDevices(DB, modifier, { limit = 10, cursor = null } = {}) {
  const cur = parseTwoPartCursor(cursor);
  const havingParts = ['COUNT(DISTINCT d.user_id) >= 2', 'COUNT(*) >= 20'];
  const binds = [modifier, OFFICE_PREVIEW_DEVICE_ID];
  if (cur) {
    havingParts.push('(COUNT(*) < ? OR (COUNT(*) = ? AND d.device_id > ?))');
    binds.push(cur.num, cur.num, cur.key);
  }
  binds.push(limit + 1);

  const { results: rawRows } = await DB.prepare(
    `SELECT
        d.device_id,
        COUNT(DISTINCT d.user_id) AS account_count,
        COUNT(*) AS download_count,
        COUNT(DISTINCT d.file_key) AS unique_files,
        COUNT(DISTINCT CASE WHEN d.parent_path IS NOT NULL AND d.parent_path != '' THEN d.parent_path END) AS unique_dirs,
        COUNT(DISTINCT d.ip_address) AS ip_count,
        MIN(d.downloaded_at) AS first_at,
        MAX(d.downloaded_at) AS last_at
     FROM downloads d
     CROSS JOIN users u ON u.id = d.user_id
     WHERE d.downloaded_at >= datetime('now', ?)
       AND +d.device_id IS NOT NULL
       AND +d.device_id != ''
       AND +d.device_id != 'no_cookie'
       AND +d.device_id != ?
       AND u.role = 'user'
     GROUP BY +d.device_id
     HAVING ${havingParts.join(' AND ')}
     ORDER BY download_count DESC, d.device_id ASC
     LIMIT ?`
  ).bind(...binds).all();

  const rows = rawRows || [];
  const hasMore = rows.length > limit;
  const devices = hasMore ? rows.slice(0, limit) : rows;
  if (devices.length === 0) {
    return { items: [], hasMore: false, nextCursor: null };
  }

  const deviceIds = devices.map(d => d.device_id);
  const ph = deviceIds.map(() => '?').join(',');
  const { results: memberRows } = await DB.prepare(
    `SELECT
        d.device_id,
        u.id AS user_id,
        u.email,
        u.nickname,
        u.school_id,
        u.is_banned,
        u.created_at,
        COUNT(*) AS download_count,
        COUNT(DISTINCT d.file_key) AS unique_files,
        COUNT(DISTINCT CASE WHEN d.parent_path IS NOT NULL AND d.parent_path != '' THEN d.parent_path END) AS unique_dirs,
        GROUP_CONCAT(DISTINCT d.ip_address) AS ips,
        MAX(d.downloaded_at) AS last_at
     FROM downloads d
     JOIN users u ON u.id = d.user_id
     WHERE d.downloaded_at >= datetime('now', ?)
       AND d.device_id IN (${ph})
       AND u.role = 'user'
     GROUP BY d.device_id, u.id
     ORDER BY download_count DESC, u.id ASC`
  ).bind(modifier, ...deviceIds).all();

  const membersByDevice = new Map();
  for (const m of (memberRows || [])) {
    if (!membersByDevice.has(m.device_id)) membersByDevice.set(m.device_id, []);
    membersByDevice.get(m.device_id).push({
      id: m.user_id,
      email: m.email,
      nickname: m.nickname,
      school_id: m.school_id,
      is_banned: !!m.is_banned,
      created_at: m.created_at,
      download_count: Number(m.download_count || 0),
      unique_files: Number(m.unique_files || 0),
      unique_dirs: Number(m.unique_dirs || 0),
      ips: m.ips ? String(m.ips).split(',').filter(Boolean).slice(0, 5) : [],
      last_at: m.last_at
    });
  }

  const items = devices.map(d => ({
    device_id: d.device_id,
    account_count: Number(d.account_count || 0),
    download_count: Number(d.download_count || 0),
    unique_files: Number(d.unique_files || 0),
    unique_dirs: Number(d.unique_dirs || 0),
    ip_count: Number(d.ip_count || 0),
    first_at: d.first_at,
    last_at: d.last_at,
    users: membersByDevice.get(d.device_id) || []
  }));
  const last = items[items.length - 1];
  return {
    items,
    hasMore,
    nextCursor: hasMore && last ? `${last.download_count}|${last.device_id}` : null
  };
}

async function queryDirectoryRelays(DB, modifier, { limit = 10, cursor = null } = {}) {
  const cur = parseTwoPartCursor(cursor);
  const havingParts = [
    'COUNT(DISTINCT d.user_id) >= 2',
    'COUNT(DISTINCT d.file_key) >= 40',
    '(CAST(COUNT(DISTINCT d.file_key) AS REAL) / COUNT(*)) >= 0.85'
  ];
  const binds = [modifier, OFFICE_PREVIEW_DEVICE_ID, modifier, OFFICE_PREVIEW_DEVICE_ID];
  if (cur) {
    havingParts.push('(COUNT(DISTINCT d.file_key) < ? OR (COUNT(DISTINCT d.file_key) = ? AND d.parent_path > ?))');
    binds.push(cur.num, cur.num, cur.key);
  }
  binds.push(limit + 1);

  const { results: rawRows } = await DB.prepare(
    `WITH high_users AS (
        SELECT d.user_id
        FROM downloads d
        CROSS JOIN users u ON u.id = d.user_id
        WHERE d.downloaded_at >= datetime('now', ?)
          AND (d.device_id IS NULL OR d.device_id != ?)
          AND u.role = 'user'
        GROUP BY +d.user_id
        HAVING COUNT(*) >= 30
     )
     SELECT
        d.parent_path,
        COUNT(DISTINCT d.user_id) AS account_count,
        COUNT(*) AS download_count,
        COUNT(DISTINCT d.file_key) AS unique_files,
        ROUND(CAST(COUNT(DISTINCT d.file_key) AS REAL) / COUNT(*), 3) AS uniqueness_ratio,
        MIN(d.downloaded_at) AS first_at,
        MAX(d.downloaded_at) AS last_at
     FROM high_users h
     CROSS JOIN downloads d ON d.user_id = h.user_id
     WHERE d.downloaded_at >= datetime('now', ?)
       AND (d.device_id IS NULL OR d.device_id != ?)
       AND d.parent_path IS NOT NULL
       AND d.parent_path != ''
     GROUP BY d.parent_path
     HAVING ${havingParts.join(' AND ')}
     ORDER BY unique_files DESC, d.parent_path ASC
     LIMIT ?`
  ).bind(...binds).all();

  const rows = rawRows || [];
  const hasMore = rows.length > limit;
  const dirs = hasMore ? rows.slice(0, limit) : rows;
  if (dirs.length === 0) {
    return { items: [], hasMore: false, nextCursor: null };
  }

  const paths = dirs.map(d => d.parent_path);
  const ph = paths.map(() => '?').join(',');
  const { results: memberRows } = await DB.prepare(
    `WITH high_users AS (
        SELECT d.user_id
        FROM downloads d
        CROSS JOIN users u ON u.id = d.user_id
        WHERE d.downloaded_at >= datetime('now', ?)
          AND (d.device_id IS NULL OR d.device_id != ?)
          AND u.role = 'user'
        GROUP BY +d.user_id
        HAVING COUNT(*) >= 30
     )
     SELECT
        d.parent_path,
        u.id AS user_id,
        u.email,
        u.nickname,
        u.school_id,
        u.is_banned,
        COUNT(*) AS download_count,
        COUNT(DISTINCT d.file_key) AS unique_files,
        GROUP_CONCAT(DISTINCT d.ip_address) AS ips,
        MIN(d.downloaded_at) AS first_at,
        MAX(d.downloaded_at) AS last_at
     FROM high_users h
     CROSS JOIN downloads d ON d.user_id = h.user_id
     JOIN users u ON u.id = d.user_id
     WHERE d.downloaded_at >= datetime('now', ?)
       AND (d.device_id IS NULL OR d.device_id != ?)
       AND d.parent_path IN (${ph})
     GROUP BY d.parent_path, u.id
     ORDER BY first_at ASC, u.id ASC`
  ).bind(modifier, OFFICE_PREVIEW_DEVICE_ID, modifier, OFFICE_PREVIEW_DEVICE_ID, ...paths).all();

  const usersByPath = new Map();
  for (const m of (memberRows || [])) {
    if (!usersByPath.has(m.parent_path)) usersByPath.set(m.parent_path, []);
    usersByPath.get(m.parent_path).push({
      id: m.user_id,
      email: m.email,
      nickname: m.nickname,
      school_id: m.school_id,
      is_banned: !!m.is_banned,
      download_count: Number(m.download_count || 0),
      unique_files: Number(m.unique_files || 0),
      ips: m.ips ? String(m.ips).split(',').filter(Boolean).slice(0, 3) : [],
      first_at: m.first_at,
      last_at: m.last_at
    });
  }

  const items = dirs.map(d => ({
    parent_path: d.parent_path,
    account_count: Number(d.account_count || 0),
    download_count: Number(d.download_count || 0),
    unique_files: Number(d.unique_files || 0),
    uniqueness_ratio: Number(d.uniqueness_ratio || 0),
    first_at: d.first_at,
    last_at: d.last_at,
    users: usersByPath.get(d.parent_path) || []
  }));
  const last = items[items.length - 1];
  return {
    items,
    hasMore,
    nextCursor: hasMore && last ? `${last.unique_files}|${last.parent_path}` : null
  };
}

async function queryHeavyScanners(DB, modifier, { limit = 15, cursor = null } = {}) {
  const cur = parseThreePartCursor(cursor);
  const havingParts = ['COUNT(*) >= 40', 'unique_dirs >= 5'];
  const binds = [modifier, OFFICE_PREVIEW_DEVICE_ID];
  if (cur) {
    havingParts.push('(unique_dirs < ? OR (unique_dirs = ? AND COUNT(*) < ?) OR (unique_dirs = ? AND COUNT(*) = ? AND u.id > ?))');
    binds.push(cur.a, cur.a, cur.b, cur.a, cur.b, cur.c);
  }
  binds.push(limit + 1);

  const { results: rawRows } = await DB.prepare(
    `SELECT
        u.id AS user_id,
        u.email,
        u.nickname,
        u.school_id,
        u.is_banned,
        u.created_at,
        COUNT(*) AS download_count,
        COUNT(DISTINCT d.file_key) AS unique_files,
        COUNT(DISTINCT CASE WHEN d.parent_path IS NOT NULL AND d.parent_path != '' THEN d.parent_path END) AS unique_dirs,
        COUNT(DISTINCT d.ip_address) AS ip_count,
        COUNT(DISTINCT CASE WHEN d.device_id IS NOT NULL AND d.device_id != '' AND d.device_id != 'no_cookie' THEN d.device_id END) AS device_count,
        SUM(CASE WHEN d.device_id IS NULL OR d.device_id = '' OR d.device_id = 'no_cookie' THEN 1 ELSE 0 END) AS no_cookie_count,
        GROUP_CONCAT(DISTINCT d.ip_address) AS ips,
        MAX(d.downloaded_at) AS last_at
     FROM downloads d
     CROSS JOIN users u ON u.id = d.user_id
     WHERE d.downloaded_at >= datetime('now', ?)
       AND (d.device_id IS NULL OR d.device_id != ?)
       AND u.role = 'user'
     GROUP BY +u.id
     HAVING ${havingParts.join(' AND ')}
     ORDER BY unique_dirs DESC, download_count DESC, u.id ASC
     LIMIT ?`
  ).bind(...binds).all();

  const rows = rawRows || [];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const items = page.map(r => ({
    id: r.user_id,
    email: r.email,
    nickname: r.nickname,
    school_id: r.school_id,
    is_banned: !!r.is_banned,
    created_at: r.created_at,
    download_count: Number(r.download_count || 0),
    unique_files: Number(r.unique_files || 0),
    unique_dirs: Number(r.unique_dirs || 0),
    ip_count: Number(r.ip_count || 0),
    device_count: Number(r.device_count || 0),
    no_cookie_count: Number(r.no_cookie_count || 0),
    ips: r.ips ? String(r.ips).split(',').filter(Boolean).slice(0, 5) : [],
    last_at: r.last_at
  }));
  const last = items[items.length - 1];
  return {
    items,
    hasMore,
    nextCursor: hasMore && last ? `${last.unique_dirs}|${last.download_count}|${last.id}` : null
  };
}

async function queryFallbackHeavyUsers(DB, modifier, { limit = 15, cursor = null } = {}) {
  const cur = parseTwoPartCursor(cursor);
  const havingParts = ['COUNT(*) >= 40'];
  const binds = [modifier];
  if (cur) {
    const curId = parseInt(cur.key, 10);
    if (Number.isFinite(curId)) {
      havingParts.push('(COUNT(*) < ? OR (COUNT(*) = ? AND u.id > ?))');
      binds.push(cur.num, cur.num, curId);
    }
  }
  binds.push(limit + 1);

  const { results: rawRows } = await DB.prepare(
    `SELECT
        u.id AS user_id,
        u.email,
        u.nickname,
        u.school_id,
        u.is_banned,
        u.created_at,
        COUNT(*) AS download_count,
        COUNT(DISTINCT d.file_key) AS unique_files,
        COUNT(DISTINCT d.ip_address) AS ip_count,
        GROUP_CONCAT(DISTINCT d.ip_address) AS ips,
        MAX(d.downloaded_at) AS last_at
     FROM downloads d
     CROSS JOIN users u ON u.id = d.user_id
     WHERE d.downloaded_at >= datetime('now', ?)
       AND u.role = 'user'
     GROUP BY +u.id
     HAVING ${havingParts.join(' AND ')}
     ORDER BY download_count DESC, u.id ASC
     LIMIT ?`
  ).bind(...binds).all();

  const rows = rawRows || [];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const items = page.map(r => ({
    id: r.user_id,
    email: r.email,
    nickname: r.nickname,
    school_id: r.school_id,
    is_banned: !!r.is_banned,
    created_at: r.created_at,
    download_count: Number(r.download_count || 0),
    unique_files: Number(r.unique_files || 0),
    unique_dirs: 0,
    ip_count: Number(r.ip_count || 0),
    device_count: 0,
    no_cookie_count: 0,
    ips: r.ips ? String(r.ips).split(',').filter(Boolean).slice(0, 5) : [],
    last_at: r.last_at
  }));
  const last = items[items.length - 1];
  return {
    items,
    hasMore,
    nextCursor: hasMore && last ? `${last.download_count}|${last.id}` : null
  };
}

async function queryNoCookieCount(DB, modifier) {
  const row = await DB.prepare(
    `SELECT COUNT(*) AS cnt
     FROM downloads
     WHERE downloaded_at >= datetime('now', ?)
       AND (device_id IS NULL OR device_id = '' OR device_id = 'no_cookie')`
  ).bind(modifier).first();
  return Number(row?.cnt || 0);
}

async function handleGet(request, env, user) {
  const url = new URL(request.url);
  const win = parseWindowParam(url.searchParams.get('window'));
  const rawTab = url.searchParams.get('tab');
  const cursor = url.searchParams.get('cursor') || null;
  const DB = env.DB;

  // Single-tab cursor pagination mode
  if (rawTab && rawTab !== 'all') {
    const tab = parseTabParam(rawTab);
    const defaultLimit = tab === 'scanners' ? 15 : 10;
    const maxLimit = tab === 'scanners' ? 50 : 30;
    const limit = parseLimitParam(url.searchParams.get('limit'), defaultLimit, maxLimit);

    try {
      const pageResult = tab === 'relays'
        ? await queryDirectoryRelays(DB, win.modifier, { limit, cursor })
        : tab === 'scanners'
          ? await queryHeavyScanners(DB, win.modifier, { limit, cursor })
          : await queryMultiAccountDevices(DB, win.modifier, { limit, cursor });

      return new Response(JSON.stringify({
        success: true,
        window: win.key,
        windowLabel: win.label,
        tab,
        canBan: isSuperAdmin(user),
        migrationRequired: false,
        items: pageResult.items,
        hasMore: pageResult.hasMore,
        nextCursor: pageResult.nextCursor
      }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    } catch (e) {
      if (isMissingRiskColumnError(e)) {
        const pageResult = tab === 'scanners'
          ? await queryFallbackHeavyUsers(DB, win.modifier, { limit, cursor })
          : { items: [], hasMore: false, nextCursor: null };
        return new Response(JSON.stringify({
          success: true,
          window: win.key,
          windowLabel: win.label,
          tab,
          canBan: isSuperAdmin(user),
          migrationRequired: true,
          migrationHint: 'downloads 表尚未添加 device_id / parent_path 字段，请先执行 scripts/migrations/2026-anti-relay.sql。',
          items: pageResult.items,
          hasMore: pageResult.hasMore,
          nextCursor: pageResult.nextCursor
        }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
      }
      throw e;
    }
  }

  // Initial / refresh mode: load page 1 of all 3 tabs + noCookie count in parallel
  const devicesLimit = parseLimitParam(url.searchParams.get('devicesLimit'), 10, 30);
  const relaysLimit = parseLimitParam(url.searchParams.get('relaysLimit'), 10, 30);
  const scannersLimit = parseLimitParam(url.searchParams.get('scannersLimit'), 15, 50);

  try {
    const [devicesPage, relaysPage, scannersPage, noCookieDownloads] = await Promise.all([
      queryMultiAccountDevices(DB, win.modifier, { limit: devicesLimit }),
      queryDirectoryRelays(DB, win.modifier, { limit: relaysLimit }),
      queryHeavyScanners(DB, win.modifier, { limit: scannersLimit }),
      queryNoCookieCount(DB, win.modifier)
    ]);

    return new Response(JSON.stringify({
      success: true,
      window: win.key,
      windowLabel: win.label,
      canBan: isSuperAdmin(user),
      migrationRequired: false,
      noCookieDownloads,
      tabs: {
        devices: devicesPage,
        relays: relaysPage,
        scanners: scannersPage
      }
    }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
  } catch (e) {
    if (isMissingRiskColumnError(e)) {
      const scannersPage = await queryFallbackHeavyUsers(DB, win.modifier, { limit: scannersLimit });
      return new Response(JSON.stringify({
        success: true,
        window: win.key,
        windowLabel: win.label,
        canBan: isSuperAdmin(user),
        migrationRequired: true,
        migrationHint: 'downloads 表尚未添加 device_id / parent_path 字段，请先执行 scripts/migrations/2026-anti-relay.sql。',
        noCookieDownloads: 0,
        tabs: {
          devices: { items: [], hasMore: false, nextCursor: null },
          relays: { items: [], hasMore: false, nextCursor: null },
          scanners: scannersPage
        }
      }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
    throw e;
  }
}

async function handlePost(request, env, user) {
  if (!isSuperAdmin(user)) {
    return new Response(JSON.stringify({ success: false, error: '需要超级管理员权限' }), {
      status: 403,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ success: false, error: '无效的请求体' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
  }
  if (body?.action !== 'batch_ban') {
    return new Response(JSON.stringify({ success: false, error: '不支持的操作' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
  }
  const rawIds = Array.isArray(body.user_ids) ? body.user_ids : [];
  const ids = [...new Set(rawIds.map(v => parseInt(v, 10)).filter(n => Number.isFinite(n) && n > 0))].slice(0, 50);
  if (ids.length === 0) {
    return new Response(JSON.stringify({ success: false, error: '请选择至少一个有效用户' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
  }
  const reason = String(body.reason || '风控审计：疑似换号接力爬取').trim().slice(0, 120);
  const ph = ids.map(() => '?').join(',');
  const { results: targetRows } = await env.DB.prepare(
    `SELECT id, email, nickname, role, is_banned FROM users WHERE id IN (${ph})`
  ).bind(...ids).all();
  const bannable = (targetRows || []).filter(u => u.role === 'user' && !u.is_banned);
  if (bannable.length === 0) {
    return new Response(JSON.stringify({ success: true, bannedCount: 0, message: '没有需要封禁的普通用户' }), {
      headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
  }
  const banIds = bannable.map(u => u.id);
  const banPh = banIds.map(() => '?').join(',');
  await env.DB.prepare(`UPDATE users SET is_banned = TRUE WHERE id IN (${banPh})`).bind(...banIds).run();
  for (const t of bannable) {
    await logAdminAction(
      env,
      user.id,
      'ban_user',
      'user',
      t.id,
      reason,
      JSON.stringify({ nickname: t.nickname, target_email: t.email, user_id: t.id, source: 'admin_risk' }),
      true
    );
  }
  return new Response(JSON.stringify({
    success: true,
    bannedCount: bannable.length,
    bannedIds: banIds,
    message: `已封禁 ${bannable.length} 个账号`
  }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
}

export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: addCorsHeaders() });
  }
  try {
    const user = await getUserFromRequest(request, env);
    if (!user || !isAdmin(user)) {
      return new Response(JSON.stringify({ success: false, error: '需要管理员权限' }), {
        status: 403,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' })
      });
    }
    if (request.method === 'GET') {
      return await handleGet(request, env, user);
    }
    if (request.method === 'POST') {
      return await handlePost(request, env, user);
    }
    return new Response(JSON.stringify({ success: false, error: '方法不允许' }), {
      status: 405,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
  } catch (e) {
    console.error('[admin-risk] error:', e);
    return new Response(JSON.stringify({ success: false, error: e?.message || '内部服务器错误' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
  }
}
