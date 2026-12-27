import { addCorsHeaders, isSuperAdmin, logAdminAction, getUserFromRequest, invalidateDirListCache, createMaintenanceJob, enqueueMaintenanceJob, getMaintenanceJob } from '../utils.js';
export async function onRequestPost({ request, env }) {
    const user = await getUserFromRequest(request, env);
    if (!user || !isSuperAdmin(user)) {
        return new Response(JSON.stringify({ success: false, error: '需要超级管理员权限' }), { status: 403, headers: addCorsHeaders() });
    }
    const R2 = env.R2_bucket;
    const DB = env.DB;
    const VECTORIZE = env.VECTORIZE;
    if (!R2 || !DB) {
        return new Response(JSON.stringify({ success: false, error: '配置错误' }), { status: 500, headers: addCorsHeaders() });
    }
    try {
        const body = await request.json().catch(() => ({}));
        const action = body.action || 'init';
        if (action === 'init') {
            await ensureSchema(DB);
        }
        switch (action) {
            case 'init':
                return await handleInit(DB, env, user);
            case 'startSync':
                return await handleStartSync(DB, env, user, body);
            case 'startCleanup':
                return await handleStartCleanup(DB, env, user, body);
            case 'repair':
                return await handleRepair(DB, env, user);
            case 'jobStatus':
                return await handleJobStatus(DB, body);
            case 'process':
                return await handleProcess(request, env, body, user);
            case 'cleanup':
                return await handleCleanup(DB, body, VECTORIZE, env, user);
            default:
                return new Response(JSON.stringify({ success: false, error: '无效的操作类型' }), { status: 400, headers: addCorsHeaders() });
        }
    } catch (e) {
        console.error('Sync error:', e);
        return new Response(JSON.stringify({ success: false, error: '服务器内部错误，请稍后重试。' }), { status: 500, headers: addCorsHeaders() });
    }
}
async function handleStartSync(DB, env, user, body) {
    const sessionId = body.sessionId || Date.now();
    if (!env.FILE_QUEUE) {
        return new Response(JSON.stringify({ success: false, error: '未配置 FILE_QUEUE 队列，无法异步执行' }), { status: 500, headers: addCorsHeaders() });
    }
    await ensureSchema(DB);
    const jobId = await createMaintenanceJob(env, {
        kind: 'sync_process',
        chunk: { sessionId },
        createdBy: user.id
    });
    const queued = await enqueueMaintenanceJob(env, jobId);
    if (!queued) {
        return new Response(JSON.stringify({ success: false, error: '任务入队失败' }), { status: 500, headers: addCorsHeaders() });
    }
    await logAdminAction(env, user.id, 'sync_start', 'system', null, '启动R2同步任务', JSON.stringify({ job_id: jobId, session_id: sessionId }));
    return new Response(JSON.stringify({
        success: true,
        jobId,
        sessionId,
        message: '同步任务已提交，处理结果将异步生效'
    }), { status: 202, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
}
async function handleStartCleanup(DB, env, user, body) {
    const sessionId = body.sessionId;
    if (!sessionId) {
        return new Response(JSON.stringify({ success: false, error: '缺少 sessionId' }), { status: 400, headers: addCorsHeaders() });
    }
    if (!env.FILE_QUEUE) {
        return new Response(JSON.stringify({ success: false, error: '未配置 FILE_QUEUE 队列，无法异步执行' }), { status: 500, headers: addCorsHeaders() });
    }
    await ensureSchema(DB);
    const jobId = await createMaintenanceJob(env, {
        kind: 'sync_cleanup',
        chunk: { sessionId },
        createdBy: user.id
    });
    const queued = await enqueueMaintenanceJob(env, jobId);
    if (!queued) {
        return new Response(JSON.stringify({ success: false, error: '任务入队失败' }), { status: 500, headers: addCorsHeaders() });
    }
    await logAdminAction(env, user.id, 'sync_cleanup_start', 'system', null, '启动同步清理任务', JSON.stringify({ job_id: jobId, session_id: sessionId }));
    return new Response(JSON.stringify({
        success: true,
        jobId,
        message: '清理任务已提交，处理结果将异步生效'
    }), { status: 202, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
}
async function handleJobStatus(DB, body) {
    if (body.jobId) {
        const job = await getMaintenanceJob({ DB }, body.jobId);
        if (!job) {
            return new Response(JSON.stringify({ success: false, error: '任务不存在' }), { status: 404, headers: addCorsHeaders() });
        }
        return new Response(JSON.stringify({ success: true, job }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
    const { results } = await DB.prepare(
        'SELECT * FROM maintenance_jobs ORDER BY created_at DESC LIMIT 20'
    ).all();
    return new Response(JSON.stringify({ success: true, jobs: results || [] }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
}
async function handleRepair(DB, env, user) {
    const result = await DB.prepare("SELECT DISTINCT parent_path FROM files WHERE parent_path IS NOT NULL AND parent_path != ''").all();
    const rows = result.results || [];
    const neededDirs = new Set();
    for (const row of rows) {
        let path = row.parent_path;
        if (path && !path.endsWith('/')) path += '/';
        let current = path;
        while (current) {
            neededDirs.add(current);
            if (current.endsWith('/')) current = current.slice(0, -1);
            const lastSlash = current.lastIndexOf('/');
            if (lastSlash === -1) break;
            current = current.substring(0, lastSlash + 1);
        }
    }
    const existResult = await DB.prepare("SELECT key FROM files WHERE is_directory = TRUE").all();
    const existingDirs = new Set((existResult.results || []).map(r => r.key));
    const statements = [];
    const now = new Date().toISOString();
    let repairCount = 0;
    for (const dirPath of neededDirs) {
        if (!existingDirs.has(dirPath)) {
            const parts = dirPath.split('/').filter(p => p);
            const name = parts[parts.length - 1];
            const parentPath = parts.length > 1 ? parts.slice(0, parts.length - 1).join('/') + '/' : '';
            statements.push(DB.prepare(`
                INSERT INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, downloads, last_verified)
                VALUES (?, ?, 0, ?, 'inode/directory', ?, TRUE, 0, 0)
            `).bind(dirPath, name, now, parentPath));
            repairCount++;
        }
    }
    const BATCH_SIZE = 50;
    for (let i = 0; i < statements.length; i += BATCH_SIZE) {
        const chunk = statements.slice(i, i + BATCH_SIZE);
        if (chunk.length > 0) {
            await DB.batch(chunk);
        }
    }
    await logAdminAction(env, user.id, 'sync_repair', 'system', null, '同步修复目录', JSON.stringify({ scanned: neededDirs.size, repaired: repairCount }));
    return new Response(JSON.stringify({
        success: true,
        message: `目录结构修复完成。扫描路径: ${neededDirs.size}, 恢复缺失: ${repairCount}`,
        repaired: repairCount
    }), { status: 200, headers: addCorsHeaders() });
}
async function ensureSchema(DB) {
    try {
        await DB.prepare('SELECT last_verified FROM files LIMIT 1').run();
    } catch (e) {
        console.log('Adding last_verified column to files table...');
        try {
            await DB.prepare('ALTER TABLE files ADD COLUMN last_verified INTEGER DEFAULT 0').run();
        } catch (alterError) {
            console.error('Failed to alter table:', alterError);
        }
    }
    try {
        await DB.prepare('SELECT 1 FROM file_task_failures LIMIT 1').run();
    } catch (e) {
        console.log('Creating file_task_failures table...');
        try {
            await DB.prepare(`CREATE TABLE IF NOT EXISTS file_task_failures (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                operation TEXT NOT NULL,
                payload TEXT,
                error_message TEXT,
                retry_count INTEGER DEFAULT 0,
                resolved BOOLEAN DEFAULT FALSE,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                resolved_at DATETIME
            )`).run();
            await DB.prepare('CREATE INDEX IF NOT EXISTS idx_file_task_failures_unresolved ON file_task_failures(resolved, created_at DESC)').run();
        } catch (createError) {
            console.error('Failed to create file_task_failures:', createError);
        }
    }
    try {
        await DB.prepare('SELECT 1 FROM maintenance_jobs LIMIT 1').run();
    } catch (e) {
        console.log('Creating maintenance_jobs table...');
        try {
            await DB.prepare(`CREATE TABLE IF NOT EXISTS maintenance_jobs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                kind TEXT NOT NULL,
                status TEXT DEFAULT 'pending',
                cursor TEXT,
                total INTEGER,
                processed INTEGER DEFAULT 0,
                chunks INTEGER DEFAULT 0,
                message TEXT,
                created_by INTEGER,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                started_at DATETIME,
                finished_at DATETIME,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )`).run();
        } catch (createError) {
            console.error('Failed to create maintenance_jobs:', createError);
        }
    }
    try {
        await DB.prepare('SELECT 1 FROM oauth_authorizations LIMIT 1').run();
    } catch (e) {
        console.log('Creating oauth_authorizations table...');
        try {
            await DB.prepare(`CREATE TABLE IF NOT EXISTS oauth_authorizations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_id TEXT NOT NULL,
                user_id INTEGER NOT NULL,
                scope TEXT DEFAULT '',
                status TEXT NOT NULL DEFAULT 'pending',
                error_code TEXT,
                code_hash TEXT,
                ip TEXT,
                user_agent TEXT,
                created_at DATETIME DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                updated_at DATETIME DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (client_id) REFERENCES oauth_clients(client_id) ON DELETE CASCADE
            )`).run();
            await DB.batch([
                DB.prepare('CREATE INDEX IF NOT EXISTS idx_oauth_authz_client_created ON oauth_authorizations(client_id, created_at DESC, id DESC)'),
                DB.prepare('CREATE INDEX IF NOT EXISTS idx_oauth_authz_user_created ON oauth_authorizations(user_id, created_at DESC)'),
                DB.prepare('CREATE INDEX IF NOT EXISTS idx_oauth_authz_status_created ON oauth_authorizations(status, created_at)'),
                DB.prepare('CREATE INDEX IF NOT EXISTS idx_oauth_authz_created ON oauth_authorizations(created_at)'),
                DB.prepare('CREATE INDEX IF NOT EXISTS idx_oauth_authz_code_hash ON oauth_authorizations(code_hash)')
            ]);
        } catch (createError) {
            console.error('Failed to create oauth_authorizations:', createError);
        }
    }
    try {
        await DB.prepare('SELECT 1 FROM personal_access_tokens LIMIT 1').run();
    } catch (e) {
        console.log('Creating personal_access_tokens table...');
        try {
            await DB.prepare(`CREATE TABLE IF NOT EXISTS personal_access_tokens (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                token_prefix TEXT NOT NULL,
                token_hash TEXT UNIQUE NOT NULL,
                scopes TEXT NOT NULL DEFAULT 'read,download',
                last_used_at DATETIME DEFAULT NULL,
                expires_at DATETIME NOT NULL,
                revoked_at DATETIME DEFAULT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )`).run();
            await DB.batch([
                DB.prepare('CREATE INDEX IF NOT EXISTS idx_pat_user_active ON personal_access_tokens(user_id, revoked_at, expires_at)'),
                DB.prepare('CREATE INDEX IF NOT EXISTS idx_pat_expires ON personal_access_tokens(expires_at)')
            ]);
        } catch (createError) {
            console.error('Failed to create personal_access_tokens:', createError);
        }
    }
    await migrateIndexes(DB);
}
async function migrateIndexes(DB) {
    try {
        await DB.prepare('DROP INDEX IF EXISTS idx_vector_sync_file_id').run();
    } catch (e) {
        console.error('删除死索引 idx_vector_sync_file_id 失败:', e);
    }
    try {
        await DB.prepare('DROP INDEX IF EXISTS idx_maintenance_jobs_status').run();
    } catch (e) {
        console.error('删除旧索引 idx_maintenance_jobs_status 失败:', e);
    }
    try {
        await DB.prepare('CREATE INDEX IF NOT EXISTS idx_maintenance_jobs_created ON maintenance_jobs(created_at DESC)').run();
    } catch (e) {
        console.error('创建 idx_maintenance_jobs_created 失败:', e);
    }
    try {
        await DB.prepare('CREATE INDEX IF NOT EXISTS idx_files_listing_optimized ON files(parent_path, is_directory DESC, is_link DESC, name ASC, key ASC)').run();
    } catch (e) {
        console.error('创建 idx_files_listing_optimized 失败:', e);
    }
}
async function handleInit(DB, env, user) {
    const sessionId = Date.now();
    await logAdminAction(env, user.id, 'sync_init', 'system', null, '同步初始化', JSON.stringify({ session_id: sessionId }));
    return new Response(JSON.stringify({
        success: true,
        sessionId: sessionId,
        message: '同步初始化完成'
    }), { status: 200, headers: addCorsHeaders() });
}
async function handleProcess(request, env, body, user) {
    const { cursor, sessionId } = body;
    if (!sessionId) {
        throw new Error('缺少 sessionId');
    }
    const R2 = env.R2_bucket;
    const DB = env.DB;
    const options = { limit: 1000 };
    if (cursor) options.cursor = cursor;
    const list = await R2.list(options);
    const objects = list.objects;
    const validKeys = new Set();
    const dirPaths = new Set();
    const statements = [];
    let processedCount = 0;
    let newDirsCount = 0;
    for (const object of objects) {
        const key = object.key;
        if (key.endsWith('/')) continue;
        validKeys.add(key);
        const name = key.split('/').pop();
        const parentPath = key.includes('/') ? key.substring(0, key.lastIndexOf('/') + 1) : '';
        const size = object.size;
        const uploaded = object.uploaded.toISOString();
        const contentType = object.httpMetadata?.contentType || 'application/octet-stream';
        if (parentPath) {
            let currentPath = parentPath;
            while (currentPath) {
                dirPaths.add(currentPath);
                if (currentPath.endsWith('/')) currentPath = currentPath.slice(0, -1);
                const lastSlash = currentPath.lastIndexOf('/');
                if (lastSlash === -1) break;
                currentPath = currentPath.substring(0, lastSlash + 1);
            }
        }
        statements.push(DB.prepare(`
            INSERT INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, downloads, uploader_id, last_verified)
            VALUES (?, ?, ?, ?, ?, ?, FALSE, 0, NULL, ?)
            ON CONFLICT(key) DO UPDATE SET
                size = excluded.size,
                uploaded = excluded.uploaded,
                contentType = excluded.contentType,
                parent_path = excluded.parent_path,
                last_verified = excluded.last_verified
        `).bind(key, name, size, uploaded, contentType, parentPath, sessionId));
        processedCount++;
    }
    for (const dirPath of dirPaths) {
        const parts = dirPath.split('/').filter(p => p);
        const dirName = parts[parts.length - 1];
        const parentDir = parts.length > 1 ? parts.slice(0, parts.length - 1).join('/') + '/' : '';
        statements.push(DB.prepare(`
            INSERT INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, downloads, last_verified)
            VALUES (?, ?, 0, ?, 'inode/directory', ?, TRUE, 0, ?)
            ON CONFLICT(key) DO UPDATE SET
                last_verified = excluded.last_verified
        `).bind(dirPath, dirName, new Date().toISOString(), parentDir, sessionId));
        newDirsCount++;
    }
    const BATCH_SIZE = 50;
    for (let i = 0; i < statements.length; i += BATCH_SIZE) {
        const chunk = statements.slice(i, i + BATCH_SIZE);
        if (chunk.length > 0) {
            await DB.batch(chunk);
        }
    }
    await logAdminAction(env, user.id, 'sync_process', 'system', null, '同步处理', JSON.stringify({ processed: processedCount, dirs: newDirsCount, truncated: list.truncated }));
    return new Response(JSON.stringify({
        success: true,
        cursor: list.truncated ? list.cursor : null,
        truncated: list.truncated,
        processed: processedCount,
        dirsProcessed: newDirsCount
    }), { status: 200, headers: addCorsHeaders() });
}
async function handleCleanup(DB, body, VECTORIZE, env, user) {
    const { sessionId } = body;
    if (!sessionId) {
        throw new Error('缺少 sessionId');
    }
    const filesToDeleteResult = await DB.prepare(`
        SELECT id, key FROM files
        WHERE (last_verified IS NULL OR last_verified != ?)
          AND is_link = FALSE
          AND is_directory = FALSE
    `).bind(sessionId).all();
    const filesToDelete = filesToDeleteResult.results || [];
    const deleteStatements = [];
    const vectorIdsToDelete = [];
    for (const file of filesToDelete) {
        deleteStatements.push(DB.prepare('DELETE FROM files WHERE id = ?').bind(file.id));
        if (file.id) {
            vectorIdsToDelete.push(file.id.toString());
        }
    }
    const dirsToDeleteResult = await DB.prepare(`
        SELECT id, key FROM files
        WHERE is_directory = TRUE
          AND (last_verified IS NULL OR last_verified != ?)
          AND key NOT IN (
              SELECT DISTINCT parent_path
              FROM files
              WHERE parent_path IS NOT NULL
                AND (last_verified = ? OR is_link = TRUE)
          )
    `).bind(sessionId, sessionId).all();
    const dirsToDelete = dirsToDeleteResult.results || [];
    for (const dir of dirsToDelete) {
        deleteStatements.push(DB.prepare('DELETE FROM files WHERE id = ?').bind(dir.id));
    }
    const hadDirDeletions = dirsToDelete.length > 0;
    const BATCH_SIZE = 50;
    for (let i = 0; i < deleteStatements.length; i += BATCH_SIZE) {
        const chunk = deleteStatements.slice(i, i + BATCH_SIZE);
        if (chunk.length > 0) {
            await DB.batch(chunk);
        }
    }
    let deletedVectorsCount = 0;
    if (hadDirDeletions) {
        await invalidateDirListCache(DB);
    }
    if (VECTORIZE && vectorIdsToDelete.length > 0) {
        try {
            for (let i = 0; i < vectorIdsToDelete.length; i += 100) {
                const batch = vectorIdsToDelete.slice(i, i + 100);
                await VECTORIZE.deleteByIds(batch);
                deletedVectorsCount += batch.length;
            }
        } catch (e) {
            console.error('清理向量索引失败:', e);
        }
    }
    try {
        await DB.prepare(`
            INSERT INTO system_stats (id, total_files, total_size)
            VALUES (1, 0, 0)
            ON CONFLICT(id) DO UPDATE SET
                total_files = (SELECT COUNT(*) FROM files WHERE is_directory = FALSE),
                total_size = COALESCE((SELECT SUM(size) FROM files WHERE is_directory = FALSE), 0),
                updated_at = CURRENT_TIMESTAMP
        `).run();
    } catch (e) {
        console.error('更新系统统计失败', e);
    }
    await logAdminAction(env, user.id, 'sync_cleanup', 'system', null, '同步清理', JSON.stringify({ deleted_files: filesToDelete.length, deleted_dirs: dirsToDelete.length, deleted_vectors: deletedVectorsCount }));
    return new Response(JSON.stringify({
        success: true,
        message: '同步完成',
        deletedFiles: filesToDelete.length,
        deletedDirs: dirsToDelete.length,
        deletedVectors: deletedVectorsCount
    }), { status: 200, headers: addCorsHeaders() });
}
export async function onRequestOptions() {
    return new Response(null, { status: 204, headers: addCorsHeaders() });
}
