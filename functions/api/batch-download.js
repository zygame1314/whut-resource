import {
  getUserFromRequest, checkRateLimit, getUserRateLimitKey, checkContentLength,
  getSignedUrlSecret, computeDownloadSignature, readDeviceId, ensureDeviceCookie,
  withDeviceCookieHeader, getBeijingToday, getEffectiveQuotaLimit, getQuotaExceededMessage,
  checkDownloadRiskGuards, isDatacenterRequest, DATACENTER_POW_MIN_BITS,
  verifyPowGatewayToken, isAdmin, getBatchPolicy, computeBatchQuotaCost,
  getFileParentDir, getBatchUsageToday
} from '../utils.js';
const addCorsHeaders = (headers = {}) => {
  const allowedOrigin = '*';
  return {
    ...headers,
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
};
const MAX_KEYS = 50;
const MAX_BODY_BYTES = 65536;
const BATCH_URL_TTL_SECONDS = 1800;
const NO_COOKIE_POW_THRESHOLD = 5;
const BATCH_POW_ACTION = 'batch-download';
const BATCH_POW_MIN_BITS = 16;
async function generateToken(key, secret, userId, deviceId = '', mode = '', expiration = BATCH_URL_TTL_SECONDS) {
  const expires = Date.now() + expiration * 1000;
  let tokenPayload = deviceId ? `${key}:${expires}:${userId}:${deviceId}` : `${key}:${expires}:${userId}`;
  if (mode === 'batch') tokenPayload = `${tokenPayload}:batch`;
  const token = await computeDownloadSignature(secret, tokenPayload);
  return { token, expires };
}
export async function onRequestPost({ request, env }) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: addCorsHeaders() });
  }
  const user = await getUserFromRequest(request, env);
  if (!user) {
    return new Response(JSON.stringify({ success: false, error: '未授权' }), {
      status: 401,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  if (user.is_banned) {
    return new Response(JSON.stringify({ success: false, error: '你的账号已被封禁，无法下载文件。' }), {
      status: 403,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  if (!checkContentLength(request, MAX_BODY_BYTES)) {
    return new Response(JSON.stringify({ success: false, error: '请求体过大' }), {
      status: 413,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  if (!checkRateLimit(getUserRateLimitKey(user, 'batch-dl'), 30)) {
    return new Response(JSON.stringify({ success: false, error: '请求过于频繁，请稍后再试' }), {
      status: 429,
      headers: { ...addCorsHeaders({ 'Content-Type': 'application/json' }), 'Retry-After': '60' },
    });
  }
  const R2_BUCKET = env.R2_bucket;
  if (!R2_BUCKET) {
    return new Response(JSON.stringify({ success: false, error: '服务器配置错误（R2绑定）。' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  let payload;
  try {
    payload = await request.json();
  } catch (e) {
    return new Response(JSON.stringify({ success: false, error: 'Invalid JSON body' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const { keys } = payload;
  if (!keys || !Array.isArray(keys) || keys.length === 0) {
    return new Response(JSON.stringify({ success: false, error: '缺少或无效的keys数组。' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  if (keys.length > MAX_KEYS) {
    return new Response(JSON.stringify({ success: false, error: `单次最多选择 ${MAX_KEYS} 个文件。` }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  if (!keys.every(k => typeof k === 'string' && k.length > 0 && k.length <= 1024)) {
    return new Response(JSON.stringify({ success: false, error: 'keys 中包含无效的文件路径。' }), {
      status: 400,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const DB = env.DB;
  if (!DB) {
    return new Response(JSON.stringify({ success: false, error: '服务器配置错误（D1绑定）。' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  for (const key of keys) {
    if (key.endsWith('/')) {
      return new Response(JSON.stringify({ success: false, error: '不支持下载文件夹，请选择具体文件进行下载。' }), {
        status: 400,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
  }
  const allFileKeysToProcess = Array.from(new Set(keys));
  if (allFileKeysToProcess.length === 0) {
    return new Response(JSON.stringify({ success: false, error: '选择的项目中没有可下载的文件。' }), {
      status: 404,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  try {
    const placeholders = allFileKeysToProcess.map(() => '?').join(',');
    const { results } = await DB.prepare(
      `SELECT key FROM files WHERE key IN (${placeholders}) AND is_directory = FALSE AND is_link = FALSE`
    ).bind(...allFileKeysToProcess).all();
    const existingKeys = new Set((results || []).map(row => row.key));
    const validKeys = allFileKeysToProcess.filter(key => existingKeys.has(key));
    const missing = allFileKeysToProcess.filter(key => !existingKeys.has(key));
    if (validKeys.length === 0) {
      return new Response(JSON.stringify({ success: false, error: '文件不存在或不可下载。', missing }), {
        status: 404,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    const existingDeviceId = await readDeviceId(request, env);
    let activeDeviceId = existingDeviceId;
    let setCookieHeader = null;
    const isAdminUser = isAdmin(user);
    const batchPolicy = getBatchPolicy(user);
    const today = getBeijingToday();
    const effectiveLimit = getEffectiveQuotaLimit(user);
    const usedToday = user.last_download_date === today ? Number(user.quota_used || 0) : 0;
    const quotaCost = computeBatchQuotaCost(validKeys.length);
    const parentDirs = new Set(validKeys.map(getFileParentDir));
    const batchParentDir = parentDirs.size === 1 ? [...parentDirs][0] : '';
    let batchMeta = {
      unlimited: batchPolicy.unlimited,
      used: 0,
      limit: batchPolicy.limit,
      remaining: batchPolicy.unlimited ? 9999 : batchPolicy.limit,
      max_files: batchPolicy.maxFiles,
      quota_cost: isAdminUser ? 0 : quotaCost,
      quota_used: usedToday,
      quota_limit: effectiveLimit,
      quota_remaining: Math.max(0, effectiveLimit - usedToday)
    };
    if (!isAdminUser) {
      if (parentDirs.size > 1) {
        return new Response(JSON.stringify({
          success: false,
          error: '批量下载仅支持同一目录下的文件，请分批选择。'
        }), {
          status: 400,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      if (validKeys.length > batchPolicy.maxFiles) {
        return new Response(JSON.stringify({
          success: false,
          error: `当前账号单批最多选择 ${batchPolicy.maxFiles} 个文件，本次选择了 ${validKeys.length} 个。`
        }), {
          status: 400,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      const batchUsedBefore = await getBatchUsageToday(env, user.id, today);
      if (batchUsedBefore >= batchPolicy.limit) {
        return new Response(JSON.stringify({
          success: false,
          error: `今日批量下载次数已用尽（${batchUsedBefore}/${batchPolicy.limit} 次），仍可单独下载文件。`
        }), {
          status: 403,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      const remainingQuota = Math.max(0, effectiveLimit - usedToday);
      if (remainingQuota <= 0) {
        return new Response(JSON.stringify({ success: false, error: getQuotaExceededMessage(user) }), {
          status: 403,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      if (quotaCost > remainingQuota) {
        return new Response(JSON.stringify({
          success: false,
          error: `本次批量 ${validKeys.length} 个文件折算需扣除 ${quotaCost} 次下载额度，但今日仅剩余 ${remainingQuota} 次，请减少选择数量。`
        }), {
          status: 403,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      const riskCheck = await checkDownloadRiskGuards(env, {
        request,
        userId: user.id,
        deviceId: existingDeviceId,
        requestedCount: quotaCost
      });
      if (riskCheck.blocked) {
        return new Response(JSON.stringify({ success: false, error: riskCheck.error }), {
          status: 429,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      const isDatacenter = isDatacenterRequest(request, env);
      const needPow = Boolean(env.POW_GATEWAY_SECRET) && (isDatacenter || (!existingDeviceId && validKeys.length > NO_COOKIE_POW_THRESHOLD));
      if (needPow) {
        const requiredBits = isDatacenter ? DATACENTER_POW_MIN_BITS : BATCH_POW_MIN_BITS;
        const promptError = isDatacenter
          ? '检测到当前为机房/代理网络，需完成人机验证后再批量下载'
          : '当前会话需完成人机验证后再批量下载';
        const powToken = typeof payload.powToken === 'string' ? payload.powToken : '';
        if (!powToken) {
          return new Response(JSON.stringify({
            success: false,
            requirePow: true,
            powAction: BATCH_POW_ACTION,
            requiredBits,
            error: promptError
          }), {
            status: 403,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
          });
        }
        const powResult = await verifyPowGatewayToken({
          token: powToken,
          action: BATCH_POW_ACTION,
          bind: '',
          minBits: requiredBits
        }, env);
        if (!powResult.valid) {
          return new Response(JSON.stringify({
            success: false,
            requirePow: true,
            powAction: BATCH_POW_ACTION,
            requiredBits,
            error: powResult.error || '人机验证未通过，请重试'
          }), {
            status: 403,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
          });
        }
      }
    }
    const secret = getSignedUrlSecret(env);
    if (!secret) {
      return new Response(JSON.stringify({ success: false, error: '服务端未配置下载签名密钥。' }), {
        status: 500,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    // 非管理员：在签发链接前原子预扣「1 次批量次数 + 折算额度」，并发防超发、失败精准回滚
    let reservedBatchId = null;
    if (!isAdminUser) {
      const reserveRes = await DB.prepare(
        `INSERT INTO batch_download_usage (user_id, usage_date, file_count, quota_cost, parent_path)
         SELECT ?, ?, ?, ?, ?
         WHERE (SELECT COUNT(*) FROM batch_download_usage WHERE user_id = ? AND usage_date = ?) < ?`
      ).bind(user.id, today, validKeys.length, quotaCost, batchParentDir, user.id, today, batchPolicy.limit).run();
      if (!reserveRes.success || !reserveRes.meta || reserveRes.meta.changes === 0) {
        return new Response(JSON.stringify({
          success: false,
          error: `今日批量下载次数已用尽（上限 ${batchPolicy.limit} 次），仍可单独下载文件。`
        }), {
          status: 403,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      reservedBatchId = reserveRes.meta.last_row_id;
      let quotaDeducted = false;
      try {
        const r1 = await DB.prepare(
          'UPDATE users SET quota_used = ?, last_download_date = ? WHERE id = ? AND (last_download_date IS NULL OR last_download_date != ?)'
        ).bind(quotaCost, today, user.id, today).run();
        if (r1.success && r1.meta?.changes > 0) {
          quotaDeducted = true;
        } else {
          const r2 = await DB.prepare(
            'UPDATE users SET quota_used = quota_used + ? WHERE id = ? AND last_download_date = ? AND quota_used + ? <= ?'
          ).bind(quotaCost, user.id, today, quotaCost, effectiveLimit).run();
          if (r2.success && r2.meta?.changes > 0) quotaDeducted = true;
        }
      } catch (e) {
        await DB.prepare('DELETE FROM batch_download_usage WHERE id = ?').bind(reservedBatchId).run().catch(() => {});
        throw e;
      }
      if (!quotaDeducted) {
        await DB.prepare('DELETE FROM batch_download_usage WHERE id = ?').bind(reservedBatchId).run().catch(() => {});
        const latestUser = await DB.prepare('SELECT quota_used, last_download_date FROM users WHERE id = ?').bind(user.id).first();
        const latestUsed = latestUser && latestUser.last_download_date === today ? Number(latestUser.quota_used || 0) : 0;
        const latestRemaining = Math.max(0, effectiveLimit - latestUsed);
        return new Response(JSON.stringify({
          success: false,
          error: latestRemaining <= 0
            ? getQuotaExceededMessage(user)
            : `本次批量 ${validKeys.length} 个文件折算需扣除 ${quotaCost} 次下载额度，但今日仅剩余 ${latestRemaining} 次，请减少选择数量。`
        }), {
          status: 403,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      const afterBatchUsed = await getBatchUsageToday(env, user.id, today);
      const afterUser = await DB.prepare('SELECT quota_used, last_download_date FROM users WHERE id = ?').bind(user.id).first();
      const afterQuotaUsed = afterUser && afterUser.last_download_date === today ? Number(afterUser.quota_used || 0) : quotaCost;
      batchMeta = {
        unlimited: false,
        used: afterBatchUsed,
        limit: batchPolicy.limit,
        remaining: Math.max(0, batchPolicy.limit - afterBatchUsed),
        max_files: batchPolicy.maxFiles,
        quota_cost: quotaCost,
        quota_used: afterQuotaUsed,
        quota_limit: effectiveLimit,
        quota_remaining: Math.max(0, effectiveLimit - afterQuotaUsed)
      };
    }
    if (!activeDeviceId) {
      const issued = await ensureDeviceCookie(request, env);
      activeDeviceId = issued.deviceId;
      setCookieHeader = issued.setCookie;
    }
    const urlMode = isAdminUser ? '' : 'batch';
    const signedUrls = [];
    try {
      for (const fileKey of validKeys) {
        const { token, expires } = await generateToken(fileKey, secret, user.id, activeDeviceId || '', urlMode);
        const didParam = activeDeviceId ? `&did=${encodeURIComponent(activeDeviceId)}` : '';
        const modeParam = urlMode === 'batch' ? '&mode=batch' : '';
        const urlPath = `/api/download/${encodeURIComponent(fileKey)}?token=${token}&expires=${expires}&user=${user.id}${didParam}${modeParam}`;
        signedUrls.push({
          key: fileKey,
          filename: fileKey.split('/').pop(),
          urlPath: urlPath
        });
      }
    } catch (e) {
      if (reservedBatchId !== null) {
        await DB.prepare('DELETE FROM batch_download_usage WHERE id = ?').bind(reservedBatchId).run().catch(() => {});
        await DB.prepare('UPDATE users SET quota_used = MAX(0, quota_used - ?) WHERE id = ? AND last_download_date = ?').bind(quotaCost, user.id, today).run().catch(() => {});
      }
      throw e;
    }
    if (signedUrls.length === 0) {
      if (reservedBatchId !== null) {
        await DB.prepare('DELETE FROM batch_download_usage WHERE id = ?').bind(reservedBatchId).run().catch(() => {});
        await DB.prepare('UPDATE users SET quota_used = MAX(0, quota_used - ?) WHERE id = ? AND last_download_date = ?').bind(quotaCost, user.id, today).run().catch(() => {});
      }
      return new Response(JSON.stringify({ success: false, error: '没有有效的文件可供下载。' }), {
        status: 404,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    return new Response(JSON.stringify({ success: true, files: signedUrls, batch: batchMeta, missing: missing.length ? missing : undefined }), {
      headers: withDeviceCookieHeader(addCorsHeaders({ 'Content-Type': 'application/json' }), setCookieHeader),
    });
  } catch (error) {
    console.error('生成签名URL时出错:', error);
    return new Response(JSON.stringify({ success: false, error: '生成下载链接失败。请稍后重试或联系管理员。' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
}
export async function onRequest(context) {
  if (context.request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: addCorsHeaders() });
  }
  if (context.request.method === 'POST') {
    return onRequestPost(context);
  }
  return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
    status: 405,
    headers: addCorsHeaders({ 'Content-Type': 'application/json', 'Allow': 'POST, OPTIONS' }),
  });
}