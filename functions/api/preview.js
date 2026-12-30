import { getUserFromRequest, checkRateLimit, getUserRateLimitKey, getSignedUrlSecret, computeDownloadSignature, clampSignedUrlTtl, getClientIp, readDeviceId, getBeijingToday, getEffectiveQuotaLimit, getQuotaExceededMessage, checkDownloadRiskGuards, tryInsertDownloadRecordIfNotRecent, broadcastDownloadEvent, isAdmin } from '../utils.js';
const addCorsHeaders = (headers = {}) => {
  return {
    ...headers,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
};
export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: addCorsHeaders(),
    });
  }
  if (request.method !== 'GET') {
    return new Response(JSON.stringify({ success: false, error: '方法不允许' }), {
      status: 405,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const user = await getUserFromRequest(request, env);
  if (!user) {
    return new Response(JSON.stringify({ success: false, error: '未授权' }), {
      status: 401,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  if (user.is_banned) {
    return new Response(JSON.stringify({ success: false, error: '你的账号已被封禁，无法访问文件。' }), {
      status: 403,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const R2_BUCKET = env.R2_bucket;
  if (!R2_BUCKET) {
    console.error("服务器配置错误：未找到 R2 绑定 'R2_bucket'。");
    return new Response(JSON.stringify({ success: false, error: 'Server configuration error.' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const url = new URL(request.url);
  const key = url.searchParams.get('key');
  const isOfficePreview = url.searchParams.get('office') === 'true';
  const isInline = url.searchParams.get('inline') === 'true';
  const previewType = url.searchParams.get('type');
  if (!key) {
    return new Response(JSON.stringify({
      success: false,
      error: '需要文件key。'
    }), {
      status: 400,
      headers: addCorsHeaders({
        'Content-Type': 'application/json'
      }),
    });
  }
  try {
    const object = await R2_BUCKET.get(key);
    if (object === null) {
      return new Response(JSON.stringify({ success: false, error: '文件未找到。' }), {
        status: 404,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    if (previewType === 'text') {
      const MAX_TEXT_PREVIEW_SIZE = 2 * 1024 * 1024;
      if (object.size > MAX_TEXT_PREVIEW_SIZE) {
        return new Response(JSON.stringify({ success: false, error: '文件过大，不支持文本预览（上限 2MB）。' }), {
          status: 413,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      if (!checkRateLimit(getUserRateLimitKey(user, 'preview-text'), 30)) {
        return new Response(JSON.stringify({ success: false, error: '预览请求过于频繁，请稍后再试' }), {
          status: 429,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      const deviceId = (await readDeviceId(request, env)) || 'no_cookie';
      const userInfo = await env.DB.prepare('SELECT id, role, school_id, created_at, quota_limit, quota_used, last_download_date FROM users WHERE id = ?').bind(user.id).first();
      if (!userInfo) {
        return new Response(JSON.stringify({ success: false, error: '用户未找到。' }), { status: 401, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
      }
      const recentDuplicate = await env.DB.prepare(
        `SELECT id FROM downloads
           WHERE user_id = ? AND file_key = ?
             AND downloaded_at > DATETIME('now', '-30 seconds')`
      ).bind(user.id, key).first();
      const shouldCountThisDownload = !recentDuplicate;
      const effectiveLimit = getEffectiveQuotaLimit(userInfo);
      let quotaUpdated = false;
      if (shouldCountThisDownload && !isAdmin(userInfo)) {
        const riskCheck = await checkDownloadRiskGuards(env, {
          request,
          userId: user.id,
          deviceId,
          requestedCount: 1
        });
        if (riskCheck.blocked) {
          return new Response(JSON.stringify({ success: false, error: riskCheck.error }), { status: 429, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        const today = getBeijingToday();
        if (userInfo.last_download_date !== today) {
          await env.DB.prepare('UPDATE users SET quota_used = 1, last_download_date = ? WHERE id = ?').bind(today, user.id).run();
          quotaUpdated = true;
        } else {
          const result = await env.DB.prepare('UPDATE users SET quota_used = quota_used + 1 WHERE id = ? AND quota_used < ?').bind(user.id, effectiveLimit).run();
          if (result.success && result.meta.changes > 0) {
            quotaUpdated = true;
          }
        }
        if (!quotaUpdated) {
          return new Response(JSON.stringify({ success: false, error: getQuotaExceededMessage(userInfo) }), { status: 403, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
      }
      if (shouldCountThisDownload) {
        const ip = getClientIp(request, env, 'unknown');
        let inserted = false;
        try {
          inserted = await tryInsertDownloadRecordIfNotRecent(env, {
            userId: user.id,
            fileKey: key,
            ip,
            size: object.size,
            deviceId,
            windowSeconds: 30
          });
        } catch (e) {
          console.error("写入下载记录失败:", e);
        }
        if (inserted) {
          context.waitUntil((async () => {
            try {
              await env.DB.prepare('UPDATE files SET downloads = downloads + 1 WHERE key = ?').bind(key).run();
              await broadcastDownloadEvent(env, {
                filename: key.split('/').pop(),
                dedupeKey: `dl:${user.id}:${key}`,
                dedupeTtlMs: 30000
              });
            } catch (e) {
              console.error("更新统计信息时出错:", e);
            }
          })());
        }
      }
      const textContent = await object.text();
      const updatedQuota = shouldCountThisDownload && !isAdmin(userInfo) ? await env.DB.prepare('SELECT quota_used FROM users WHERE id = ?').bind(user.id).first() : null;
      const finalQuotaUsed = updatedQuota ? updatedQuota.quota_used : userInfo.quota_used;
      return new Response(JSON.stringify({
        success: true,
        content: textContent,
        quota_deducted: shouldCountThisDownload && quotaUpdated,
        quota_used: finalQuotaUsed,
        quota_remaining: Math.max(0, effectiveLimit - finalQuotaUsed)
      }), {
        status: 200,
        headers: addCorsHeaders({
          'Content-Type': 'application/json'
        }),
      });
    }
    const secret = getSignedUrlSecret(env);
    if (!secret) {
      return new Response(JSON.stringify({ success: false, error: '服务端未配置下载签名密钥。' }), {
        status: 500,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    const expiresIn = clampSignedUrlTtl(url.searchParams.get('expiresIn'), 300);
    const expires = Date.now() + expiresIn * 1000;
    const browserDeviceId = await readDeviceId(request, env);
    if (isOfficePreview && !isAdmin(user)) {
      // 在用户侧按真实设备与 IP 执行风控校验，避免后续微软预览服务器触发无 Cookie 跨号拦截
      const riskCheck = await checkDownloadRiskGuards(env, {
        request,
        userId: user.id,
        deviceId: browserDeviceId || 'no_cookie',
        requestedCount: 1
      });
      if (riskCheck.blocked) {
        return new Response(JSON.stringify({ success: false, error: riskCheck.error }), {
          status: 429,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
    }
    const deviceId = !isOfficePreview ? browserDeviceId : null;
    const tokenPayload = deviceId ? `${key}:${expires}:${user.id}:${deviceId}` : `${key}:${expires}:${user.id}`;
    const signature = await computeDownloadSignature(secret, tokenPayload);
    const customDomain = env.CDN_DOMAIN;
    const baseUrl = customDomain ? `https://${customDomain}` : new URL(request.url).origin;
    let previewUrl;
    if (isOfficePreview) {
      previewUrl = `${baseUrl}/api/download/o/${signature}/${expires}/${user.id}/${encodeURIComponent(key)}`;
    } else {
      const didParam = deviceId ? `&did=${encodeURIComponent(deviceId)}` : '';
      previewUrl = `${baseUrl}/api/download/${encodeURIComponent(key)}?token=${signature}&expires=${expires}&user=${user.id}${didParam}`;
      if (isInline) {
        previewUrl += '&inline=true';
      }
    }
    return new Response(JSON.stringify({ success: true, url: previewUrl }), {
      status: 200,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  } catch (error) {
    console.error(`为键 "${key}" 生成预览URL时出错:`, error);
    return new Response(JSON.stringify({ success: false, error: '生成预览URL失败。' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
}