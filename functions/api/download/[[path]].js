import { verifyToken, requireJwtSecret, addCorsHeaders, getSignedUrlSecret, computeDownloadSignature, timingSafeEqualString, parseSignedUrlExpiry, getClientIp, readDeviceId, getBeijingToday, getEffectiveQuotaLimit, getQuotaExceededMessage, checkDownloadRiskGuards, tryInsertDownloadRecordIfNotRecent, broadcastDownloadEvent, isAdmin, isPatToken, getUserFromRequest, OFFICE_PREVIEW_DEVICE_ID } from '../../utils.js';
import { deriveDownloadTraceCode, appendPdfDownloadTrace, shouldTracePdfDownload } from '../../pdf-trace.js';
const INLINE_CONTENT_TYPES = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac',
};
const NORMAL_DEDUP_SECONDS = 30;
const OFFICE_PREVIEW_DEDUP_SECONDS = 300;
const CLAIM_CACHE_CLEANUP_THRESHOLD = 2000;
const _recentDownloadClaims = new Map();
const _inFlightDownloadClaims = new Map();

function cleanupRecentClaims(now) {
  if (_recentDownloadClaims.size < CLAIM_CACHE_CLEANUP_THRESHOLD) return;
  for (const [k, exp] of _recentDownloadClaims) {
    if (exp <= now) _recentDownloadClaims.delete(k);
  }
}

function getClientCacheControl(isSignedUrl, expires) {
  let clientCacheControl = 'private, max-age=300';
  if (isSignedUrl) {
    let cacheMaxAge = 300;
    if (expires) {
      const remainingMs = expires - Date.now();
      if (remainingMs > 0) {
        cacheMaxAge = Math.min(Math.floor(remainingMs / 1000), 3600);
      }
    }
    clientCacheControl = `public, max-age=${cacheMaxAge}`;
  }
  return clientCacheControl;
}

function parseByteRange(rangeHeader, fileSize) {
  const suffixMatch = rangeHeader.match(/^bytes=-(\d+)$/);
  const rangeMatch = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
  let start, end;
  if (suffixMatch) {
    const suffixLength = parseInt(suffixMatch[1], 10);
    start = Math.max(0, fileSize - suffixLength);
    end = fileSize - 1;
  } else if (rangeMatch) {
    start = rangeMatch[1] ? parseInt(rangeMatch[1], 10) : 0;
    end = rangeMatch[2] ? parseInt(rangeMatch[2], 10) : fileSize - 1;
  } else {
    return { valid: false, status: 416 };
  }
  if (start >= fileSize || end >= fileSize || start > end) {
    return { valid: false, status: 416, unsatisfied: true };
  }
  return { valid: true, start, end };
}

