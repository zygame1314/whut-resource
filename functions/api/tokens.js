import {
  addCorsHeaders,
  getUserFromRequest,
  checkRateLimit,
  getUserRateLimitKey,
  PAT_PREFIX,
  PAT_ALLOWED_SCOPES,
  PAT_PERMANENT_EXPIRES_AT,
  isPatPermanentExpiresAt,
  sha256Hex,
  parsePatScopes,
  parseUtcTimestamp,
  ensurePersonalAccessTokensTable
} from '../utils.js';

const MAX_ACTIVE_TOKENS_PER_USER = 5;
const MIN_EXPIRE_DAYS = 1;
const MAX_EXPIRE_DAYS = 365;
const DEFAULT_EXPIRE_DAYS = 90;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: addCorsHeaders({
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    })
  });
}

function isMissingTableError(err) {
  return /no such table:\s*personal_access_tokens/i.test(String(err?.message || err || ''));
}

async function generatePatToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const randomHex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${PAT_PREFIX}${randomHex}`;
}

export async function onRequestGet({ request, env }) {
  // 故意不传 allowPat：禁止使用 PAT 管理令牌
  const user = await getUserFromRequest(request, env);
  if (!user) {
    return jsonResponse({ success: false, error: '未授权，请使用网页登录态管理个人访问令牌' }, 401);
  }
  if (!env?.DB) {
    return jsonResponse({ success: false, error: '数据库未配置' }, 500);
  }
  if (!checkRateLimit(getUserRateLimitKey(user, 'tokens-list'), 30)) {
    return jsonResponse({ success: false, error: '请求过于频繁，请稍后再试' }, 429);
  }
  try {
    let results;
    try {
      const queryRes = await env.DB.prepare(
        `SELECT id, name, token_prefix, scopes, last_used_at, expires_at, created_at
         FROM personal_access_tokens
         WHERE user_id = ? AND revoked_at IS NULL
         ORDER BY created_at DESC, id DESC`
      ).bind(user.id).all();
      results = queryRes.results || [];
    } catch (e) {
      if (isMissingTableError(e)) {
        await ensurePersonalAccessTokensTable(env.DB);
        results = [];
      } else {
        throw e;
      }
    }
    const now = Date.now();
    const tokens = results.map(row => {
      const isPermanent = isPatPermanentExpiresAt(row.expires_at);
      return {
        id: row.id,
        name: row.name,
        token_prefix: row.token_prefix,
        scopes: parsePatScopes(row.scopes),
        last_used_at: row.last_used_at,
        expires_at: isPermanent ? null : row.expires_at,
        is_permanent: isPermanent,
        created_at: row.created_at,
        is_expired: !isPermanent && (parseUtcTimestamp(row.expires_at)?.getTime() || 0) <= now
      };
    });
    return jsonResponse({
      success: true,
      tokens,
      max_active: MAX_ACTIVE_TOKENS_PER_USER,
      allowed_scopes: PAT_ALLOWED_SCOPES
    });
  } catch (e) {
    console.error('列出个人访问令牌失败:', e);
    return jsonResponse({ success: false, error: '获取令牌列表失败' }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  const user = await getUserFromRequest(request, env);
  if (!user) {
    return jsonResponse({ success: false, error: '未授权，请使用网页登录态创建个人访问令牌' }, 401);
  }
  if (!env?.DB) {
    return jsonResponse({ success: false, error: '数据库未配置' }, 500);
  }
  if (!checkRateLimit(getUserRateLimitKey(user, 'tokens-create'), 10)) {
    return jsonResponse({ success: false, error: '创建过于频繁，请稍后再试' }, 429);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ success: false, error: '请求体格式无效' }, 400);
  }
  const rawName = typeof body?.name === 'string' ? body.name.trim() : '';
  if (!rawName || rawName.length > 40) {
    return jsonResponse({ success: false, error: '令牌名称不能为空且不超过 40 个字符' }, 400);
  }
  const rawDays = body?.expiresInDays === undefined ? DEFAULT_EXPIRE_DAYS : Number(body.expiresInDays);
  const isPermanent = rawDays === 0;
  if (!Number.isInteger(rawDays) || (!isPermanent && (rawDays < MIN_EXPIRE_DAYS || rawDays > MAX_EXPIRE_DAYS))) {
    return jsonResponse({ success: false, error: `有效期须为 ${MIN_EXPIRE_DAYS}~${MAX_EXPIRE_DAYS} 天，或 0（永久）` }, 400);
  }
  const scopes = body?.scopes === undefined ? [...PAT_ALLOWED_SCOPES] : parsePatScopes(body.scopes);
  if (scopes.length === 0) {
    return jsonResponse({ success: false, error: '至少选择一个有效权限（read / download）' }, 400);
  }
  try {
    const nowIso = new Date().toISOString();
    let countRow;
    try {
      countRow = await env.DB.prepare(
        `SELECT COUNT(*) AS cnt
         FROM personal_access_tokens
         WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?`
      ).bind(user.id, nowIso).first();
    } catch (e) {
      if (isMissingTableError(e)) {
        await ensurePersonalAccessTokensTable(env.DB);
        countRow = { cnt: 0 };
      } else {
        throw e;
      }
    }
    if (Number(countRow?.cnt || 0) >= MAX_ACTIVE_TOKENS_PER_USER) {
      return jsonResponse({
        success: false,
        error: `每个账号最多同时持有 ${MAX_ACTIVE_TOKENS_PER_USER} 个有效令牌，请先吊销不再使用的令牌`
      }, 400);
    }
    const token = await generatePatToken();
    const tokenHash = await sha256Hex(token);
    const tokenPrefix = `${token.slice(0, 14)}...${token.slice(-4)}`;
    const expiresAt = isPermanent
      ? PAT_PERMANENT_EXPIRES_AT
      : new Date(Date.now() + rawDays * 86400000).toISOString();
    const scopesStr = scopes.join(',');
    const insertRes = await env.DB.prepare(
      `INSERT INTO personal_access_tokens (user_id, name, token_prefix, token_hash, scopes, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(user.id, rawName, tokenPrefix, tokenHash, scopesStr, expiresAt).run();
    return jsonResponse({
      success: true,
      token,
      token_info: {
        id: insertRes.meta?.last_row_id,
        name: rawName,
        token_prefix: tokenPrefix,
        scopes,
        expires_at: isPermanent ? null : expiresAt,
        is_permanent: isPermanent,
        created_at: nowIso
      },
      message: isPermanent
        ? '永久个人访问令牌已创建（仅展示一次），请务必妥善保管。'
        : '个人访问令牌已创建，仅展示一次，请立即保存。'
    });
  } catch (e) {
    console.error('创建个人访问令牌失败:', e);
    return jsonResponse({ success: false, error: '创建令牌失败' }, 500);
  }
}

