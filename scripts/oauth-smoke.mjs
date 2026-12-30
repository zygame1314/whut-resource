import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as tokenMod from '../functions/api/oauth/token.js';
import * as userinfoMod from '../functions/api/oauth/userinfo.js';
import * as oauthAdminMod from '../functions/api/oauth-admin.js';
import * as adminMgmtMod from '../functions/api/admin-management.js';
import * as adminRiskMod from '../functions/api/admin-risk.js';
import { hashPassword, signToken } from '../functions/utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function createMockDb(initial = {}) {
  const state = {
    users: (initial.users || []).map(u => ({ ...u })),
    oauth_clients: (initial.oauth_clients || []).map(c => ({ ...c })),
    oauth_authorization_codes: (initial.oauth_authorization_codes || []).map(c => ({ ...c })),
    oauth_access_tokens: (initial.oauth_access_tokens || []).map(t => ({ ...t })),
    oauth_authorizations: (initial.oauth_authorizations || []).map(a => ({ ...a })),
    admin_logs: [],
  };

  function prepare(sql) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    return {
      bind(...args) {
        return {
          async first() {
            if (/^SELECT \* FROM oauth_authorization_codes WHERE code = \?$/i.test(normalized)) {
              const row = state.oauth_authorization_codes.find(c => c.code === args[0]);
              return row ? { ...row } : null;
            }
            if (/^SELECT \* FROM oauth_clients WHERE client_id = \?$/i.test(normalized)) {
              const row = state.oauth_clients.find(c => c.client_id === args[0]);
              return row ? { ...row } : null;
            }
            if (/^SELECT client_id, client_name, redirect_uris, description, logo_url, is_active FROM oauth_clients WHERE client_id = \?$/i.test(normalized)) {
              const row = state.oauth_clients.find(c => c.client_id === args[0]);
              if (!row) return null;
              return {
                client_id: row.client_id,
                client_name: row.client_name,
                redirect_uris: row.redirect_uris,
                description: row.description,
                logo_url: row.logo_url,
                is_active: row.is_active,
              };
            }
            if (/^SELECT \* FROM oauth_access_tokens WHERE access_token = \?$/i.test(normalized)) {
              const row = state.oauth_access_tokens.find(t => t.access_token === args[0]);
              return row ? { ...row } : null;
            }
            if (/^SELECT .* FROM users WHERE id = \?$/i.test(normalized)) {
              const row = state.users.find(u => u.id === args[0]);
              if (!row) return null;
              if (normalized.startsWith('SELECT *')) return { ...row };
              const cols = normalized.match(/^SELECT (.+) FROM users/i)[1].split(',').map(s => s.trim());
              const picked = {};
              for (const col of cols) picked[col] = row[col];
              return picked;
            }
            return null;
          },
          async all() {
            if (/^SELECT id, email, nickname, role, is_banned FROM users WHERE id IN \(/i.test(normalized)) {
              const idSet = new Set(args);
              return { results: state.users.filter(u => idSet.has(u.id)).map(u => ({ ...u })) };
            }
            return { results: [] };
          },
          async run() {
            if (/^DELETE FROM oauth_authorization_codes WHERE code = \?$/i.test(normalized)) {
              const before = state.oauth_authorization_codes.length;
              state.oauth_authorization_codes = state.oauth_authorization_codes.filter(c => c.code !== args[0]);
              return { success: true, meta: { changes: before - state.oauth_authorization_codes.length } };
            }
            if (/^DELETE FROM oauth_authorization_codes WHERE user_id = \?$/i.test(normalized)) {
              const before = state.oauth_authorization_codes.length;
              state.oauth_authorization_codes = state.oauth_authorization_codes.filter(c => c.user_id !== args[0]);
              return { success: true, meta: { changes: before - state.oauth_authorization_codes.length } };
            }
            if (/^DELETE FROM oauth_authorization_codes WHERE user_id IN \(/i.test(normalized)) {
              const idSet = new Set(args);
              const before = state.oauth_authorization_codes.length;
              state.oauth_authorization_codes = state.oauth_authorization_codes.filter(c => !idSet.has(c.user_id));
              return { success: true, meta: { changes: before - state.oauth_authorization_codes.length } };
            }
            if (/^DELETE FROM oauth_access_tokens WHERE access_token = \?$/i.test(normalized)) {
              const before = state.oauth_access_tokens.length;
              state.oauth_access_tokens = state.oauth_access_tokens.filter(t => t.access_token !== args[0]);
              return { success: true, meta: { changes: before - state.oauth_access_tokens.length } };
            }
            if (/^DELETE FROM oauth_access_tokens WHERE user_id = \?$/i.test(normalized)) {
              const before = state.oauth_access_tokens.length;
              state.oauth_access_tokens = state.oauth_access_tokens.filter(t => t.user_id !== args[0]);
              return { success: true, meta: { changes: before - state.oauth_access_tokens.length } };
            }
            if (/^DELETE FROM oauth_access_tokens WHERE user_id IN \(/i.test(normalized)) {
              const idSet = new Set(args);
              const before = state.oauth_access_tokens.length;
              state.oauth_access_tokens = state.oauth_access_tokens.filter(t => !idSet.has(t.user_id));
              return { success: true, meta: { changes: before - state.oauth_access_tokens.length } };
            }
            if (/^INSERT INTO oauth_access_tokens /i.test(normalized)) {
              state.oauth_access_tokens.push({
                access_token: args[0],
                client_id: args[1],
                user_id: args[2],
                scope: args[3],
                expires_at: args[4],
              });
              return { success: true, meta: { changes: 1 } };
            }
            if (/^INSERT INTO oauth_clients /i.test(normalized)) {
              state.oauth_clients.push({
                id: state.oauth_clients.length + 1,
                client_id: args[0],
                client_secret_hash: args[1],
                client_name: args[2],
                redirect_uris: args[3],
                description: args[4],
                logo_url: args[5],
                is_active: 1,
                created_by: args[6],
              });
              return { success: true, meta: { changes: 1 } };
            }
            if (/^UPDATE oauth_clients SET /i.test(normalized)) {
              const clientId = args[args.length - 1];
              const row = state.oauth_clients.find(c => c.client_id === clientId);
              if (!row) return { success: true, meta: { changes: 0 } };
              const setClause = normalized.match(/^UPDATE oauth_clients SET (.+) WHERE client_id = \?$/i)[1];
              const fields = setClause.split(',').map(s => s.split('=')[0].trim());
              fields.forEach((field, idx) => {
                row[field] = args[idx];
              });
              return { success: true, meta: { changes: 1 } };
            }
            if (/^UPDATE users SET is_banned = TRUE WHERE id = \?$/i.test(normalized)) {
              let changes = 0;
              for (const u of state.users) {
                if (u.id === args[0]) {
                  u.is_banned = 1;
                  changes += 1;
                }
              }
              return { success: true, meta: { changes } };
            }
            if (/^UPDATE users SET is_banned = TRUE WHERE id IN \(/i.test(normalized)) {
              const idSet = new Set(args);
              let changes = 0;
              for (const u of state.users) {
                if (idSet.has(u.id)) {
                  u.is_banned = 1;
                  changes += 1;
                }
              }
              return { success: true, meta: { changes } };
            }
            if (/^UPDATE oauth_authorizations /i.test(normalized)) {
              return { success: true, meta: { changes: 0 } };
            }
            if (/^INSERT INTO admin_logs /i.test(normalized)) {
              state.admin_logs.push(args);
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }
        };
      },
      async run() {
        return { success: true, meta: { changes: 0 } };
      }
    };
  }

  return { DB: { prepare }, state };
}

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
  } catch (error) {
    failures.push({ name, message: error.stack || error.message });
  }
}

const SALT = 'test-salt';
const JWT_SECRET = 'test-jwt-secret-key-at-least-32-chars!!';
const { privateKey: JWT_PRIVATE_KEY } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const CLIENT_SECRET = 'super-secret-client-value';
const CLIENT_SECRET_HASH = await hashPassword(CLIENT_SECRET, SALT);
const FUTURE_ISO = new Date(Date.now() + 10 * 60 * 1000).toISOString();

await test('并发 /api/oauth/token 请求同一授权码最多只签发 1 个令牌', async () => {
  const { DB, state } = createMockDb({
    users: [{ id: 1, email: 'u1@whut.edu.cn', nickname: 'Alice', role: 'user', school_id: '2023001', is_banned: 0 }],
    oauth_clients: [{ client_id: 'whut_app1', client_secret_hash: CLIENT_SECRET_HASH, client_name: 'App1', redirect_uris: 'https://app.example.com/cb', is_active: 1 }],
    oauth_authorization_codes: [{
      code: 'one-time-code-123',
      client_id: 'whut_app1',
      user_id: 1,
      redirect_uri: 'https://app.example.com/cb',
      scope: 'openid profile email',
      code_challenge: null,
      code_challenge_method: null,
      expires_at: FUTURE_ISO,
    }],
  });
  const env = { DB, SALT, JWT_SECRET, JWT_PRIVATE_KEY };
  const makeReq = () => new Request('https://whut.example.com/api/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code: 'one-time-code-123',
      redirect_uri: 'https://app.example.com/cb',
      client_id: 'whut_app1',
      client_secret: CLIENT_SECRET,
    }),
  });

  const [res1, res2] = await Promise.all([
    tokenMod.onRequestPost({ request: makeReq(), env }),
    tokenMod.onRequestPost({ request: makeReq(), env }),
  ]);

  const statuses = [res1.status, res2.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [200, 400]);
  const failedBody = res1.status === 400 ? await res1.json() : await res2.json();
  assert.equal(failedBody.error, 'invalid_grant');
  assert.equal(state.oauth_access_tokens.length, 1);
  assert.equal(state.oauth_authorization_codes.length, 0);
});

