import { getUserFromRequest, checkRateLimit, getUserRateLimitKey, checkContentLength, getSignedUrlSecret, computeDownloadSignature, readDeviceId, ensureDeviceCookie, withDeviceCookieHeader, getBeijingToday, getEffectiveQuotaLimit, getQuotaExceededMessage, checkDownloadRiskGuards, isDatacenterRequest, DATACENTER_POW_MIN_BITS, verifyPowGatewayToken, isAdmin } from '../utils.js';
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
async function generateToken(key, secret, userId, deviceId = '', expiration = BATCH_URL_TTL_SECONDS) {
  const expires = Date.now() + expiration * 1000;
  const tokenPayload = deviceId ? `${key}:${expires}:${userId}:${deviceId}` : `${key}:${expires}:${userId}`;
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
    if (!isAdmin(user)) {
      const today = getBeijingToday();
      const usedToday = user.last_download_date === today ? Number(user.quota_used || 0) : 0;
      const effectiveLimit = getEffectiveQuotaLimit(user);
      const remainingQuota = Math.max(0, effectiveLimit - usedToday);
      if (remainingQuota <= 0) {
        return new Response(JSON.stringify({ success: false, error: getQuotaExceededMessage(user) }), {
          status: 403,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      if (validKeys.length > remainingQuota) {
        return new Response(JSON.stringify({
          success: false,
          error: `本次选择了 ${validKeys.length} 个文件，但你今日仅剩余 ${remainingQuota} 次下载配额，请减少选择数量。`
        }), {
          status: 403,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      const riskCheck = await checkDownloadRiskGuards(env, {
        request,
        userId: user.id,
        deviceId: existingDeviceId,
        requestedCount: validKeys.length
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
    if (!activeDeviceId) {
      const issued = await ensureDeviceCookie(request, env);
      activeDeviceId = issued.deviceId;
      setCookieHeader = issued.setCookie;
    }
    const secret = getSignedUrlSecret(env);
    if (!secret) {
      return new Response(JSON.stringify({ success: false, error: '服务端未配置下载签名密钥。' }), {
        status: 500,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    const signedUrls = [];
    for (const fileKey of validKeys) {
      const { token, expires } = await generateToken(fileKey, secret, user.id, activeDeviceId || '');
      const didParam = activeDeviceId ? `&did=${encodeURIComponent(activeDeviceId)}` : '';
      const urlPath = `/api/download/${encodeURIComponent(fileKey)}?token=${token}&expires=${expires}&user=${user.id}${didParam}`;
      signedUrls.push({
        key: fileKey,
        filename: fileKey.split('/').pop(),
        urlPath: urlPath
      });
    }
    if (signedUrls.length === 0) {
      return new Response(JSON.stringify({ success: false, error: '没有有效的文件可供下载。' }), {
        status: 404,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    return new Response(JSON.stringify({ success: true, files: signedUrls, missing: missing.length ? missing : undefined }), {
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