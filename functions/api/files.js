import { addCorsHeaders, isAdmin, logAdminAction, getUserFromRequest, folderKeyUpperBound, isFolderSubscribable, checkRateLimit, getUserRateLimitKey, DIR_LIST_CACHE_ID, invalidateDirListCache, dispatchFileTask, dispatchMoveWithVector, dispatchDeleteWithVector, enqueueDeleteKeysJob, getMaintenanceJob, buildFtsMatchQuery, parseUtcTimestamp, annotateUploaders } from '../utils.js';
const MAX_SAFE_BATCH_SIZE = 500;
const MAX_BATCH_DELETE_KEYS = 2000;
function sanitizeSegment(name) {
    if (!name || typeof name !== 'string') return null;
    const decoded = name.replace(/%2e/ig, '.').replace(/%2f/ig, '/').replace(/%5c/ig, '\\');
    let sanitized = decoded
        .replace(/[\\]+/g, '/')
        .replace(/\.\./g, '')
        .replace(/[<>:"|?*\x00-\x1f\/\\]/g, '')
        .trim();
    if (sanitized.length === 0 || sanitized.length > 255) return null;
    return sanitized;
}
function sanitizePath(path) {
    if (!path || typeof path !== 'string') return '';
    const decoded = path.replace(/%2e/ig, '.').replace(/%2f/ig, '/').replace(/%5c/ig, '\\');
    let sanitized = decoded
        .replace(/[\\]+/g, '/')
        .replace(/\.\./g, '')
        .replace(/[<>:"|?*\x00-\x1f]/g, '')
        .replace(/\/+/g, '/')
        .replace(/^[\/]+/, '')
        .replace(/[\/]+$/, '')
        .trim();
    if (sanitized.length === 0 || sanitized.length > 512) return '';
    return sanitized + '/';
}
async function fetchStateByKeys(DB, userId, table, keys) {
    if (!userId || !keys || keys.length === 0) return new Set();
    try {
        const placeholders = keys.map(() => '?').join(',');
        const { results } = await DB.prepare(`SELECT file_key FROM ${table} WHERE user_id = ? AND file_key IN (${placeholders})`).bind(userId, ...keys).all();
        return new Set(results.map(r => r.file_key));
    } catch {
        return new Set();
    }
}
async function fetchSubscribedFolders(DB, userId, keys) {
    if (!userId || !keys || keys.length === 0) return new Set();
    try {
        const placeholders = keys.map(() => '?').join(',');
        const { results } = await DB.prepare(`SELECT folder_key FROM folder_subscriptions WHERE user_id = ? AND folder_key IN (${placeholders})`).bind(userId, ...keys).all();
        return new Set(results.map(r => r.folder_key));
    } catch {
        return new Set();
    }
}
async function annotateUserState(DB, user, items) {
    const targets = (items || []).filter(i => i && i.key);
    for (const item of (items || [])) {
        if (!item) continue;
        item.is_liked = 0;
        item.is_favorited = 0;
        item.is_subscribed = 0;
        item.uploader = null;
    }
    if (!user || targets.length === 0) return items || [];
    const keys = targets.map(i => i.key);
    const [likedSet, favoritedSet, subscribedSet] = await Promise.all([
        fetchStateByKeys(DB, user.id, 'file_reactions', keys),
        fetchStateByKeys(DB, user.id, 'favorites', keys),
        fetchSubscribedFolders(DB, user.id, keys),
        annotateUploaders(DB, items)
    ]);
    for (const item of (items || [])) {
        if (!item) continue;
        item.is_liked = likedSet.has(item.key) ? 1 : 0;
        item.is_favorited = favoritedSet.has(item.key) ? 1 : 0;
        item.is_subscribed = subscribedSet.has(item.key) ? 1 : 0;
    }
    return items || [];
}
export async function onRequestGet({ request, env, waitUntil }) {
    const authHeader = request.headers.get('Authorization');
    let user = null;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.substring(7);
        if (env.AI_BOT_TOKEN && token === env.AI_BOT_TOKEN) {
            user = { id: 0, role: 'bot', username: 'AI_BOT' };
        } else {
            user = await getUserFromRequest(request, env, { allowPat: true, requiredScope: 'read', waitUntil });
        }
    }
    if (!user) {
        return new Response(JSON.stringify({ success: false, error: '未授权' }), {
            status: 401,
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
    const url = new URL(request.url);
    const action = url.searchParams.get('action');
    if (user._auth?.type === 'pat') {
        if (!checkRateLimit(getUserRateLimitKey(user, 'files-pat'), 60)) {
            return new Response(JSON.stringify({ success: false, error: '请求过于频繁，请稍后再试' }), {
                status: 429,
                headers: { ...addCorsHeaders({ 'Content-Type': 'application/json' }), 'Retry-After': '60' },
            });
        }
        const patAllowedActions = new Set([null, '', 'stats', 'recentUploads', 'downloadHistory', 'favorites', 'getHotFolders', 'getById']);
        if (!patAllowedActions.has(action)) {
            return new Response(JSON.stringify({ success: false, error: '个人访问令牌不允许执行该操作' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
    }
    try {
        if (action === 'stats') {
            const stmt = DB.prepare('SELECT total_files as fileCount, total_size as totalSize FROM system_stats WHERE id = 1');
            const stats = await stmt.first();
            return new Response(JSON.stringify({
                success: true,
                stats: {
                    fileCount: stats?.fileCount || 0,
                    totalSize: stats?.totalSize || 0,
                }
            }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'recordLinkClick') {
            const key = url.searchParams.get('key');
            if (!key) {
                return new Response(JSON.stringify({ success: false, error: '缺少key参数' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            await DB.prepare('UPDATE files SET downloads = downloads + 1 WHERE key = ? AND is_link = TRUE').bind(key).run();
            return new Response(JSON.stringify({ success: true }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'jobStatus') {
            if (!isAdmin(user)) {
                return new Response(JSON.stringify({ success: false, error: '需要管理员权限。' }), {
                    status: 403,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const jobId = url.searchParams.get('jobId');
            if (!jobId) {
                return new Response(JSON.stringify({ success: false, error: '缺少jobId参数' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const job = await getMaintenanceJob(env, jobId);
            if (!job) {
                return new Response(JSON.stringify({ success: false, error: '任务不存在' }), {
                    status: 404,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            return new Response(JSON.stringify({ success: true, job }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'updateLinkUrl') {
            if (!isAdmin(user)) {
                return new Response(JSON.stringify({ success: false, error: '需要管理员权限。' }), {
                    status: 403,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const key = url.searchParams.get('key');
            const newUrl = url.searchParams.get('newUrl');
            if (!key || !newUrl) {
                return new Response(JSON.stringify({ success: false, error: '缺少key或newUrl参数' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            try {
                new URL(newUrl);
            } catch (e) {
                return new Response(JSON.stringify({ success: false, error: '无效的URL格式' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const fileRecord = await DB.prepare('SELECT * FROM files WHERE key = ? AND is_link = TRUE').bind(key).first();
            if (!fileRecord) {
                return new Response(JSON.stringify({ success: false, error: '链接未找到' }), {
                    status: 404,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            await DB.prepare('UPDATE files SET link_url = ? WHERE key = ?').bind(newUrl, key).run();
            await logAdminAction(env, user.id, 'update_link_url', 'file', null, '更新链接地址', JSON.stringify({ key, new_url: newUrl }));
            return new Response(JSON.stringify({ success: true, message: '链接地址已更新' }), {
                status: 200,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        if (action === 'listAllDirs') {
            const CACHE_TTL_MS = 60 * 60 * 1000;
            let directories = [];
            let cacheHit = false;
            try {
                const cacheRecord = await DB.prepare('SELECT data, updated_at FROM system_cache WHERE id = ?').bind(DIR_LIST_CACHE_ID).first();
                if (cacheRecord && cacheRecord.data) {
                    const updatedAt = parseUtcTimestamp(cacheRecord.updated_at)?.getTime() || 0;
                    const now = Date.now();
                    if ((now - updatedAt) < CACHE_TTL_MS) {
                        directories = JSON.parse(cacheRecord.data);
                        cacheHit = true;
                    }
                }
            } catch (e) {
                console.error('Failed to read dir cache:', e);
            }
            if (!cacheHit) {
                const stmt = DB.prepare("SELECT key FROM files WHERE is_directory = TRUE ORDER BY key ASC");
                const { results } = await stmt.all();
                directories = results.map(row => row.key);
                try {
                    await DB.prepare(`
                        INSERT INTO system_cache (id, data, updated_at)
                        VALUES (?, ?, CURRENT_TIMESTAMP)
                        ON CONFLICT(id) DO UPDATE SET
                            data = excluded.data,
                            updated_at = excluded.updated_at
                        WHERE system_cache.updated_at < datetime('now', '-1 hour')
                    `).bind(DIR_LIST_CACHE_ID, JSON.stringify(directories)).run();
                } catch (e) {
                    console.error('更新目录缓存失败:', e);
                }
            }
            return new Response(JSON.stringify({ success: true, directories: directories, cache: cacheHit }), {
                status: 200,
                headers: addCorsHeaders({
                    'Content-Type': 'application/json',
                    'Cache-Control': 'no-store'
                })
            });
        }
        if (action === 'getHotFolders') {
            const cacheData = await DB.prepare('SELECT data, updated_at FROM system_cache WHERE id = 1').first();
            let hotFolders = [];
            let needsBackgroundRefresh = false;
            let cacheExists = false;
            if (cacheData && cacheData.data) {
                cacheExists = true;
                try {
                    const parsed = JSON.parse(cacheData.data);
                    hotFolders = parsed.map(row => {
                        const rawPath = row.path.endsWith('/') ? row.path.slice(0, -1) : row.path;
                        const parts = rawPath.split('/');
                        let displayPath = parts.pop();
                        if (parts.length > 0) {
                            const parent = parts.pop();
                            displayPath = `${parent}/${displayPath}`;
                            if (parts.length > 0) {
                                displayPath = `.../${displayPath}`;
                            }
                        }
                        return {
                            path: row.path,
                            name: row.path.endsWith('/') ? row.path.slice(0, -1).split('/').pop() : row.path.split('/').pop(),
                            display_path: displayPath,
                            total_downloads: row.total_downloads
                        };
                    });
                    if (cacheData.updated_at) {
                        const updatedAt = parseUtcTimestamp(cacheData.updated_at)?.getTime() || 0;
                        const now = Date.now();
                        needsBackgroundRefresh = (now - updatedAt) > 86400000;
                    }
                } catch (e) {
                    console.error('解析热门文件夹缓存失败:', e);
                    cacheExists = false;
                }
            }
            if (!cacheExists) {
                try {
                    const freshResult = await DB.prepare(`
                        SELECT '[' || COALESCE(GROUP_CONCAT(json_object('path', parent_path, 'total_downloads', total_downloads)), '') || ']' as data
                        FROM (
                            SELECT parent_path, SUM(downloads) as total_downloads
                            FROM files
                            WHERE parent_path != '' AND is_directory = FALSE
                            GROUP BY parent_path
                            ORDER BY total_downloads DESC
                            LIMIT 5
                        )
                    `).first();
                    if (freshResult && freshResult.data) {
                        await DB.prepare('INSERT OR REPLACE INTO system_cache (id, data, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP)')
                            .bind(freshResult.data).run();
                        const parsed = JSON.parse(freshResult.data);
                        hotFolders = parsed.map(row => {
                            const rawPath = row.path.endsWith('/') ? row.path.slice(0, -1) : row.path;
                            const parts = rawPath.split('/');
                            let displayPath = parts.pop();
                            if (parts.length > 0) {
                                const parent = parts.pop();
                                displayPath = `${parent}/${displayPath}`;
                                if (parts.length > 0) {
                                    displayPath = `.../${displayPath}`;
                                }
                            }
                            return {
                                path: row.path,
                                name: row.path.endsWith('/') ? row.path.slice(0, -1).split('/').pop() : row.path.split('/').pop(),
                                display_path: displayPath,
                                total_downloads: row.total_downloads
                            };
                        });
                    }
                } catch (e) {
                    console.error('同步获取热门文件夹失败:', e);
                }
            } else if (needsBackgroundRefresh) {
                waitUntil((async () => {
                    try {
                        const refreshResult = await DB.prepare(`
                            SELECT '[' || COALESCE(GROUP_CONCAT(json_object('path', parent_path, 'total_downloads', total_downloads)), '') || ']' as data
                            FROM (
                                SELECT parent_path, SUM(downloads) as total_downloads
                                FROM files
                                WHERE parent_path != '' AND is_directory = FALSE
                                GROUP BY parent_path
                                ORDER BY total_downloads DESC
                                LIMIT 5
                            )
                        `).first();
                        if (refreshResult && refreshResult.data) {
                            await DB.prepare('INSERT OR REPLACE INTO system_cache (id, data, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP)')
                                .bind(refreshResult.data).run();
                        }
                    } catch (e) {
                        console.error('后台刷新热门文件夹缓存失败:', e);
                    }
                })());
            }
            return new Response(JSON.stringify({ success: true, hotFolders: hotFolders }), {
                status: 200,
                headers: addCorsHeaders({
                    'Content-Type': 'application/json',
                    'Cache-Control': 'no-store'
                })
            });
        }
        if (action === 'recentUploads') {
            const rawLimit = parseInt(url.searchParams.get('limit') || '6', 10);
            const limit = Math.min(Math.max(Number.isFinite(rawLimit) ? rawLimit : 6, 1), 50);
            const stmt = DB.prepare(`
                SELECT *
                FROM files
                WHERE is_directory = FALSE
                ORDER BY uploaded DESC
                LIMIT ?
            `);
            const { results } = await stmt.bind(limit).all();
            await annotateUserState(DB, user, results);
            return new Response(JSON.stringify({ success: true, files: results }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'downloadHistory') {
            if (!user) {
                return new Response(JSON.stringify({ success: false, error: '需要登录' }), {
                    status: 401,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const limit = Math.min(parseInt(url.searchParams.get('limit') || '15') || 15, 50);
            const cursor = url.searchParams.get('cursor');
            let stmt, params;
            if (cursor) {
                stmt = DB.prepare(`
                    SELECT f.id, f.key, f.name, f.parent_path, f.is_directory, f.is_link, f.link_url, f.size, f.downloads, f.contentType, f.uploader_id,
                           d.downloaded_at
                    FROM downloads d
                    JOIN files f ON d.file_key = f.key
                    WHERE d.user_id = ? AND d.downloaded_at < ?
                    ORDER BY d.downloaded_at DESC
                    LIMIT ?
                `);
                params = [user.id, cursor, limit + 1];
            } else {
                stmt = DB.prepare(`
                    SELECT f.id, f.key, f.name, f.parent_path, f.is_directory, f.is_link, f.link_url, f.size, f.downloads, f.contentType, f.uploader_id,
                           d.downloaded_at
                    FROM downloads d
                    JOIN files f ON d.file_key = f.key
                    WHERE d.user_id = ?
                    ORDER BY d.downloaded_at DESC
                    LIMIT ?
                `);
                params = [user.id, limit + 1];
            }
            const { results } = await stmt.bind(...params).all();
            const hasMore = results.length > limit;
            if (hasMore) results.pop();
            await annotateUserState(DB, user, results);
            return new Response(JSON.stringify({
                success: true,
                files: results,
                hasMore,
                nextCursor: hasMore ? results[results.length - 1].downloaded_at : null
            }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'favorites') {
            if (!user) {
                return new Response(JSON.stringify({ success: false, error: '需要登录' }), {
                    status: 401,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const limit = Math.min(parseInt(url.searchParams.get('limit') || '50') || 50, 100);
            const cursor = url.searchParams.get('cursor');
            let stmt, params;
            if (cursor) {
                stmt = DB.prepare(`
                    SELECT f.id, f.key, f.name, f.parent_path, f.is_directory, f.is_link, f.link_url, f.size, f.downloads, f.contentType, f.uploader_id,
                           fav.created_at AS favorited_at
                    FROM favorites fav
                    JOIN files f ON fav.file_key = f.key
                    WHERE fav.user_id = ? AND fav.created_at < ?
                    ORDER BY fav.created_at DESC
                    LIMIT ?
                `);
                params = [user.id, cursor, limit + 1];
            } else {
                stmt = DB.prepare(`
                    SELECT f.id, f.key, f.name, f.parent_path, f.is_directory, f.is_link, f.link_url, f.size, f.downloads, f.contentType, f.uploader_id,
                           fav.created_at AS favorited_at
                    FROM favorites fav
                    JOIN files f ON fav.file_key = f.key
                    WHERE fav.user_id = ?
                    ORDER BY fav.created_at DESC
                    LIMIT ?
                `);
                params = [user.id, limit + 1];
            }
            const { results } = await stmt.bind(...params).all();
            const hasMore = results.length > limit;
            if (hasMore) results.pop();
            await annotateUserState(DB, user, results);
            return new Response(JSON.stringify({
                success: true,
                files: results,
                hasMore,
                nextCursor: hasMore ? results[results.length - 1].favorited_at : null
            }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'getById') {
            const id = url.searchParams.get('id');
            if (!id || !/^\d+$/.test(id)) {
                return new Response(JSON.stringify({ success: false, error: '缺少id参数或格式无效' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const fileRecord = await DB.prepare('SELECT id, key, name, parent_path, is_directory, is_link, link_url, size, uploader_id FROM files WHERE id = ?').bind(id).first();
            if (!fileRecord) {
                return new Response(JSON.stringify({ success: false, error: '资源未找到' }), {
                    status: 404,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            await annotateUploaders(DB, [fileRecord]);
            return new Response(JSON.stringify({ success: true, file: fileRecord }), {
                status: 200,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const MAX_LIMIT = 50;
        const search = url.searchParams.get('search') || '';
        if (search) {
            const blockedExtensions = new Set([
                'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md',
                'jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg',
                'mp4', 'webm', 'mov', 'avi', 'mkv',
                'mp3', 'wav', 'flac', 'm4a',
                'zip', 'rar', '7z', 'tar', 'gz',
                'exe', 'msi', 'apk', 'ipa', 'dmg', 'iso'
            ]);
            const cleanTerm = search.trim().toLowerCase().replace(/^\./, '');
            if (blockedExtensions.has(cleanTerm)) {
                return new Response(JSON.stringify({
                    success: true,
                    files: [],
                    directories: [],
                    totalItems: 0,
                    message: "关键词太过宽泛，请勿直接搜索文件后缀名。"
                }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
        }
        const prefix = url.searchParams.get('prefix') || '';
        let itemsResult;
        if (search) {
            const ftsQuery = `
                SELECT files.*
                FROM files
                JOIN files_fts ON files.id = files_fts.rowid
                WHERE files_fts MATCH ?
                ORDER BY rank
                LIMIT ?
            `;
            const ftsTokenizedQuery = buildFtsMatchQuery(search);
            const SEARCH_MAX_LIMIT = 50;
            if (!ftsTokenizedQuery) {
                itemsResult = { results: [] };
            } else {
                try {
                    itemsResult = await DB.prepare(ftsQuery).bind(ftsTokenizedQuery, SEARCH_MAX_LIMIT).all();
                } catch (e) {
                    console.error('FTS搜索失败:', e);
                    itemsResult = { results: [] };
                }
            }
        } else {
            let searchPath = prefix;
            if (searchPath && !searchPath.endsWith('/')) {
                searchPath += '/';
            }
            let c_is_dir = url.searchParams.get('c_is_dir');
            let c_is_link = url.searchParams.get('c_is_link');
            let c_name = url.searchParams.get('c_name');
            let c_key = url.searchParams.get('c_key');
            let hasCursor = c_is_dir !== null && c_is_link !== null && c_name !== null && c_key !== null;
            const selectClause = `
                SELECT *
                FROM files
            `;
            if (hasCursor) {
                const cursorQuery = `
                    ${selectClause}
                    WHERE parent_path = ?1
                      AND (
                        is_directory < ?2
                        OR (is_directory = ?2 AND is_link < ?3)
                        OR (is_directory = ?2 AND is_link = ?3 AND name > ?4)
                        OR (is_directory = ?2 AND is_link = ?3 AND name = ?4 AND key > ?5)
                      )
                    ORDER BY is_directory DESC,
                            is_link DESC,
                            name ASC,
                            key ASC
                    LIMIT ?6
                `;
                itemsResult = await DB.prepare(cursorQuery).bind(searchPath, parseInt(c_is_dir), parseInt(c_is_link), c_name, c_key, MAX_LIMIT).all();
            } else {
                const combinedQuery = `
                    ${selectClause}
                    WHERE parent_path = ?
                    ORDER BY is_directory DESC,
                            is_link DESC,
                            name ASC,
                            key ASC
                    LIMIT ?
                `;
                itemsResult = await DB.prepare(combinedQuery).bind(searchPath, MAX_LIMIT).all();
            }
            const items = itemsResult.results || [];
            const directories = items.filter(item => item.is_directory);
            const files = items.filter(item => !item.is_directory);
            let currentFolder = null;
            if (!hasCursor && prefix) {
                currentFolder = await DB.prepare('SELECT * FROM files WHERE key = ?').bind(prefix).first();
            }
            const annotateTargets = currentFolder ? [...items, currentFolder] : items;
            await annotateUserState(DB, user, annotateTargets);
            const lastItem = items.length > 0 ? items[items.length - 1] : null;
            const hasMore = items.length >= MAX_LIMIT;
            let responseData = {
                success: true,
                files,
                directories,
                hasMore,
                currentFolder
            };
            if (hasMore && lastItem) {
                responseData.cursor = {
                    is_dir: lastItem.is_directory === 1 || lastItem.is_directory === true ? 1 : 0,
                    is_link: lastItem.is_link === 1 || lastItem.is_link === true ? 1 : 0,
                    name: lastItem.name || '',
                    key: lastItem.key || ''
                };
            }
            return new Response(JSON.stringify(responseData), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        let currentFolder = null;
        if (!search && prefix) {
            currentFolder = await DB.prepare('SELECT * FROM files WHERE key = ?').bind(prefix).first();
        }
        const items = itemsResult.results || [];
        const annotateTargets = currentFolder ? [...items, currentFolder] : items;
        await annotateUserState(DB, user, annotateTargets);
        const directories = items.filter(item => item.is_directory);
        const files = items.filter(item => !item.is_directory);
        const totalItems = items.length;
        return new Response(JSON.stringify({
            success: true,
            files,
            directories,
            totalItems,
            currentFolder
        }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    } catch (error) {
        console.error('文件API错误:', error);
        return new Response(JSON.stringify({ success: false, error: '获取文件失败。' }), {
            status: 500,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
}
export async function onRequestPut({ request, env, waitUntil }) {
    const user = await getUserFromRequest(request, env);
    if (!user || !isAdmin(user)) {
        return new Response(JSON.stringify({ success: false, error: '需要管理员权限。' }), {
            status: 403,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const DB = env.DB;
    const R2 = env.R2_bucket;
    if (!DB || !R2) {
        return new Response(JSON.stringify({ success: false, error: '服务器配置错误。' }), {
            status: 500,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    try {
        const url = new URL(request.url);
        const action = url.searchParams.get('action');
        const body = await request.json();
        if (action === 'updateDescription') {
            const { key, description } = body;
            if (!key) {
                return new Response(JSON.stringify({ success: false, error: '缺少key。' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            const fileRecord = await DB.prepare('SELECT * FROM files WHERE key = ?').bind(key).first();
            if (!fileRecord || !(fileRecord.is_directory === 1 || fileRecord.is_directory === true)) {
                return new Response(JSON.stringify({ success: false, error: '未找到该文件夹。' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            await DB.prepare('UPDATE files SET description = ? WHERE key = ?').bind(description || null, key).run();
            await logAdminAction(env, user.id, 'update_description', 'file', fileRecord.id, '更新文件夹描述', JSON.stringify({ key }));
            await dispatchFileTask(env, waitUntil, { type: 'file', op: 'vector_refresh', fileIds: [fileRecord.id] });
            return new Response(JSON.stringify({ success: true, message: '描述已更新' }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        const { key, newName } = body;
        if (!key || !newName) {
            return new Response(JSON.stringify({ success: false, error: '缺少key或newName。' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const sanitizedNewName = sanitizeSegment(newName);
        if (!sanitizedNewName) {
            return new Response(JSON.stringify({ success: false, error: '新名称包含无效字符。' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const fileRecord = await DB.prepare('SELECT * FROM files WHERE key = ?').bind(key).first();
        if (!fileRecord) {
            return new Response(JSON.stringify({ success: false, error: '文件未找到。' }), {
                status: 404,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const parentPath = fileRecord.parent_path || '';
        const isDirectory = fileRecord.is_directory === 1 || fileRecord.is_directory === true;
        if (isDirectory) {
            const oldFolderKey = key;
            const oldFolderPath = key.endsWith('/') ? key : key + '/';
            const newFolderKey = parentPath ? `${parentPath}${sanitizedNewName}/` : `${sanitizedNewName}/`;
            if (oldFolderKey === newFolderKey || oldFolderPath === newFolderKey) {
                return new Response(JSON.stringify({ success: false, error: '新名称与原名称相同。' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const existingFolder = await DB.prepare('SELECT key FROM files WHERE key = ?').bind(newFolderKey).first();
            if (existingFolder) {
                return new Response(JSON.stringify({ success: false, error: '新名称的文件夹已存在。' }), {
                    status: 409,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const endKey = oldFolderPath.substring(0, oldFolderPath.length - 1) + '0';
            const { results: childItems } = await DB.prepare("SELECT * FROM files WHERE key >= ? AND key < ? AND key != ?").bind(oldFolderPath, endKey, oldFolderPath).all();
            if (childItems && childItems.length > MAX_SAFE_BATCH_SIZE) {
                return new Response(JSON.stringify({
                    success: false,
                    error: `该文件夹包含 ${childItems.length} 个项目，超过安全操作限制 (${MAX_SAFE_BATCH_SIZE})。为防止超时和数据丢失，请手动分批移动或联系管理员直接在数据库操作。`
                }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const batchOperations = [];
            batchOperations.push(
                DB.prepare(`
                    INSERT INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, is_link, link_url, downloads, uploader_id, likes, boost_count, description, last_verified)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `).bind(newFolderKey, sanitizedNewName, fileRecord.size, fileRecord.uploaded, fileRecord.contentType, parentPath, 1, fileRecord.is_link, fileRecord.link_url, fileRecord.downloads, fileRecord.uploader_id, fileRecord.likes, fileRecord.boost_count, fileRecord.description, fileRecord.last_verified)
            );
            batchOperations.push(DB.prepare('DELETE FROM files WHERE key = ?').bind(oldFolderKey));
            const filesToMove = (childItems || []).filter(child => {
                const isChildLink = child.is_link === 1 || child.is_link === true;
                const isChildDirectory = child.is_directory === 1 || child.is_directory === true;
                return !isChildLink && !isChildDirectory;
            });
            const r2Moves = filesToMove.map(child => ({
                from: child.key,
                to: `${newFolderKey}${child.key.substring(oldFolderPath.length)}`,
                contentType: child.contentType
            }));
            for (const child of childItems || []) {
                const relativePath = child.key.substring(oldFolderPath.length);
                const newChildKey = `${newFolderKey}${relativePath}`;
                const keyForParentCalc = child.is_directory && newChildKey.endsWith('/')
                    ? newChildKey.slice(0, -1)
                    : newChildKey;
                const newChildParentPath = keyForParentCalc.includes('/')
                    ? keyForParentCalc.substring(0, keyForParentCalc.lastIndexOf('/') + 1)
                    : '';
                batchOperations.push(
                    DB.prepare(`
                        INSERT INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, is_link, link_url, downloads, uploader_id, likes, boost_count, description, last_verified)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    `).bind(newChildKey, child.name, child.size, child.uploaded, child.contentType, newChildParentPath, child.is_directory, child.is_link, child.link_url, child.downloads, child.uploader_id, child.likes, child.boost_count, child.description, child.last_verified)
                );
                batchOperations.push(DB.prepare('UPDATE downloads SET file_key = ? WHERE file_key = ?').bind(newChildKey, child.key));
                batchOperations.push(DB.prepare('UPDATE file_reactions SET file_key = ? WHERE file_key = ?').bind(newChildKey, child.key));
                batchOperations.push(DB.prepare('UPDATE file_boosts SET file_key = ? WHERE file_key = ?').bind(newChildKey, child.key));
                batchOperations.push(DB.prepare('UPDATE favorites SET file_key = ? WHERE file_key = ?').bind(newChildKey, child.key));
                batchOperations.push(DB.prepare('DELETE FROM files WHERE key = ?').bind(child.key));
            }
            const oldFileIds = [fileRecord.id, ...(childItems || []).map(c => c.id)];
            for (let i = 0; i < batchOperations.length; i += 100) {
                const chunk = batchOperations.slice(i, i + 100);
                if (chunk.length > 0) await DB.batch(chunk);
            }
            const renameOldSubs = await DB.prepare('SELECT user_id, folder_key FROM folder_subscriptions WHERE folder_key >= ? AND folder_key < ?').bind(key, folderKeyUpperBound(key)).all();
            for (const sub of (renameOldSubs.results || [])) {
                const newSubKey = key === sub.folder_key ? newFolderKey : newFolderKey + sub.folder_key.slice(key.length);
                await DB.prepare('UPDATE folder_subscriptions SET folder_key = ? WHERE user_id = ? AND folder_key = ?').bind(newSubKey, sub.user_id, sub.folder_key).run();
            }
            const newEndKey = newFolderKey.substring(0, newFolderKey.length - 1) + '0';
            const { results: newFiles } = await DB.prepare(
                "SELECT id FROM files WHERE key = ? OR (key >= ? AND key < ?)"
            ).bind(newFolderKey, newFolderKey, newEndKey).all();
            await dispatchMoveWithVector(env, waitUntil, r2Moves, oldFileIds, (newFiles || []).map(f => f.id));
            await invalidateDirListCache(DB);
            await logAdminAction(env, user.id, 'rename_folder', 'file', fileRecord.id, '重命名文件夹', JSON.stringify({ old_key: key, new_key: newFolderKey, child_count: (childItems || []).length }));
            return new Response(JSON.stringify({ success: true, message: '文件夹重命名成功' }), {
                status: 200,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const newKey = parentPath ? `${parentPath}${sanitizedNewName}` : sanitizedNewName;
        const existing = await DB.prepare('SELECT key FROM files WHERE key = ?').bind(newKey).first();
        if (existing) {
            return new Response(JSON.stringify({ success: false, error: '新名称的文件已存在。' }), {
                status: 409,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const isLink = fileRecord.is_link === 1 || fileRecord.is_link === true;
        const oldFileId = fileRecord.id;
        await DB.batch([
            DB.prepare(`
                INSERT INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, is_link, link_url, downloads, uploader_id, likes, boost_count, description, last_verified)
                SELECT ?, ?, size, uploaded, contentType, parent_path, is_directory, is_link, link_url, downloads, uploader_id, likes, boost_count, description, last_verified
                FROM files WHERE key = ?
            `).bind(newKey, sanitizedNewName, key),
            DB.prepare('UPDATE downloads SET file_key = ? WHERE file_key = ?').bind(newKey, key),
            DB.prepare('UPDATE file_reactions SET file_key = ? WHERE file_key = ?').bind(newKey, key),
            DB.prepare('UPDATE file_boosts SET file_key = ? WHERE file_key = ?').bind(newKey, key),
            DB.prepare('UPDATE favorites SET file_key = ? WHERE file_key = ?').bind(newKey, key),
            DB.prepare('DELETE FROM files WHERE key = ?').bind(key)
        ]);
        if (!isLink) {
            const newFileRecord = await DB.prepare('SELECT id FROM files WHERE key = ?').bind(newKey).first();
            await dispatchMoveWithVector(env, waitUntil,
                [{ from: key, to: newKey, contentType: fileRecord.contentType }],
                [oldFileId],
                newFileRecord ? [newFileRecord.id] : []
            );
        } else {
            await dispatchFileTask(env, waitUntil, { type: 'file', op: 'vector_unindex', fileIds: [oldFileId] });
            const newFileRecord = await DB.prepare('SELECT id FROM files WHERE key = ?').bind(newKey).first();
            if (newFileRecord) {
                await dispatchFileTask(env, waitUntil, { type: 'file', op: 'vector_index', fileIds: [newFileRecord.id] });
            }
        }
        await logAdminAction(env, user.id, 'rename_file', 'file', oldFileId, '重命名文件', JSON.stringify({ old_key: key, new_key: newKey }));
        return new Response(JSON.stringify({ success: true, message: '重命名成功' }), {
            status: 200,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    } catch (error) {
        console.error('重命名错误:', error);
        return new Response(JSON.stringify({ success: false, error: '重命名失败：' + error.message }), {
            status: 500,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
}
export async function onRequestPost({ request, env, waitUntil }) {
    const user = await getUserFromRequest(request, env);
    const url = new URL(request.url);
    const action = url.searchParams.get('action');
    if (!user || (!isAdmin(user) && action !== 'toggleReaction' && action !== 'toggleFavorite' && action !== 'toggleSubscribe' && action !== 'subscriptions')) {
        return new Response(JSON.stringify({ success: false, error: '需要管理员权限。' }), {
            status: 403,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const DB = env.DB;
    const R2 = env.R2_bucket;
    if (!DB || !R2) {
        return new Response(JSON.stringify({ success: false, error: '服务器配置错误。' }), {
            status: 500,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    try {
        const body = await request.json();
        if (action === 'batchDelete') {
            return await handleBatchDeleteRequest(body, user, env, DB);
        }
        if (action === 'toggleReaction') {
            const { key } = body;
            if (!key) {
                return new Response(JSON.stringify({ success: false, error: '无效的参数' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            if (!checkRateLimit(getUserRateLimitKey(user, 'reaction'), 120)) {
                return new Response(JSON.stringify({ success: false, error: '操作过于频繁，请稍后再试' }), {
                    status: 429,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const existing = await DB.prepare('SELECT id FROM file_reactions WHERE user_id = ? AND file_key = ?').bind(user.id, key).first();
            let isLiked = false;
            if (existing) {
                await DB.prepare('DELETE FROM file_reactions WHERE user_id = ? AND file_key = ?').bind(user.id, key).run();
                isLiked = false;
            } else {
                await DB.prepare('INSERT INTO file_reactions (user_id, file_key) VALUES (?, ?)').bind(user.id, key).run();
                isLiked = true;
            }
            const stats = await DB.prepare('SELECT likes FROM files WHERE key = ?').bind(key).first();
            return new Response(JSON.stringify({
                success: true,
                likes: stats ? stats.likes : 0,
                isLiked: isLiked
            }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'toggleFavorite') {
            const { key } = body;
            if (!key) {
                return new Response(JSON.stringify({ success: false, error: '无效的参数' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const fileExists = await DB.prepare('SELECT id FROM files WHERE key = ?').bind(key).first();
            if (!fileExists) {
                return new Response(JSON.stringify({ success: false, error: '资源不存在或已删除' }), {
                    status: 404,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const existing = await DB.prepare('SELECT id FROM favorites WHERE user_id = ? AND file_key = ?').bind(user.id, key).first();
            let isFavorited = false;
            if (existing) {
                await DB.prepare('DELETE FROM favorites WHERE user_id = ? AND file_key = ?').bind(user.id, key).run();
                isFavorited = false;
            } else {
                const MAX_FAVORITES = 20;
                const countRow = await DB.prepare('SELECT COUNT(*) as cnt FROM favorites WHERE user_id = ?').bind(user.id).first();
                const currentCount = countRow ? (countRow.cnt || 0) : 0;
                if (currentCount >= MAX_FAVORITES) {
                    return new Response(JSON.stringify({
                        success: false,
                        error: `收藏已达上限（${MAX_FAVORITES} 条），请先在「我的收藏」中取消一些不再需要的收藏`
                    }), {
                        status: 400,
                        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                    });
                }
                await DB.prepare('INSERT INTO favorites (user_id, file_key) VALUES (?, ?)').bind(user.id, key).run();
                isFavorited = true;
            }
            return new Response(JSON.stringify({
                success: true,
                isFavorited: isFavorited
            }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'toggleSubscribe') {
            const { key } = body;
            if (!key) {
                return new Response(JSON.stringify({ success: false, error: '无效的参数' }), {
                    status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            if (!key.endsWith('/')) {
                return new Response(JSON.stringify({ success: false, error: '只能订阅文件夹' }), {
                    status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            if (!isFolderSubscribable(key)) {
                return new Response(JSON.stringify({
                    success: false,
                    error: '该文件夹层级太浅，订阅后几乎任何上传都会通知，意义不大。请进入具体课程/分类目录后再订阅。'
                }), {
                    status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const fileExists = await DB.prepare('SELECT id FROM files WHERE key = ? AND is_directory = TRUE').bind(key).first();
            if (!fileExists) {
                return new Response(JSON.stringify({ success: false, error: '文件夹不存在' }), {
                    status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const row = await DB.prepare(
                `SELECT EXISTS(SELECT 1 FROM folder_subscriptions WHERE user_id = ? AND folder_key = ?) AS existing,
                        (SELECT COUNT(*) FROM folder_subscriptions WHERE user_id = ?) AS cnt`
            ).bind(user.id, key, user.id).first();
            const existing = !!(row && row.existing === 1);
            let isSubscribed = false;
            if (existing) {
                await DB.prepare('DELETE FROM folder_subscriptions WHERE user_id = ? AND folder_key = ?').bind(user.id, key).run();
                isSubscribed = false;
            } else {
                const MAX_SUBS = 20;
                const currentCount = row ? (row.cnt || 0) : 0;
                if (currentCount >= MAX_SUBS) {
                    return new Response(JSON.stringify({ success: false, error: `订阅已达上限（${MAX_SUBS} 个）` }), {
                        status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                    });
                }
                await DB.prepare('INSERT INTO folder_subscriptions (user_id, folder_key) VALUES (?, ?)').bind(user.id, key).run();
                isSubscribed = true;
            }
            return new Response(JSON.stringify({ success: true, isSubscribed }), {
                status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        if (action === 'subscriptions') {
            const { results } = await DB.prepare(
                'SELECT folder_key, has_update FROM folder_subscriptions WHERE user_id = ? ORDER BY created_at DESC'
            ).bind(user.id).all();
            return new Response(JSON.stringify({ success: true, subscriptions: results || [] }), {
                status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const { sourceKey, destinationPath } = body;
        if (!sourceKey || destinationPath === undefined) {
            if (!action) {
                return new Response(JSON.stringify({ success: false, error: '缺少sourceKey或destinationPath。' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
        }
        const fileRecord = await DB.prepare('SELECT * FROM files WHERE key = ?').bind(sourceKey).first();
        if (!fileRecord) {
            return new Response(JSON.stringify({ success: false, error: '文件未找到。' }), {
                status: 404,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        let newParentPath = destinationPath ? sanitizePath(destinationPath) : '';
        const isDirectory = fileRecord.is_directory === 1 || fileRecord.is_directory === true;
        if (isDirectory) {
            const oldFolderPath = sourceKey.endsWith('/') ? sourceKey : sourceKey + '/';
            const folderName = fileRecord.name;
            const newFolderKey = newParentPath ? `${newParentPath}${folderName}/` : `${folderName}/`;
            if (newFolderKey.startsWith(oldFolderPath)) {
                return new Response(JSON.stringify({ success: false, error: '不能将文件夹移动到其自身或子目录中。' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            if (sourceKey === newFolderKey || oldFolderPath === newFolderKey) {
                return new Response(JSON.stringify({ success: false, error: '源和目标相同。' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const existingFolder = await DB.prepare('SELECT key FROM files WHERE key = ?').bind(newFolderKey).first();
            if (existingFolder) {
                return new Response(JSON.stringify({ success: false, error: '目标中已存在同名文件夹。' }), {
                    status: 409,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const endKey = oldFolderPath.substring(0, oldFolderPath.length - 1) + '0';
            const { results: childItems } = await DB.prepare("SELECT * FROM files WHERE key >= ? AND key < ? AND key != ?").bind(oldFolderPath, endKey, oldFolderPath).all();
            if (childItems && childItems.length > MAX_SAFE_BATCH_SIZE) {
                return new Response(JSON.stringify({
                    success: false,
                    error: `该文件夹包含 ${childItems.length} 个项目，超过安全操作限制 (${MAX_SAFE_BATCH_SIZE})。为防止超时和数据丢失，请手动分批移动或联系管理员直接在数据库操作。`
                }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const batchOperations = [];
            batchOperations.push(
                DB.prepare(`
                    INSERT INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, is_link, link_url, downloads, uploader_id, likes, boost_count, description, last_verified)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `).bind(newFolderKey, folderName, fileRecord.size, fileRecord.uploaded, fileRecord.contentType, newParentPath, 1, fileRecord.is_link, fileRecord.link_url, fileRecord.downloads, fileRecord.uploader_id, fileRecord.likes, fileRecord.boost_count, fileRecord.description, fileRecord.last_verified)
            );
            batchOperations.push(DB.prepare('DELETE FROM files WHERE key = ?').bind(sourceKey));
            const filesToMove = (childItems || []).filter(child => {
                const isChildLink = child.is_link === 1 || child.is_link === true;
                const isChildDirectory = child.is_directory === 1 || child.is_directory === true;
                return !isChildLink && !isChildDirectory;
            });
            const r2Moves = filesToMove.map(child => ({
                from: child.key,
                to: `${newFolderKey}${child.key.substring(oldFolderPath.length)}`,
                contentType: child.contentType
            }));
            for (const child of childItems || []) {
                const relativePath = child.key.substring(oldFolderPath.length);
                const newChildKey = `${newFolderKey}${relativePath}`;
                const keyForParentCalc = child.is_directory && newChildKey.endsWith('/')
                    ? newChildKey.slice(0, -1)
                    : newChildKey;
                const newChildParentPath = keyForParentCalc.includes('/')
                    ? keyForParentCalc.substring(0, keyForParentCalc.lastIndexOf('/') + 1)
                    : '';
                batchOperations.push(
                    DB.prepare(`
                        INSERT INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, is_link, link_url, downloads, uploader_id, likes, boost_count, description, last_verified)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    `).bind(newChildKey, child.name, child.size, child.uploaded, child.contentType, newChildParentPath, child.is_directory, child.is_link, child.link_url, child.downloads, child.uploader_id, child.likes, child.boost_count, child.description, child.last_verified)
                );
                batchOperations.push(DB.prepare('UPDATE downloads SET file_key = ? WHERE file_key = ?').bind(newChildKey, child.key));
                batchOperations.push(DB.prepare('UPDATE file_reactions SET file_key = ? WHERE file_key = ?').bind(newChildKey, child.key));
                batchOperations.push(DB.prepare('UPDATE file_boosts SET file_key = ? WHERE file_key = ?').bind(newChildKey, child.key));
                batchOperations.push(DB.prepare('UPDATE favorites SET file_key = ? WHERE file_key = ?').bind(newChildKey, child.key));
                batchOperations.push(DB.prepare('DELETE FROM files WHERE key = ?').bind(child.key));
            }
            const oldFileIds = [fileRecord.id, ...(childItems || []).map(c => c.id)];
            for (let i = 0; i < batchOperations.length; i += 100) {
                const chunk = batchOperations.slice(i, i + 100);
                if (chunk.length > 0) await DB.batch(chunk);
            }
            const oldSubs = await DB.prepare('SELECT user_id, folder_key FROM folder_subscriptions WHERE folder_key >= ? AND folder_key < ?').bind(sourceKey, folderKeyUpperBound(sourceKey)).all();
            for (const sub of (oldSubs.results || [])) {
                const newSubKey = sourceKey === sub.folder_key ? newFolderKey : newFolderKey + sub.folder_key.slice(sourceKey.length);
                await DB.prepare('UPDATE folder_subscriptions SET folder_key = ? WHERE user_id = ? AND folder_key = ?').bind(newSubKey, sub.user_id, sub.folder_key).run();
            }
            const newEndKey = newFolderKey.substring(0, newFolderKey.length - 1) + '0';
            const { results: newFiles } = await DB.prepare(
                "SELECT id FROM files WHERE key = ? OR (key >= ? AND key < ?)"
            ).bind(newFolderKey, newFolderKey, newEndKey).all();
            await dispatchMoveWithVector(env, waitUntil, r2Moves, oldFileIds, (newFiles || []).map(f => f.id));
            await invalidateDirListCache(DB);
            await logAdminAction(env, user.id, 'move_folder', 'file', fileRecord.id, '移动文件夹', JSON.stringify({ old_key: sourceKey, new_key: newFolderKey, child_count: (childItems || []).length }));
            return new Response(JSON.stringify({ success: true, message: '文件夹移动成功' }), {
                status: 200,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const newKey = newParentPath ? `${newParentPath}${fileRecord.name}` : fileRecord.name;
        if (sourceKey === newKey) {
            return new Response(JSON.stringify({ success: false, error: '源和目标相同。' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const existing = await DB.prepare('SELECT key FROM files WHERE key = ?').bind(newKey).first();
        if (existing) {
            return new Response(JSON.stringify({ success: false, error: '目标中文件已存在。' }), {
                status: 409,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const isLink = fileRecord.is_link === 1 || fileRecord.is_link === true;
        const oldFileId = fileRecord.id;
        await DB.batch([
            DB.prepare(`
                INSERT INTO files (key, name, size, uploaded, contentType, parent_path, is_directory, is_link, link_url, downloads, uploader_id, likes, boost_count, description, last_verified)
                SELECT ?, name, size, uploaded, contentType, ?, is_directory, is_link, link_url, downloads, uploader_id, likes, boost_count, description, last_verified
                FROM files WHERE key = ?
            `).bind(newKey, newParentPath, sourceKey),
            DB.prepare('UPDATE downloads SET file_key = ? WHERE file_key = ?').bind(newKey, sourceKey),
            DB.prepare('UPDATE file_reactions SET file_key = ? WHERE file_key = ?').bind(newKey, sourceKey),
            DB.prepare('UPDATE file_boosts SET file_key = ? WHERE file_key = ?').bind(newKey, sourceKey),
            DB.prepare('UPDATE favorites SET file_key = ? WHERE file_key = ?').bind(newKey, sourceKey),
            DB.prepare('DELETE FROM files WHERE key = ?').bind(sourceKey)
        ]);
        if (!isLink) {
            const newFileRecord = await DB.prepare('SELECT id FROM files WHERE key = ?').bind(newKey).first();
            await dispatchMoveWithVector(env, waitUntil,
                [{ from: sourceKey, to: newKey, contentType: fileRecord.contentType }],
                [oldFileId],
                newFileRecord ? [newFileRecord.id] : []
            );
        } else {
            await dispatchFileTask(env, waitUntil, { type: 'file', op: 'vector_unindex', fileIds: [oldFileId] });
            const newFileRecord = await DB.prepare('SELECT id FROM files WHERE key = ?').bind(newKey).first();
            if (newFileRecord) {
                await dispatchFileTask(env, waitUntil, { type: 'file', op: 'vector_index', fileIds: [newFileRecord.id] });
            }
        }
        await logAdminAction(env, user.id, 'move_file', 'file', oldFileId, '移动文件', JSON.stringify({ old_key: sourceKey, new_key: newKey }));
        return new Response(JSON.stringify({ success: true, message: '移动成功' }), {
            status: 200,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    } catch (error) {
        console.error('移动错误:', error);
        return new Response(JSON.stringify({ success: false, error: 'Move failed: ' + error.message }), {
            status: 500,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
}
async function handleBatchDeleteRequest(body, user, env, DB) {
    const keys = Array.isArray(body.keys) ? body.keys.filter(k => k && typeof k === 'string').map(k => k.trim()).filter(Boolean) : [];
    if (keys.length === 0) {
        return new Response(JSON.stringify({ success: false, error: '缺少keys参数。' }), {
            status: 400,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const uniqueKeys = [...new Set(keys)];
    if (uniqueKeys.length > MAX_BATCH_DELETE_KEYS) {
        return new Response(JSON.stringify({ success: false, error: `单次批量删除最多 ${MAX_BATCH_DELETE_KEYS} 项，请分批操作。` }), {
            status: 400,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const fullUser = await DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    const isSuperAdminUser = fullUser && fullUser.role === 'super_admin';
    const folderKeys = uniqueKeys.filter(k => k.endsWith('/'));
    for (const folderKey of folderKeys) {
        const endKey = folderKey.substring(0, folderKey.length - 1) + '0';
        const countResult = await DB.prepare(
            "SELECT COUNT(*) as count FROM files WHERE key >= ? AND key < ? AND key != ?"
        ).bind(folderKey, endKey, folderKey).first();
        const childCount = countResult?.count || 0;
        if (childCount > MAX_SAFE_BATCH_SIZE) {
            return new Response(JSON.stringify({
                success: false,
                error: `文件夹 "${folderKey}" 包含 ${childCount} 个项目，超过安全操作限制 (${MAX_SAFE_BATCH_SIZE})。请先进入文件夹分批删除其中内容。`
            }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
    }
    if (!isSuperAdminUser) {
        const placeholders = uniqueKeys.map(() => '?').join(',');
        const { results: existing } = await DB.prepare(
            `SELECT key, name, is_directory FROM files WHERE key IN (${placeholders})`
        ).bind(...uniqueKeys).all();
        const fileNames = (existing || []).map(r => r.name);
        const result = await DB.prepare(`
            INSERT INTO admin_requests (request_type, request_data, requested_by, status)
            VALUES (?, ?, ?, 'pending')
        `).bind('delete_file', JSON.stringify({
            keys: uniqueKeys,
            fileNames,
            count: uniqueKeys.length
        }), user.id).run();
        return new Response(JSON.stringify({
            success: true,
            pending_approval: true,
            request_id: result.meta.last_row_id,
            message: `已提交 ${uniqueKeys.length} 个删除请求，等待超级管理员审批`
        }), {
            status: 200,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const jobInfo = await enqueueDeleteKeysJob(env, uniqueKeys, user.id);
    if (!jobInfo) {
        return new Response(JSON.stringify({ success: false, error: '未配置 FILE_QUEUE 队列或任务入队失败，无法异步执行批量删除。' }), {
            status: 500,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const { jobId } = jobInfo;
    await logAdminAction(env, user.id, 'batch_delete_start', 'file', null, '提交批量删除任务', JSON.stringify({ job_id: jobId, count: uniqueKeys.length }));
    return new Response(JSON.stringify({
        success: true,
        jobId,
        count: uniqueKeys.length,
        message: `批量删除任务已提交（${uniqueKeys.length} 项），处理结果将异步生效`
    }), {
        status: 202,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
}
export async function onRequestDelete({ request, env, waitUntil }) {
    const user = await getUserFromRequest(request, env);
    if (!user || !isAdmin(user)) {
        return new Response(JSON.stringify({ success: false, error: '需要管理员权限。' }), {
            status: 403,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const DB = env.DB;
    const R2 = env.R2_bucket;
    if (!DB || !R2) {
        return new Response(JSON.stringify({ success: false, error: 'Server configuration error.' }), {
            status: 500,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    try {
        const body = await request.json();
        const { key } = body;
        if (!key) {
            return new Response(JSON.stringify({ success: false, error: '缺少文件key。' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const fullUser = await DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
        const isSuperAdminUser = fullUser && fullUser.role === 'super_admin';
        const fileRecord = await DB.prepare('SELECT * FROM files WHERE key = ?').bind(key).first();
        if (!fileRecord) {
            return new Response(JSON.stringify({ success: false, error: '文件未找到。' }), {
                status: 404,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const isDirectory = fileRecord.is_directory === 1 || fileRecord.is_directory === true;
        if (!isSuperAdminUser) {
            if (isDirectory) {
                const folderPath = key.endsWith('/') ? key : key + '/';
                const endKey = folderPath.substring(0, folderPath.length - 1) + '0';
                const countResult = await DB.prepare("SELECT COUNT(*) as count FROM files WHERE key >= ? AND key < ? AND key != ?").bind(folderPath, endKey, folderPath).first();
                const childCount = countResult.count;
                if (childCount > MAX_SAFE_BATCH_SIZE) {
                    return new Response(JSON.stringify({
                        success: false,
                        error: `文件夹 "${fileRecord.name}" 包含 ${childCount} 个项目，超过安全限制 (${MAX_SAFE_BATCH_SIZE})。无法提交删除申请，请先进入文件夹分批删除其中内容。`
                    }), {
                        status: 400,
                        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                    });
                }
            }
            const requestType = isDirectory ? 'delete_folder' : 'delete_file';
            const requestData = {
                keys: [key],
                fileNames: [fileRecord.name],
                count: 1
            };
            const result = await DB.prepare(`
                INSERT INTO admin_requests (request_type, request_data, requested_by, status)
                VALUES (?, ?, ?, 'pending')
            `).bind(requestType, JSON.stringify(requestData), user.id).run();
            return new Response(JSON.stringify({
                success: true,
                pending_approval: true,
                request_id: result.meta.last_row_id,
                message: `已提交删除请求，等待超级管理员审批`
            }), {
                status: 200,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        if (isDirectory) {
            const folderPath = key.endsWith('/') ? key : key + '/';
            const endKey = folderPath.substring(0, folderPath.length - 1) + '0';
            const { results: childItems } = await DB.prepare("SELECT id, key, is_link, is_directory FROM files WHERE key >= ? AND key < ? AND key != ?").bind(folderPath, endKey, folderPath).all();
            if (childItems && childItems.length > MAX_SAFE_BATCH_SIZE) {
                return new Response(JSON.stringify({
                    success: false,
                    error: `该文件夹包含 ${childItems.length} 个项目，超过安全操作限制 (${MAX_SAFE_BATCH_SIZE})。大量文件删除可能导致超时和数据残留，请先进入文件夹分批删除其中内容。`
                }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
                });
            }
            const filesToDelete = (childItems || []).filter(child => {
                const isChildLink = child.is_link === 1 || child.is_link === true;
                const isChildDirectory = child.is_directory === 1 || child.is_directory === true;
                return !isChildLink && !isChildDirectory;
            });
            const r2Deletes = filesToDelete.map(child => child.key);
            const fileIdsToDeleteVector = [fileRecord.id, ...(childItems || []).map(c => c.id)];
            if (childItems && childItems.length > 0) {
                const childKeys = childItems.map(c => c.key);
                for (let i = 0; i < childKeys.length; i += 90) {
                    const batch = childKeys.slice(i, i + 90);
                    const placeholders = batch.map(() => '?').join(',');
                    await DB.batch([
                        DB.prepare(`DELETE FROM files WHERE key IN (${placeholders})`).bind(...batch),
                        DB.prepare(`DELETE FROM downloads WHERE file_key IN (${placeholders})`).bind(...batch),
                        DB.prepare(`DELETE FROM file_reactions WHERE file_key IN (${placeholders})`).bind(...batch),
                        DB.prepare(`DELETE FROM file_boosts WHERE file_key IN (${placeholders})`).bind(...batch),
                        DB.prepare(`DELETE FROM favorites WHERE file_key IN (${placeholders})`).bind(...batch)
                    ]);
                }
            }
            await DB.batch([
                DB.prepare('DELETE FROM files WHERE key = ?').bind(key),
                DB.prepare('DELETE FROM downloads WHERE file_key = ?').bind(key),
                DB.prepare('DELETE FROM file_reactions WHERE file_key = ?').bind(key),
                DB.prepare('DELETE FROM file_boosts WHERE file_key = ?').bind(key),
                DB.prepare('DELETE FROM favorites WHERE file_key = ?').bind(key)
            ]);
            if (key.endsWith('/')) {
                const upper = folderKeyUpperBound(key);
                await DB.prepare('DELETE FROM folder_subscriptions WHERE folder_key >= ? AND folder_key < ?').bind(key, upper).run();
            }
            await dispatchDeleteWithVector(env, waitUntil, r2Deletes, fileIdsToDeleteVector);
            await invalidateDirListCache(DB);
            const deletedCount = (childItems?.length || 0) + 1;
            await logAdminAction(env, user.id, 'delete_folder', 'file', fileRecord.id, '删除文件夹', JSON.stringify({ key, deleted_count: deletedCount }));
            return new Response(JSON.stringify({
                success: true,
                message: `成功删除了 ${deletedCount} 个项目。`
            }), {
                status: 200,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
            });
        }
        const fileIdToDelete = fileRecord.id;
        const isLink = fileRecord.is_link === 1 || fileRecord.is_link === true;
        await DB.batch([
            DB.prepare('DELETE FROM files WHERE key = ?').bind(key),
            DB.prepare('DELETE FROM downloads WHERE file_key = ?').bind(key),
            DB.prepare('DELETE FROM file_reactions WHERE file_key = ?').bind(key),
            DB.prepare('DELETE FROM file_boosts WHERE file_key = ?').bind(key),
            DB.prepare('DELETE FROM favorites WHERE file_key = ?').bind(key)
        ]);
        if (!isLink) {
            await dispatchDeleteWithVector(env, waitUntil, [key], [fileIdToDelete]);
        } else {
            await dispatchFileTask(env, waitUntil, { type: 'file', op: 'vector_unindex', fileIds: [fileIdToDelete] });
        }
        await logAdminAction(env, user.id, isLink ? 'delete_link' : 'delete_file', 'file', fileIdToDelete, isLink ? '删除链接' : '删除文件', JSON.stringify({ key, snapshot_content: fileRecord.name }));
        return new Response(JSON.stringify({
            success: true,
            message: '删除成功。'
        }), {
            status: 200,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    } catch (error) {
        console.error('删除错误:', error);
        return new Response(JSON.stringify({ success: false, error: '删除失败：' + error.message }), {
            status: 500,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
}
export async function onRequestOptions() {
    return new Response(null, { status: 204, headers: addCorsHeaders() });
}