export async function onRequestDelete({ request, env }) {
  const user = await getUserFromRequest(request, env);
  if (!user) {
    return jsonResponse({ success: false, error: '未授权，请使用网页登录态吊销个人访问令牌' }, 401);
  }
  if (!env?.DB) {
    return jsonResponse({ success: false, error: '数据库未配置' }, 500);
  }
  if (!checkRateLimit(getUserRateLimitKey(user, 'tokens-revoke'), 20)) {
    return jsonResponse({ success: false, error: '操作过于频繁，请稍后再试' }, 429);
  }
  const url = new URL(request.url);
  let idParam = url.searchParams.get('id');
  if (!idParam) {
    try {
      const body = await request.json();
      idParam = body?.id;
    } catch {
      idParam = null;
    }
  }
  const tokenId = Number(idParam);
  if (!Number.isInteger(tokenId) || tokenId <= 0) {
    return jsonResponse({ success: false, error: '无效的令牌 ID' }, 400);
  }
  try {
    let result;
    try {
      result = await env.DB.prepare(
        `UPDATE personal_access_tokens
         SET revoked_at = CURRENT_TIMESTAMP
         WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
      ).bind(tokenId, user.id).run();
    } catch (e) {
      if (isMissingTableError(e)) {
        return jsonResponse({ success: false, error: '令牌不存在' }, 404);
      }
      throw e;
    }
    if (!result?.meta?.changes) {
      return jsonResponse({ success: false, error: '令牌不存在或已吊销' }, 404);
    }
    return jsonResponse({ success: true, message: '令牌已吊销' });
  } catch (e) {
    console.error('吊销个人访问令牌失败:', e);
    return jsonResponse({ success: false, error: '吊销令牌失败' }, 500);
  }
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: addCorsHeaders() });
}