await test('错误 client_secret / redirect_uri / PKCE 不会提前消耗有效授权码', async () => {
  const { DB, state } = createMockDb({
    users: [{ id: 1, email: 'u1@whut.edu.cn', nickname: 'Alice', role: 'user', school_id: '2023001', is_banned: 0 }],
    oauth_clients: [{ client_id: 'whut_app1', client_secret_hash: CLIENT_SECRET_HASH, client_name: 'App1', redirect_uris: 'https://app.example.com/cb', is_active: 1 }],
    oauth_authorization_codes: [{
      code: 'valid-code-pkce',
      client_id: 'whut_app1',
      user_id: 1,
      redirect_uri: 'https://app.example.com/cb',
      scope: 'openid',
      code_challenge: 'plain-challenge',
      code_challenge_method: 'plain',
      expires_at: FUTURE_ISO,
    }],
  });
  const env = { DB, SALT, JWT_SECRET, JWT_PRIVATE_KEY };
  const post = (body) => tokenMod.onRequestPost({
    request: new Request('https://whut.example.com/api/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    env,
  });

  const badSecret = await post({
    grant_type: 'authorization_code',
    code: 'valid-code-pkce',
    redirect_uri: 'https://app.example.com/cb',
    client_id: 'whut_app1',
    client_secret: 'wrong-secret',
    code_verifier: 'plain-challenge',
  });
  assert.equal(badSecret.status, 401);
  assert.equal(state.oauth_authorization_codes.length, 1);

  const badPkce = await post({
    grant_type: 'authorization_code',
    code: 'valid-code-pkce',
    redirect_uri: 'https://app.example.com/cb',
    client_id: 'whut_app1',
    client_secret: CLIENT_SECRET,
    code_verifier: 'wrong-verifier',
  });
  assert.equal(badPkce.status, 400);
  assert.equal(state.oauth_authorization_codes.length, 1);

  const ok = await post({
    grant_type: 'authorization_code',
    code: 'valid-code-pkce',
    redirect_uri: 'https://app.example.com/cb',
    client_id: 'whut_app1',
    client_secret: CLIENT_SECRET,
    code_verifier: 'plain-challenge',
  });
  assert.equal(ok.status, 200);
  assert.equal(state.oauth_access_tokens.length, 1);
  assert.equal(state.oauth_authorization_codes.length, 0);
});

await test('封禁用户调用 /api/oauth/token 返回 400 invalid_grant 且不签发令牌', async () => {
  const { DB, state } = createMockDb({
    users: [{ id: 2, email: 'banned@whut.edu.cn', nickname: 'Banned', role: 'user', school_id: '2023002', is_banned: 1 }],
    oauth_clients: [{ client_id: 'whut_app1', client_secret_hash: CLIENT_SECRET_HASH, client_name: 'App1', redirect_uris: 'https://app.example.com/cb', is_active: 1 }],
    oauth_authorization_codes: [{
      code: 'banned-user-code',
      client_id: 'whut_app1',
      user_id: 2,
      redirect_uri: 'https://app.example.com/cb',
      scope: 'openid profile email',
      code_challenge: null,
      code_challenge_method: null,
      expires_at: FUTURE_ISO,
    }],
  });
  const env = { DB, SALT, JWT_SECRET };
  const res = await tokenMod.onRequestPost({
    request: new Request('https://whut.example.com/api/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code: 'banned-user-code',
        redirect_uri: 'https://app.example.com/cb',
        client_id: 'whut_app1',
        client_secret: CLIENT_SECRET,
      }),
    }),
    env,
  });

  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error, 'invalid_grant');
  assert.equal(state.oauth_access_tokens.length, 0);
  assert.equal(state.oauth_authorization_codes.length, 0);
});

