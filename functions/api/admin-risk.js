import { getUserFromRequest, addCorsHeaders, isAdmin, isSuperAdmin, logAdminAction } from '../utils.js';

function isMissingRiskColumnError(err) {
  const msg = String(err?.message || err || '');
  return /no such column:\s*(device_id|parent_path)/i.test(msg);
}

function parseWindowParam(raw) {
  if (raw === '7d') return { key: '7d', modifier: '-7 days', label: '近 7 天' };
  return { key: '24h', modifier: '-24 hours', label: '近 24 小时' };
}

async function queryMultiAccountDevices(DB, modifier) {
  const { results: deviceRows } = await DB.prepare(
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
       AND u.role = 'user'
     GROUP BY +d.device_id
     HAVING COUNT(DISTINCT d.user_id) >= 2 AND COUNT(*) >= 20
     ORDER BY download_count DESC
     LIMIT 30`
  ).bind(modifier).all();

  const devices = deviceRows || [];
  if (devices.length === 0) return [];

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
     ORDER BY download_count DESC`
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

  return devices.map(d => ({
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
}

async function queryDirectoryRelays(DB, modifier) {
  const { results: dirRows } = await DB.prepare(
    `WITH high_users AS (
        SELECT d.user_id
        FROM downloads d
        CROSS JOIN users u ON u.id = d.user_id
        WHERE d.downloaded_at >= datetime('now', ?)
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
       AND d.parent_path IS NOT NULL
       AND d.parent_path != ''
     GROUP BY d.parent_path
     HAVING COUNT(DISTINCT d.user_id) >= 2
        AND COUNT(DISTINCT d.file_key) >= 40
        AND (CAST(COUNT(DISTINCT d.file_key) AS REAL) / COUNT(*)) >= 0.85
     ORDER BY unique_files DESC
     LIMIT 30`
  ).bind(modifier, modifier).all();

  const dirs = dirRows || [];
  if (dirs.length === 0) return [];

  const paths = dirs.map(d => d.parent_path);
  const ph = paths.map(() => '?').join(',');
  const { results: memberRows } = await DB.prepare(
    `WITH high_users AS (
        SELECT d.user_id
        FROM downloads d
        CROSS JOIN users u ON u.id = d.user_id
        WHERE d.downloaded_at >= datetime('now', ?)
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
       AND d.parent_path IN (${ph})
     GROUP BY d.parent_path, u.id
     ORDER BY first_at ASC`
  ).bind(modifier, modifier, ...paths).all();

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

  return dirs.map(d => ({
    parent_path: d.parent_path,
    account_count: Number(d.account_count || 0),
    download_count: Number(d.download_count || 0),
    unique_files: Number(d.unique_files || 0),
    uniqueness_ratio: Number(d.uniqueness_ratio || 0),
    first_at: d.first_at,
    last_at: d.last_at,
    users: usersByPath.get(d.parent_path) || []
  }));
}

async function queryHeavyScanners(DB, modifier) {
  const { results } = await DB.prepare(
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
       AND u.role = 'user'
     GROUP BY +u.id
     HAVING COUNT(*) >= 40 AND unique_dirs >= 5
     ORDER BY unique_dirs DESC, download_count DESC
     LIMIT 50`
  ).bind(modifier).all();

  return (results || []).map(r => ({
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
}

async function queryFallbackHeavyUsers(DB, modifier) {
  const { results } = await DB.prepare(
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
     HAVING COUNT(*) >= 40
     ORDER BY download_count DESC
     LIMIT 50`
  ).bind(modifier).all();

  return (results || []).map(r => ({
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
}

async function handleGet(request, env, user) {
  const url = new URL(request.url);
  const win = parseWindowParam(url.searchParams.get('window'));
  const DB = env.DB;

  try {
    const [multiAccountDevices, directoryRelays, heavyScanners, noCookieRow] = await Promise.all([
      queryMultiAccountDevices(DB, win.modifier),
      queryDirectoryRelays(DB, win.modifier),
      queryHeavyScanners(DB, win.modifier),
      DB.prepare(
        `SELECT COUNT(*) AS cnt
         FROM downloads
         WHERE downloaded_at >= datetime('now', ?)
           AND (device_id IS NULL OR device_id = '' OR device_id = 'no_cookie')`
      ).bind(win.modifier).first()
    ]);

    return new Response(JSON.stringify({
      success: true,
      window: win.key,
      windowLabel: win.label,
      canBan: isSuperAdmin(user),
      migrationRequired: false,
      summary: {
        multiDeviceCount: multiAccountDevices.length,
        relayDirCount: directoryRelays.length,
        scannerCount: heavyScanners.length,
        noCookieDownloads: Number(noCookieRow?.cnt || 0)
      },
      multiAccountDevices,
      directoryRelays,
      heavyScanners
    }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
  } catch (e) {
    if (isMissingRiskColumnError(e)) {
      const fallbackScanners = await queryFallbackHeavyUsers(DB, win.modifier);
      return new Response(JSON.stringify({
        success: true,
        window: win.key,
        windowLabel: win.label,
        canBan: isSuperAdmin(user),
        migrationRequired: true,
        migrationHint: 'downloads 表尚未添加 device_id / parent_path 字段，请先执行 scripts/migrations/2026-anti-relay.sql。',
        summary: {
          multiDeviceCount: 0,
          relayDirCount: 0,
          scannerCount: fallbackScanners.length,
          noCookieDownloads: 0
        },
        multiAccountDevices: [],
        directoryRelays: [],
        heavyScanners: fallbackScanners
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
