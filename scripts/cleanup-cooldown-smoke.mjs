import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest as apiMiddleware } from '../functions/api/_middleware.js';
import { onRequest as notificationsOnRequest } from '../functions/api/notifications.js';
import { runMaintenanceSweep, resetPeriodicCleanupCache } from '../functions/utils.js';

function createMockD1({ asyncDelayMs = 2 } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE system_cache (
      id INTEGER PRIMARY KEY,
      data TEXT NOT NULL DEFAULT '[]',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE system_stats (
      id INTEGER PRIMARY KEY,
      maintenance_mode INTEGER DEFAULT 0,
      maintenance_msg TEXT DEFAULT ''
    );
    INSERT INTO system_stats (id, maintenance_mode, maintenance_msg) VALUES (1, 0, '');
    CREATE TABLE oauth_authorization_codes (code TEXT PRIMARY KEY, expires_at TEXT);
    CREATE TABLE oauth_access_tokens (token TEXT PRIMARY KEY, expires_at TEXT);
    CREATE TABLE oauth_authorizations (id INTEGER PRIMARY KEY, status TEXT, error_code TEXT, created_at TEXT, updated_at TEXT);
    CREATE TABLE pending_registrations (id INTEGER PRIMARY KEY, expires_at TEXT);
    CREATE TABLE pending_resets (id INTEGER PRIMARY KEY, expires_at TEXT);
    CREATE TABLE pending_email_changes (id INTEGER PRIMARY KEY, expires_at TEXT);
    CREATE TABLE login_attempts (id INTEGER PRIMARY KEY, expires_at TEXT);
    CREATE TABLE downloads (id INTEGER PRIMARY KEY, downloaded_at DATETIME);
    CREATE TABLE admin_requests (id INTEGER PRIMARY KEY, created_at DATETIME);
    CREATE TABLE maintenance_jobs (id INTEGER PRIMARY KEY, status TEXT, created_at DATETIME);
    CREATE TABLE vector_sync_failures (id INTEGER PRIMARY KEY, resolved BOOLEAN, created_at DATETIME);
    CREATE TABLE file_task_failures (id INTEGER PRIMARY KEY, resolved BOOLEAN, created_at DATETIME);
    CREATE TABLE personal_access_tokens (id INTEGER PRIMARY KEY, expires_at TEXT, revoked_at DATETIME);
    CREATE TABLE notifications (id INTEGER PRIMARY KEY, user_id INTEGER, created_at DATETIME);
  `);

  const stats = {
    queries: [],
    batchCalls: 0,
    failNextBatch: false,
  };

  const delay = () => new Promise((resolve) => setTimeout(resolve, asyncDelayMs));

  function executeRun(sql, params) {
    const stmt = db.prepare(sql);
    const result = stmt.run(...params);
    const changes = Number(result?.changes ?? 0);
    stats.queries.push({ sql, params, type: 'run', changes });
    return { success: true, meta: { changes } };
  }

  function prepare(sql) {
    const makeBound = (params) => ({
      sql,
      params,
      bind(...nextParams) {
        return makeBound(nextParams);
      },
      async first() {
        await delay();
        const stmt = db.prepare(sql);
        const row = stmt.get(...params) ?? null;
        stats.queries.push({ sql, params, type: 'first', changes: 0 });
        return row;
      },
      async all() {
        await delay();
        const stmt = db.prepare(sql);
        const results = stmt.all(...params);
        stats.queries.push({ sql, params, type: 'all', changes: 0 });
        return { success: true, results };
      },
      async run() {
        await delay();
        return executeRun(sql, params);
      },
    });
    return makeBound([]);
  }

  async function batch(statements) {
    await delay();
    stats.batchCalls += 1;
    if (stats.failNextBatch) {
      stats.failNextBatch = false;
      throw new Error('Simulated D1 batch failure');
    }
    const results = [];
    for (const stmt of statements) {
      results.push(executeRun(stmt.sql, stmt.params));
    }
    return results;
  }

  function resetStats() {
    stats.queries.length = 0;
    stats.batchCalls = 0;
  }

  return {
    raw: db,
    stats,
    resetStats,
    d1: { prepare, batch },
  };
}

const TEST_JWT_SECRET = 'test-secret-key-for-cleanup-cooldown-smoke-test-32plus';

function makeMiddlewareContext(pathname, env, waitUntilList) {
  return {
    request: new Request(`https://example.test${pathname}`, { method: 'GET' }),
    env,
    waitUntil(promise) {
      waitUntilList.push(promise);
    },
    async next() {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  };
}

function isSystemCacheQuery(q, cacheId) {
  return /system_cache/i.test(q.sql) && q.params[0] === cacheId;
}

function countSweepWriteStatements(queries, cacheId) {
  return queries.filter((q) => {
    if (q.type !== 'run') return false;
    if (/system_cache/i.test(q.sql)) {
      return q.params[0] === cacheId && q.changes > 0;
    }
    return /^\s*(DELETE|UPDATE|INSERT)\b/i.test(q.sql);
  }).length;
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

await test('100 steady-state requests (50 /api/files + 50 /api/site-stats) execute at most 1 D1 query for id=300 and 0 sweep writes', async () => {
  resetPeriodicCleanupCache();
  const mock = createMockD1({ asyncDelayMs: 0 });
  mock.raw.prepare("INSERT INTO system_cache (id, data, updated_at) VALUES (300, '{}', CURRENT_TIMESTAMP)").run();
  const env = { DB: mock.d1, JWT_SECRET: TEST_JWT_SECRET };

  const waitUntils = [];
  for (let i = 0; i < 50; i++) {
    const res1 = await apiMiddleware(makeMiddlewareContext('/api/files', env, waitUntils));
    assert.equal(res1.status, 200);
    await Promise.all(waitUntils.splice(0));

    const res2 = await apiMiddleware(makeMiddlewareContext('/api/site-stats', env, waitUntils));
    assert.equal(res2.status, 200);
    await Promise.all(waitUntils.splice(0));
  }

  const id300Queries = mock.stats.queries.filter((q) => isSystemCacheQuery(q, 300));
  assert.equal(id300Queries.length, 1, `Expected 1 D1 query for id=300, got ${id300Queries.length}`);
  assert.equal(id300Queries[0].changes, 0, 'Fresh system_cache id=300 must not be mutated');
  assert.equal(mock.stats.batchCalls, 0);
  assert.equal(countSweepWriteStatements(mock.stats.queries, 300), 0);
});

await test('20 steady-state /api/notifications requests execute at most 1 D1 query for id=200 and 0 cleanup writes', async () => {
  resetPeriodicCleanupCache();
  const mock = createMockD1({ asyncDelayMs: 0 });
  mock.raw.prepare("INSERT INTO system_cache (id, data, updated_at) VALUES (200, '{}', CURRENT_TIMESTAMP)").run();
  const env = { DB: mock.d1, JWT_SECRET: TEST_JWT_SECRET };

  const waitUntils = [];
  for (let i = 0; i < 20; i++) {
    const res = await notificationsOnRequest({
      request: new Request('https://example.test/api/notifications', { method: 'GET' }),
      env,
      waitUntil(promise) {
        waitUntils.push(promise);
      },
    });
    assert.equal(res.status, 401);
    await Promise.all(waitUntils.splice(0));
  }

  const id200Queries = mock.stats.queries.filter((q) => isSystemCacheQuery(q, 200));
  assert.equal(id200Queries.length, 1, `Expected 1 D1 query for id=200, got ${id200Queries.length}`);
  assert.equal(id200Queries[0].changes, 0);
  const notifDeletes = mock.stats.queries.filter((q) => /DELETE\s+FROM\s+notifications/i.test(q.sql));
  assert.equal(notifDeletes.length, 0);
});

await test('10 concurrent /api/files requests after 24h expiry (single-isolate) execute 1 sweep (2 batch calls, 16 writes)', async () => {
  resetPeriodicCleanupCache();
  const mock = createMockD1({ asyncDelayMs: 5 });
  mock.raw.prepare("INSERT INTO system_cache (id, data, updated_at) VALUES (300, '{}', datetime('now', '-25 hours'))").run();
  mock.raw.prepare("INSERT INTO downloads (id, downloaded_at) VALUES (1, datetime('now', '-40 days')), (2, datetime('now', '-2 days'))").run();
  mock.raw.prepare("INSERT INTO admin_requests (id, created_at) VALUES (1, datetime('now', '-10 days')), (2, datetime('now', '-1 days'))").run();
  const env = { DB: mock.d1, JWT_SECRET: TEST_JWT_SECRET };

  const waitUntils = [];
  await Promise.all(
    Array.from({ length: 10 }, () => apiMiddleware(makeMiddlewareContext('/api/files', env, waitUntils)))
  );
  await Promise.all(waitUntils);

  const id300Queries = mock.stats.queries.filter((q) => isSystemCacheQuery(q, 300));
  assert.equal(id300Queries.length, 1, `Single-isolate in-flight guard should issue 1 D1 claim query, got ${id300Queries.length}`);
  assert.equal(mock.stats.batchCalls, 2);
  assert.equal(countSweepWriteStatements(mock.stats.queries, 300), 16);

  const remainingDownloads = mock.raw.prepare('SELECT id FROM downloads ORDER BY id').all();
  assert.deepEqual(remainingDownloads.map((r) => r.id), [2]);
  const remainingAdminReqs = mock.raw.prepare('SELECT id FROM admin_requests ORDER BY id').all();
  assert.deepEqual(remainingAdminReqs.map((r) => r.id), [2]);
});

await test('10 concurrent /api/files requests after 24h expiry (multi-isolate) execute 1 sweep (2 batch calls, 16 writes)', async () => {
  resetPeriodicCleanupCache();
  const mock = createMockD1({ asyncDelayMs: 5 });
  mock.raw.prepare("INSERT INTO system_cache (id, data, updated_at) VALUES (300, '{}', datetime('now', '-25 hours'))").run();
  const env = { DB: mock.d1, JWT_SECRET: TEST_JWT_SECRET };

  const waitUntils = [];
  const requests = Array.from({ length: 10 }, () => {
    resetPeriodicCleanupCache(300);
    return apiMiddleware(makeMiddlewareContext('/api/files', env, waitUntils));
  });
  await Promise.all(requests);
  await Promise.all(waitUntils);

  const id300Queries = mock.stats.queries.filter((q) => isSystemCacheQuery(q, 300));
  assert.equal(id300Queries.length, 10, 'Each simulated cold isolate should attempt 1 atomic conditional upsert');
  assert.equal(id300Queries.filter((q) => q.changes > 0).length, 1, 'Exactly 1 isolate must win the atomic D1 claim');
  assert.equal(mock.stats.batchCalls, 2);
  assert.equal(countSweepWriteStatements(mock.stats.queries, 300), 16);
});

await test('10 concurrent /api/notifications requests after 6h expiry execute 1 cleanup in single-isolate and multi-isolate', async () => {
  resetPeriodicCleanupCache();
  const mock = createMockD1({ asyncDelayMs: 5 });
  mock.raw.prepare("INSERT INTO system_cache (id, data, updated_at) VALUES (200, '{}', datetime('now', '-7 hours'))").run();
  mock.raw.prepare("INSERT INTO notifications (id, user_id, created_at) VALUES (1, 1, datetime('now', '-61 days')), (2, 1, datetime('now', '-5 days'))").run();
  const env = { DB: mock.d1, JWT_SECRET: TEST_JWT_SECRET };

  // Single-isolate concurrent burst
  const waitUntils1 = [];
  await Promise.all(
    Array.from({ length: 10 }, () =>
      notificationsOnRequest({
        request: new Request('https://example.test/api/notifications', { method: 'GET' }),
        env,
        waitUntil(p) {
          waitUntils1.push(p);
        },
      })
    )
  );
  await Promise.all(waitUntils1);

  assert.equal(mock.stats.queries.filter((q) => isSystemCacheQuery(q, 200)).length, 1);
  assert.equal(mock.stats.queries.filter((q) => /DELETE\s+FROM\s+notifications/i.test(q.sql)).length, 1);
  assert.deepEqual(mock.raw.prepare('SELECT id FROM notifications ORDER BY id').all().map((r) => r.id), [2]);

  // Multi-isolate concurrent burst after next 6h expiry
  mock.resetStats();
  mock.raw.prepare("UPDATE system_cache SET updated_at = datetime('now', '-7 hours') WHERE id = 200").run();
  const waitUntils2 = [];
  const reqs = Array.from({ length: 10 }, () => {
    resetPeriodicCleanupCache(200);
    return notificationsOnRequest({
      request: new Request('https://example.test/api/notifications', { method: 'GET' }),
      env,
      waitUntil(p) {
        waitUntils2.push(p);
      },
    });
  });
  await Promise.all(reqs);
  await Promise.all(waitUntils2);

  const id200Multi = mock.stats.queries.filter((q) => isSystemCacheQuery(q, 200));
  assert.equal(id200Multi.length, 10);
  assert.equal(id200Multi.filter((q) => q.changes > 0).length, 1);
  assert.equal(mock.stats.queries.filter((q) => /DELETE\s+FROM\s+notifications/i.test(q.sql)).length, 1);
});

await test('Fast-path routes bypass runMaintenanceSweep scheduling completely', async () => {
  resetPeriodicCleanupCache();
  const mock = createMockD1({ asyncDelayMs: 0 });
  mock.raw.prepare("INSERT INTO system_cache (id, data, updated_at) VALUES (300, '{}', datetime('now', '-25 hours'))").run();
  const env = { DB: mock.d1, JWT_SECRET: TEST_JWT_SECRET };

  const waitUntils = [];
  const fastPaths = ['/api/maintenance', '/api/auth/login', '/api/site-stats', '/api/oauth/authorize'];
  for (const path of fastPaths) {
    const res = await apiMiddleware(makeMiddlewareContext(path, env, waitUntils));
    assert.equal(res.status, 200);
  }
  assert.equal(waitUntils.length, 0, 'Fast-path routes must not schedule waitUntil maintenance sweeps');
  assert.equal(mock.stats.queries.length, 0, 'Fast-path routes must not query D1 for maintenance sweep');
});

await test('Mid-sweep failure logs error, keeps system_cache intact, and retries cleanly on next interval', async () => {
  resetPeriodicCleanupCache();
  const mock = createMockD1({ asyncDelayMs: 0 });
  mock.raw.prepare("INSERT INTO system_cache (id, data, updated_at) VALUES (300, '{}', datetime('now', '-25 hours'))").run();
  mock.stats.failNextBatch = true;
  const env = { DB: mock.d1, JWT_SECRET: TEST_JWT_SECRET };

  const loggedErrors = [];
  const origError = console.error;
  console.error = (...args) => loggedErrors.push(args.join(' '));
  let firstResult;
  try {
    firstResult = await runMaintenanceSweep(env);
  } finally {
    console.error = origError;
  }

  assert.equal(firstResult, false);
  assert.equal(loggedErrors.length, 1);
  const cacheRow = mock.raw.prepare('SELECT data, updated_at FROM system_cache WHERE id = 300').get();
  assert.equal(cacheRow.data, '{}');
  assert.ok(cacheRow.updated_at);

  // Simulate next interval expiry and verify clean retry
  mock.resetStats();
  resetPeriodicCleanupCache(300);
  mock.raw.prepare("UPDATE system_cache SET updated_at = datetime('now', '-25 hours') WHERE id = 300").run();
  const secondResult = await runMaintenanceSweep(env);
  assert.equal(secondResult, true);
  assert.equal(mock.stats.batchCalls, 2);
});

if (failures.length > 0) {
  console.error(`✗ 清理冷却与原子租约测试失败（${failures.length} 项）:`);
  for (const f of failures) {
    console.error(`  - ${f.name}: ${f.message}`);
  }
  process.exit(1);
}

console.log(`✓ 清理冷却与原子租约测试全部通过（${passed} 项）`);