await test('封禁用户调用 /api/oauth/userinfo 返回 401 invalid_token，正常用户返回 200', async () => {
  const { DB } = createMockDb({
    users: [
      { id: 1, email: 'ok@whut.edu.cn', nickname: 'OK', role: 'user', school_id: '2023001', avatar_key: null, is_banned: 0 },
      { id: 2, email: 'banned@whut.edu.cn', nickname: 'Banned', role: 'user', school_id: '2023002', avatar_key: null, is_banned: 1 },
    ],
    oauth_access_tokens: [
      { access_token: 'tok-ok', client_id: 'whut_app1', user_id: 1, scope: 'openid profile email', expires_at: FUTURE_ISO },
      { access_token: 'tok-banned', client_id: 'whut_app1', user_id: 2, scope: 'openid profile email', expires_at: FUTURE_ISO },
    ],
  });
  const env = { DB, SALT, JWT_SECRET };

  const bannedRes = await userinfoMod.onRequestGet({
    request: new Request('https://whut.example.com/api/oauth/userinfo', {
      headers: { Authorization: 'Bearer tok-banned' },
    }),
    env,
  });
  assert.equal(bannedRes.status, 401);
  assert.equal((await bannedRes.json()).error, 'invalid_token');

  const okRes = await userinfoMod.onRequestGet({
    request: new Request('https://whut.example.com/api/oauth/userinfo', {
      headers: { Authorization: 'Bearer tok-ok' },
    }),
    env,
  });
  assert.equal(okRes.status, 200);
  const claims = await okRes.json();
  assert.equal(claims.sub, '1');
  assert.equal(claims.email, 'ok@whut.edu.cn');
});

