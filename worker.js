import * as jwksMod from './functions/.well-known/jwks.json.js';
import * as openidConfigMod from './functions/.well-known/openid-configuration.js';
import { onRequest as apiMiddleware } from './functions/api/_middleware.js';
import * as adminLogsMod from './functions/api/admin-logs.js';
import * as adminManagementMod from './functions/api/admin-management.js';
import * as adminRiskMod from './functions/api/admin-risk.js';
import * as aiSearchMod from './functions/api/ai-search.js';
import * as announcementsMod from './functions/api/announcements.js';
import * as authMod from './functions/api/auth.js';
import * as avatarMod from './functions/api/avatar.js';
import * as batchDownloadMod from './functions/api/batch-download.js';
import * as downloadMod from './functions/api/download/[[path]].js';
import * as fileBoostsMod from './functions/api/file-boosts.js';
import * as filesMod from './functions/api/files.js';
import * as guestbookAiMod from './functions/api/guestbook-ai.js';
import * as guestbookMod from './functions/api/guestbook.js';
import * as maintenanceMod from './functions/api/maintenance.js';
import * as notificationsMod from './functions/api/notifications.js';
import * as oauthAdminMod from './functions/api/oauth-admin.js';
import * as oauthAuthorizeMod from './functions/api/oauth/authorize.js';
import * as oauthTokenMod from './functions/api/oauth/token.js';
import * as oauthUserinfoMod from './functions/api/oauth/userinfo.js';
import * as passkeyMod from './functions/api/passkey.js';
import * as pathRecommendMod from './functions/api/path-recommend.js';
import * as previewMod from './functions/api/preview.js';
import * as reindexMod from './functions/api/reindex.js';
import * as siteStatsMod from './functions/api/site-stats.js';
import * as syncMod from './functions/api/sync.js';
import * as todosMod from './functions/api/todos.js';
import * as tokensMod from './functions/api/tokens.js';
import * as uploadMod from './functions/api/upload.js';
import * as urlSafetyMod from './functions/api/url-safety.js';
import * as wsMod from './functions/api/ws.js';

const WELL_KNOWN_ROUTES = {
  '/.well-known/jwks.json': jwksMod,
  '/.well-known/openid-configuration': openidConfigMod,
};

const API_ROUTES = {
  '/api/admin-logs': adminLogsMod,
  '/api/admin-management': adminManagementMod,
  '/api/admin-risk': adminRiskMod,
  '/api/ai-search': aiSearchMod,
  '/api/announcements': announcementsMod,
  '/api/auth': authMod,
  '/api/avatar': avatarMod,
  '/api/batch-download': batchDownloadMod,
  '/api/file-boosts': fileBoostsMod,
  '/api/files': filesMod,
  '/api/guestbook-ai': guestbookAiMod,
  '/api/guestbook': guestbookMod,
  '/api/maintenance': maintenanceMod,
  '/api/notifications': notificationsMod,
  '/api/oauth-admin': oauthAdminMod,
  '/api/oauth/authorize': oauthAuthorizeMod,
  '/api/oauth/token': oauthTokenMod,
  '/api/oauth/userinfo': oauthUserinfoMod,
  '/api/passkey': passkeyMod,
  '/api/path-recommend': pathRecommendMod,
  '/api/preview': previewMod,
  '/api/reindex': reindexMod,
  '/api/site-stats': siteStatsMod,
  '/api/sync': syncMod,
  '/api/todos': todosMod,
  '/api/tokens': tokensMod,
  '/api/upload': uploadMod,
  '/api/url-safety': urlSafetyMod,
  '/api/ws': wsMod,
};

async function invokePagesModule(mod, context) {
  const method = context.request.method.toUpperCase();
  const methodMap = {
    GET: mod.onRequestGet,
    POST: mod.onRequestPost,
    PUT: mod.onRequestPut,
    DELETE: mod.onRequestDelete,
    PATCH: mod.onRequestPatch,
    HEAD: mod.onRequestHead || mod.onRequestGet,
    OPTIONS: mod.onRequestOptions,
  };
  const handler = methodMap[method] || mod.onRequest;
  if (typeof handler === 'function') {
    return handler(context);
  }
  return context.env.ASSETS.fetch(context.request);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    if (pathname.startsWith('/avatars/')) {
      const avatarKey = pathname.slice('/avatars/'.length);
      return avatarMod.serveAvatarImage(request, env, ctx, avatarKey);
    }

    if (pathname === '/api/ws') {
      const wsContext = {
        request,
        env,
        params: {},
        data: {},
        waitUntil: (promise) => ctx.waitUntil(promise),
        passThroughOnException: () => ctx.passThroughOnException(),
        next: () => invokePagesModule(wsMod, wsContext),
      };
      wsContext.next = () => invokePagesModule(wsMod, wsContext);
      return apiMiddleware(wsContext);
    }

    let effectiveRequest = request;
    const fwdHost = request.headers.get('X-Forwarded-Host');
    const proxySecret = request.headers.get('X-Proxy-Secret');
    if ((fwdHost === 'resource.haolishare.com' || fwdHost === 'resource.haoli.site') && proxySecret && env.PROXY_SECRET && proxySecret === env.PROXY_SECRET) {
      const rewrittenUrl = new URL(request.url);
      rewrittenUrl.hostname = fwdHost;
      effectiveRequest = new Request(rewrittenUrl.toString(), request);
    }

    const context = {
      request: effectiveRequest,
      env,
      params: {},
      data: {},
      waitUntil: (promise) => ctx.waitUntil(promise),
      passThroughOnException: () => ctx.passThroughOnException(),
      next: () => env.ASSETS.fetch(effectiveRequest),
    };

    const wkMod = WELL_KNOWN_ROUTES[pathname];
    if (wkMod) {
      return invokePagesModule(wkMod, context);
    }

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      let apiMod = API_ROUTES[pathname];
      if (!apiMod && (pathname === '/api/download' || pathname.startsWith('/api/download/'))) {
        const rest = url.pathname.slice('/api/download'.length);
        context.params = {
          path: rest.split('/').filter(Boolean),
        };
        apiMod = downloadMod;
      }

      context.next = async () => {
        if (apiMod) {
          return invokePagesModule(apiMod, context);
        }
        return env.ASSETS.fetch(effectiveRequest);
      };

      return apiMiddleware(context);
    }

    return env.ASSETS.fetch(effectiveRequest);
  },
};