function applyCommonFileHeaders(headers, { key, filename, isInline, cacheControl }) {
  if (isInline) {
    const ext = key.split('.').pop().toLowerCase();
    if (INLINE_CONTENT_TYPES[ext]) {
      headers.set('Content-Type', INLINE_CONTENT_TYPES[ext]);
    }
  }
  headers.set('Accept-Ranges', 'bytes');
  if (isInline) {
    headers.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(filename)}`);
  } else {
    headers.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
  }
  if (cacheControl) {
    headers.set('Cache-Control', cacheControl);
  }
  const corsHeaders = addCorsHeaders();
  for (const [k, v] of Object.entries(corsHeaders)) {
    headers.set(k, v);
  }
}

async function serveHeadResponse(env, { key, filename, isInline, isSignedUrl, expires, rangeHeader }) {
  const object = await env.R2_bucket.head(key);
  if (object === null) {
    return new Response(null, {
      status: 404,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
  const headers = new Headers();
  if (typeof object.writeHttpMetadata === 'function') {
    object.writeHttpMetadata(headers);
  }
  if (object.httpEtag) {
    headers.set('etag', object.httpEtag);
  }
  if (rangeHeader) {
    const fileSize = object.size;
    const parsed = parseByteRange(rangeHeader, fileSize);
    if (!parsed.valid) {
      const headers416 = new Headers(addCorsHeaders());
      if (parsed.unsatisfied) {
        headers416.set('Content-Range', `bytes */${fileSize}`);
      }
      return new Response(null, { status: 416, headers: headers416 });
    }
    const ext = key.split('.').pop().toLowerCase();
    const rangeCacheControl = isInline && INLINE_CONTENT_TYPES[ext] ? 'private, max-age=86400' : 'no-store';
    applyCommonFileHeaders(headers, { key, filename, isInline, cacheControl: rangeCacheControl });
    headers.set('Content-Range', `bytes ${parsed.start}-${parsed.end}/${fileSize}`);
    headers.set('Content-Length', String(parsed.end - parsed.start + 1));
    return new Response(null, { status: 206, headers });
  }
  applyCommonFileHeaders(headers, {
    key,
    filename,
    isInline,
    cacheControl: getClientCacheControl(isSignedUrl, expires)
  });
  if (typeof object.size === 'number') {
    headers.set('Content-Length', String(object.size));
  }
  return new Response(null, { status: 200, headers });
}

async function recordAndGuardDownload(context, { user, key, fileSize, effectiveDeviceId, isOfficeSignedPath, isBatchPrepaid = false, signature }) {
  const { request, env } = context;
  const dedupeWindowSeconds = isOfficeSignedPath ? OFFICE_PREVIEW_DEDUP_SECONDS : NORMAL_DEDUP_SECONDS;
  const dedupeWindowMs = dedupeWindowSeconds * 1000;
  // Office 在线预览会由微软服务在数分钟内多次探测与拉取同一文件，使用更长窗口并与普通下载键隔离
  const claimKey = isOfficeSignedPath ? `o:${user.id}:${key}` : `d:${user.id}:${key}`;
  const now = Date.now();
  cleanupRecentClaims(now);

  const existingInFlight = _inFlightDownloadClaims.get(claimKey);
  if (existingInFlight) {
    const claimed = await existingInFlight;
    if (claimed) {
      return { allowed: true };
    }
  }

  const cachedExpiry = _recentDownloadClaims.get(claimKey);
  if (cachedExpiry && cachedExpiry > Date.now()) {
    return { allowed: true };
  }

  let resolveInFlight;
  const inFlightPromise = new Promise((resolve) => {
    resolveInFlight = resolve;
  });
  _inFlightDownloadClaims.set(claimKey, inFlightPromise);

  let claimedSuccess = false;
  try {
    const windowModifier = `-${dedupeWindowSeconds} seconds`;
    const recentDuplicate = await env.DB.prepare(
      `SELECT id FROM downloads
         WHERE user_id = ? AND file_key = ?
           AND downloaded_at > DATETIME('now', ?)
         LIMIT 1`
    ).bind(user.id, key, windowModifier).first();

    if (recentDuplicate) {
      _recentDownloadClaims.set(claimKey, Date.now() + dedupeWindowMs);
      claimedSuccess = true;
      return { allowed: true };
    }

    const hasUnlimitedQuota = isAdmin(user) || Boolean(user._auth?.unlimited_quota);
    if (!hasUnlimitedQuota) {
      if (!isOfficeSignedPath) {
        const riskCheck = await checkDownloadRiskGuards(env, {
          request,
          userId: user.id,
          deviceId: effectiveDeviceId,
          requestedCount: isBatchPrepaid ? 0 : 1
        });
        if (riskCheck.blocked) {
          return { allowed: false, status: 429, error: riskCheck.error };
        }
      }
      if (!isBatchPrepaid) {
        const today = getBeijingToday();
        const effectiveLimit = getEffectiveQuotaLimit(user);
        let quotaUpdated = false;
        if (user.last_download_date !== today) {
          await env.DB.prepare('UPDATE users SET quota_used = 1, last_download_date = ? WHERE id = ?').bind(today, user.id).run();
          quotaUpdated = true;
        } else {
          const result = await env.DB.prepare('UPDATE users SET quota_used = quota_used + 1 WHERE id = ? AND quota_used < ?').bind(user.id, effectiveLimit).run();
          if (result.success && result.meta.changes > 0) {
            quotaUpdated = true;
          }
        }
        if (!quotaUpdated) {
          return { allowed: false, status: 403, error: getQuotaExceededMessage(user) };
        }
      }
    }

    const ip = getClientIp(request, env, 'unknown');
    let inserted = false;
    try {
      inserted = await tryInsertDownloadRecordIfNotRecent(env, {
        userId: user.id,
        fileKey: key,
        ip,
        size: fileSize,
        deviceId: effectiveDeviceId,
        windowSeconds: dedupeWindowSeconds
      });
    } catch (e) {
      console.error('写入下载记录失败:', e);
    }

    _recentDownloadClaims.set(claimKey, Date.now() + dedupeWindowMs);
    claimedSuccess = true;

    if (inserted) {
      const filename = key.split('/').pop();
      const dedupeKey = isOfficeSignedPath && signature ? `office:${signature}` : `dl:${user.id}:${key}`;
      context.waitUntil((async () => {
        try {
          await env.DB.prepare('UPDATE files SET downloads = downloads + 1 WHERE key = ?').bind(key).run();
          await broadcastDownloadEvent(env, {
            filename,
            dedupeKey,
            dedupeTtlMs: dedupeWindowMs
          });
        } catch (e) {
          console.error('更新统计信息时出错:', e);
        }
      })());
    }

    return { allowed: true };
  } finally {
    if (_inFlightDownloadClaims.get(claimKey) === inFlightPromise) {
      _inFlightDownloadClaims.delete(claimKey);
    }
    resolveInFlight(claimedSuccess);
  }
}

export async function onRequest(context) {
  const { request, env, params } = context;
  const path = params.path;
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: addCorsHeaders() });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ success: false, error: '方法不允许' }), {
      status: 405,
      headers: addCorsHeaders({ 'Content-Type': 'application/json', 'Allow': 'GET, HEAD, OPTIONS' }),
    });
  }
  const isHeadRequest = request.method === 'HEAD';
  const url = new URL(request.url);
  let key;
  let isSignedUrl = false;
  let isOfficeSignedPath = false;
  let downloadUserId = null;
  let signature, expires;
  if (Array.isArray(path) && path.length >= 5 && path[0] === 'o') {
    const potentialExpires = parseInt(path[2]);
    if (!isNaN(potentialExpires) && potentialExpires > 1577836800000) {
      signature = path[1];
      expires = potentialExpires;
      const userIdParam = path[3];
      url.searchParams.set('user', userIdParam);
      const keySegments = path.slice(4);
      key = decodeURIComponent(keySegments.join('/'));
      isSignedUrl = true;
      isOfficeSignedPath = true;
    }
  }
  if (!isSignedUrl && Array.isArray(path) && path.length >= 3) {
    const potentialExpires = parseInt(path[1]);
    if (!isNaN(potentialExpires) && potentialExpires > 1577836800000) {
      signature = path[0];
      expires = potentialExpires;
      const keySegments = path.slice(2);
      key = decodeURIComponent(keySegments.join('/'));
      isSignedUrl = true;
    }
  }
  if (!isSignedUrl) {
    const queryToken = url.searchParams.get('token');
    const queryExpires = url.searchParams.get('expires');
    if (queryToken && queryExpires) {
      signature = queryToken;
      expires = parseInt(queryExpires);
      if (Array.isArray(path)) {
        key = decodeURIComponent(path.join('/'));
      } else {
        key = decodeURIComponent(path);
      }
      isSignedUrl = true;
    }
  }
  if (isSignedUrl) {
    const secret = getSignedUrlSecret(env);
    if (!secret) {
      return new Response(JSON.stringify({ success: false, error: '服务端未配置下载签名密钥。' }), { status: 500, headers: addCorsHeaders() });
    }
    const expiresNum = parseSignedUrlExpiry(expires);
    if (expiresNum === null) {
      return new Response(JSON.stringify({ success: false, error: '链接参数无效。' }), { status: 400, headers: addCorsHeaders() });
    }
    expires = expiresNum;
    const userId = url.searchParams.get('user');
    const signedDid = url.searchParams.get('did') || '';
    const isBatchPrepaid = !isOfficeSignedPath && Boolean(userId) && url.searchParams.get('mode') === 'batch';
    let tokenPayload;
    if (userId && signedDid) {
      tokenPayload = `${key}:${expires}:${userId}:${signedDid}`;
    } else if (userId) {
      tokenPayload = `${key}:${expires}:${userId}`;
    } else {
      tokenPayload = `${key}:${expires}`;
    }
    if (isBatchPrepaid) {
      tokenPayload = `${tokenPayload}:batch`;
    }
    const expectedSignature = await computeDownloadSignature(secret, tokenPayload);
    if (!timingSafeEqualString(signature, expectedSignature)) {
      return new Response(JSON.stringify({ success: false, error: '签名无效。' }), { status: 403, headers: addCorsHeaders() });
    }
    if (Date.now() > expires) {
      return new Response(JSON.stringify({ success: false, error: '链接已过期。' }), { status: 410, headers: addCorsHeaders() });
    }
    if (userId) {
      const cookieDid = isOfficeSignedPath ? null : (await readDeviceId(request, env));
      if (signedDid && cookieDid && signedDid !== cookieDid) {
        return new Response(JSON.stringify({ success: false, error: '下载链接与当前设备不匹配，请重新获取。' }), { status: 403, headers: addCorsHeaders() });
      }
      const effectiveDeviceId = isOfficeSignedPath ? OFFICE_PREVIEW_DEVICE_ID : (cookieDid || signedDid || 'no_cookie');
      const user = await env.DB.prepare('SELECT id, role, is_banned, school_id, created_at, quota_limit, quota_used, last_download_date FROM users WHERE id = ?').bind(userId).first();
      if (!user) {
        return new Response(JSON.stringify({ success: false, error: '用户未找到。' }), { status: 401, headers: addCorsHeaders() });
      }
      if (user.is_banned) {
        return new Response(JSON.stringify({ success: false, error: '你的账号已被封禁，无法下载文件。' }), { status: 403, headers: addCorsHeaders() });
      }
      downloadUserId = user.id ?? userId;
      if (!isHeadRequest) {
        const fileInfo = await env.DB.prepare('SELECT size FROM files WHERE key = ?').bind(key).first();
        const fileSize = fileInfo ? fileInfo.size : 0;
        const guardResult = await recordAndGuardDownload(context, {
          user,
          key,
          fileSize,
          effectiveDeviceId,
          isOfficeSignedPath,
          isBatchPrepaid,
          signature
        });
        if (!guardResult.allowed) {
          return new Response(JSON.stringify({ success: false, error: guardResult.error }), {
            status: guardResult.status,
            headers: addCorsHeaders()
          });
        }
      }
    }
  } else {
    let token = null;
    const authHeader = request.headers.get('Authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7);
    } else {
      token = url.searchParams.get('token');
    }
    if (!token) {
      return new Response(JSON.stringify({ success: false, error: '未授权：缺少令牌。' }), { status: 401, headers: addCorsHeaders() });
    }
    let user = null;
    if (isPatToken(token)) {
      user = await getUserFromRequest(request, env, {
        allowPat: true,
        requiredScope: 'download',
        allowQueryToken: true,
        allowBanned: true,
        waitUntil: context.waitUntil
      });
      if (!user) {
        return new Response(JSON.stringify({ success: false, error: '未授权：个人访问令牌无效、已过期或缺少下载权限。' }), { status: 401, headers: addCorsHeaders() });
      }
    } else {
      const userPayload = await verifyToken(token, requireJwtSecret(env));
      if (!userPayload) {
        return new Response(JSON.stringify({ success: false, error: '未授权：令牌无效。' }), { status: 401, headers: addCorsHeaders() });
      }
      user = await env.DB.prepare('SELECT id, role, is_banned, school_id, created_at, quota_limit, quota_used, last_download_date FROM users WHERE id = ?').bind(userPayload.id).first();
      if (!user) {
        return new Response(JSON.stringify({ success: false, error: '用户未找到。' }), { status: 401, headers: addCorsHeaders() });
      }
    }
    if (user.is_banned) {
      return new Response(JSON.stringify({ success: false, error: '你的账号已被封禁，无法下载文件。' }), { status: 403, headers: addCorsHeaders() });
    }
    downloadUserId = user.id;
    const effectiveDeviceId = (await readDeviceId(request, env)) || 'no_cookie';
    if (Array.isArray(path)) {
      key = decodeURIComponent(path.join('/'));
    } else {
      key = decodeURIComponent(path);
    }
    if (!key) {
      return new Response(JSON.stringify({ success: false, error: '文件路径无效' }), { status: 400, headers: addCorsHeaders() });
    }
    const fileInfo = await env.DB.prepare('SELECT size FROM files WHERE key = ?').bind(key).first();
    if (!fileInfo) {
      return new Response(JSON.stringify({ success: false, error: '索引中未找到文件。' }), { status: 404, headers: addCorsHeaders() });
    }
    if (!isHeadRequest) {
      const guardResult = await recordAndGuardDownload(context, {
        user,
        key,
        fileSize: fileInfo.size,
        effectiveDeviceId,
        isOfficeSignedPath: false,
        signature: null
      });
      if (!guardResult.allowed) {
        return new Response(JSON.stringify({ success: false, error: guardResult.error }), {
          status: guardResult.status,
          headers: addCorsHeaders()
        });
      }
    }
  }
  try {
    const isInline = url.searchParams.get('inline') === 'true';
    const filename = key.split('/').pop();
    const rangeHeader = request.headers.get('Range');
    if (isHeadRequest) {
      return await serveHeadResponse(env, { key, filename, isInline, isSignedUrl, expires, rangeHeader });
    }
    if (rangeHeader) {
      const object = await env.R2_bucket.head(key);
      if (object === null) {
        return new Response(JSON.stringify({ success: false, error: '存储中未找到文件。' }), {
          status: 404,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      const fileSize = object.size;
      const parsed = parseByteRange(rangeHeader, fileSize);
      if (!parsed.valid) {
        if (parsed.unsatisfied) {
          const headers416 = new Headers(addCorsHeaders());
          headers416.set('Content-Range', `bytes */${fileSize}`);
          return new Response(null, { status: 416, headers: headers416 });
        }
        return new Response(JSON.stringify({ success: false, error: '无效的 Range 请求。' }), {
          status: 416,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      const { start, end } = parsed;
      const rangeR2 = { offset: start, length: end - start + 1 };
      const rangeObject = await env.R2_bucket.get(key, { range: rangeR2 });
      if (rangeObject === null) {
        return new Response(JSON.stringify({ success: false, error: '存储中未找到文件。' }), {
          status: 404,
          headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
      }
      const headers = new Headers();
      rangeObject.writeHttpMetadata(headers);
      const ext = key.split('.').pop().toLowerCase();
      const rangeCacheControl = isInline && INLINE_CONTENT_TYPES[ext] ? 'private, max-age=86400' : 'no-store';
      applyCommonFileHeaders(headers, { key, filename, isInline, cacheControl: rangeCacheControl });
      headers.set('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      headers.set('Content-Length', String(end - start + 1));
      return new Response(rangeObject.body, { status: 206, headers });
    }
    const traceSecret = (env && typeof env.TRACE_SECRET === 'string' && env.TRACE_SECRET.length >= 16)
      ? env.TRACE_SECRET
      : getSignedUrlSecret(env);
    const buildTracedResponse = async (rawBody, baseHeaders, status) => {
      const rawBytes = new Uint8Array(await new Response(rawBody).arrayBuffer());
      let outputBytes = rawBytes;
      let wasTraced = false;
      try {
        const traceCode = await deriveDownloadTraceCode(traceSecret, downloadUserId, key);
        if (traceCode) {
          const traced = appendPdfDownloadTrace(rawBytes, traceCode);
          if (traced && traced !== rawBytes) {
            outputBytes = traced;
            wasTraced = true;
          }
        }
      } catch (e) {
        console.error(`为文件 "${key}" 注入下载追踪码失败，回退原文件:`, e);
      }
      const outHeaders = new Headers(baseHeaders);
      applyCommonFileHeaders(outHeaders, {
        key,
        filename,
        isInline,
        cacheControl: wasTraced ? 'private, no-store' : clientCacheControl
      });
      if (wasTraced) {
        outHeaders.delete('etag');
        outHeaders.set('Content-Length', String(outputBytes.byteLength));
      }
      return new Response(outputBytes, { status, headers: outHeaders });
    };
    const cache = caches.default;
    const cacheKeyUrl = new URL(`https://whut-resource-r2-cache.internal/file/${encodeURIComponent(key)}${isInline ? '?inline=1' : ''}`);
    const cacheKey = new Request(cacheKeyUrl.toString(), {
      method: 'GET',
    });
    const clientCacheControl = getClientCacheControl(isSignedUrl, expires);
    let cachedResponse = await cache.match(cacheKey);
    if (cachedResponse) {
      const responseHeaders = new Headers(cachedResponse.headers);
      const cachedLen = Number(responseHeaders.get('Content-Length'));
      const knownLen = Number.isFinite(cachedLen) && cachedLen > 0 ? cachedLen : undefined;
      if (
        cachedResponse.body &&
        traceSecret &&
        shouldTracePdfDownload({
          key,
          isHeadRequest,
          isInline,
          rangeHeader,
          isOfficeSignedPath,
          userId: downloadUserId,
          contentLength: knownLen
        })
      ) {
        return await buildTracedResponse(cachedResponse.body, responseHeaders, cachedResponse.status);
      }
      applyCommonFileHeaders(responseHeaders, { key, filename, isInline, cacheControl: clientCacheControl });
      return new Response(cachedResponse.body, {
        status: cachedResponse.status,
        headers: responseHeaders,
      });
    }
    const object = await env.R2_bucket.get(key);
    if (object === null) {
      return new Response(JSON.stringify({ success: false, error: '存储中未找到文件。' }), {
        status: 404,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
      });
    }
    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set('etag', object.httpEtag);
    if (typeof object.size === 'number') {
      headers.set('Content-Length', String(object.size));
    }
    applyCommonFileHeaders(headers, { key, filename, isInline, cacheControl: clientCacheControl });
    const [clientStream, cacheStream] = object.body ? object.body.tee() : [null, null];
    if (cacheStream) {
      const edgeHeaders = new Headers(headers);
      edgeHeaders.set('Cache-Control', 'public, max-age=3600');
      const edgeResponse = new Response(cacheStream, { headers: edgeHeaders });
      context.waitUntil(cache.put(cacheKey, edgeResponse).catch(() => {}));
    }
    if (
      clientStream &&
      traceSecret &&
      shouldTracePdfDownload({
        key,
        isHeadRequest,
        isInline,
        rangeHeader,
        isOfficeSignedPath,
        userId: downloadUserId,
        contentLength: typeof object.size === 'number' ? object.size : undefined
      })
    ) {
      return await buildTracedResponse(clientStream, headers, 200);
    }
    return new Response(clientStream, {
      headers,
    });
  } catch (error) {
    console.error(`提供文件 "${key}" 时出错:`, error);
    return new Response(JSON.stringify({ success: false, error: '内部服务器错误' }), {
      status: 500,
      headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
  }
}