await test('管理员封禁用户时同步清理其 OAuth 令牌与授权码', async () => {
  const { DB, state } = createMockDb({
    users: [
      { id: 100, email: 'sa@whut.edu.cn', nickname: 'Super', role: 'super_admin', is_banned: 0 },
      { id: 201, email: 'u1@whut.edu.cn', nickname: 'U1', role: 'user', is_banned: 0 },
      { id: 202, email: 'u2@whut.edu.cn', nickname: 'U2', role: 'user', is_banned: 0 },
    ],
    oauth_access_tokens: [
      { access_token: 't1', client_id: 'c1', user_id: 201, scope: 'openid', expires_at: FUTURE_ISO },
      { access_token: 't2', client_id: 'c1', user_id: 202, scope: 'openid', expires_at: FUTURE_ISO },
    ],
    oauth_authorization_codes: [
      { code: 'c1', client_id: 'c1', user_id: 201, redirect_uri: 'https://a.test/cb', scope: 'openid', expires_at: FUTURE_ISO },
      { code: 'c2', client_id: 'c1', user_id: 202, redirect_uri: 'https://a.test/cb', scope: 'openid', expires_at: FUTURE_ISO },
    ],
  });
  const env = { DB, SALT, JWT_SECRET };
  const adminJwt = await signToken({ id: 100, role: 'super_admin' }, JWT_SECRET);

  const banRes = await adminMgmtMod.onRequest({
    request: new Request('https://whut.example.com/api/admin-management', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
      body: JSON.stringify({ action: 'ban', user_id: 201 }),
    }),
    env,
  });
  assert.equal(banRes.status, 200);
  assert.equal(state.oauth_access_tokens.some(t => t.user_id === 201), false);
  assert.equal(state.oauth_authorization_codes.some(c => c.user_id === 201), false);
  assert.equal(state.oauth_access_tokens.some(t => t.user_id === 202), true);

  const batchBanRes = await adminRiskMod.onRequest({
    request: new Request('https://whut.example.com/api/admin-risk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
      body: JSON.stringify({ action: 'batch_ban', user_ids: [202] }),
    }),
    env,
  });
  assert.equal(batchBanRes.status, 200);
  assert.equal(state.oauth_access_tokens.length, 0);
  assert.equal(state.oauth_authorization_codes.length, 0);
});

await test('/api/oauth-admin create 与 update 拒绝非 http/https 的 redirect_uris 和 logo_url', async () => {
  const { DB, state } = createMockDb({
    users: [{ id: 100, email: 'sa@whut.edu.cn', nickname: 'Super', role: 'super_admin', is_banned: 0 }],
    oauth_clients: [],
  });
  const env = { DB, SALT, JWT_SECRET };
  const adminJwt = await signToken({ id: 100, role: 'super_admin' }, JWT_SECRET);
  const callAdmin = (body) => oauthAdminMod.onRequestPost({
    request: new Request('https://whut.example.com/api/oauth-admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminJwt}` },
      body: JSON.stringify(body),
    }),
    env,
  });

  // Bad redirect_uris on create
  for (const badUri of ['javascript:void(0)', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd']) {
    const res = await callAdmin({ action: 'create', client_name: 'BadApp', redirect_uris: badUri });
    assert.equal(res.status, 400, `Expected 400 for redirect_uris=${badUri}`);
  }

  // Bad logo_url on create
  const badCreateLogo = await callAdmin({
    action: 'create',
    client_name: 'BadLogoApp',
    redirect_uris: 'https://app.example.com/cb',
    logo_url: 'javascript:alert(1)',
  });
  assert.equal(badCreateLogo.status, 400);
  assert.equal(state.oauth_clients.length, 0);

  // Valid create with localhost http: and https:
  const goodCreate = await callAdmin({
    action: 'create',
    client_name: 'GoodApp',
    redirect_uris: 'http://localhost:3000/callback, https://app.example.com/cb',
    logo_url: 'https://app.example.com/logo.png',
  });
  assert.equal(goodCreate.status, 200);
  const created = (await goodCreate.json()).client;
  assert.equal(state.oauth_clients.length, 1);

  // Bad redirect_uris on update
  const badUpdateRedirect = await callAdmin({
    action: 'update',
    client_id: created.client_id,
    redirect_uris: 'javascript:void(0)',
  });
  assert.equal(badUpdateRedirect.status, 400);

  // Bad logo_url on update
  const badUpdateLogo = await callAdmin({
    action: 'update',
    client_id: created.client_id,
    logo_url: 'data:image/svg+xml,<svg onload=alert(1)>',
  });
  assert.equal(badUpdateLogo.status, 400);

  // Valid update
  const goodUpdate = await callAdmin({
    action: 'update',
    client_id: created.client_id,
    redirect_uris: 'https://app.example.com/cb2',
    logo_url: 'http://localhost:8080/logo.png',
  });
  assert.equal(goodUpdate.status, 200);
  assert.equal(state.oauth_clients[0].redirect_uris, 'https://app.example.com/cb2');
  assert.equal(state.oauth_clients[0].logo_url, 'http://localhost:8080/logo.png');
});

await test('前端 src/js/modules/oauth.js 阻止非 http/https 的 redirect_uri 跳转到 window.location.href', async () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/js/modules/oauth.js'), 'utf8');
  let domLoadedHandler = null;
  let renderedHtml = '';
  const locationObj = {
    search: '?client_id=whut_app1&redirect_uri=javascript%3Avoid(0)&response_type=code',
    href: 'https://whut.example.com/authorize.html?client_id=whut_app1&redirect_uri=javascript%3Avoid(0)&response_type=code',
  };

  const sandbox = {
    URL,
    URLSearchParams,
    encodeURIComponent,
    console,
    API_ENDPOINTS: {
      oauthAuthorize: '/api/oauth/authorize',
      oauthToken: '/api/oauth/token',
      oauthUserinfo: '/api/oauth/userinfo',
      auth: '/api/auth',
    },
    localStorage: {
      getItem: () => 'fake-token',
      removeItem: () => {},
    },
    window: { location: locationObj },
    document: {
      addEventListener: (event, fn) => {
        if (event === 'DOMContentLoaded') domLoadedHandler = fn;
      },
      getElementById: (id) => {
        if (id === 'authorize-container') {
          return {
            set innerHTML(val) { renderedHtml = val; },
            get innerHTML() { return renderedHtml; },
          };
        }
        return null;
      },
    },
    fetch: async () => {
      throw new Error('fetch should not be called for javascript: redirect_uri');
    },
  };

  vm.runInNewContext(source, sandbox);
  assert.equal(typeof domLoadedHandler, 'function');
  await domLoadedHandler();

  assert.equal(locationObj.href.startsWith('javascript:'), false);
  assert.match(renderedHtml, /invalid_request/);
});

if (failures.length > 0) {
  console.error(`oauth-smoke: ${passed} passed, ${failures.length} failed`);
  for (const f of failures) {
    console.error(`  FAIL: ${f.name}\n    ${f.message}`);
  }
  process.exit(1);
}

console.log(`oauth-smoke: ${passed}/${passed} passed`);
