import { verifyToken, requireJwtSecret, addCorsHeaders, isAdmin, isSuperAdmin, logAdminAction, cleanupAdminLogs, enqueueDeleteKeysJob } from '../utils.js';
import { deleteAvatarObject } from './avatar.js';
export async function onRequest(context) {
    const { request, env } = context;
    if (request.method === 'OPTIONS') {
        return new Response(null, { headers: addCorsHeaders() });
    }
    try {
        const user = await getUser(request, env);
        if (!user) {
            return new Response(JSON.stringify({ error: '未授权' }), {
                status: 401,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        if (request.method === 'GET') {
            return await handleGet(request, env, user);
        } else if (request.method === 'PUT') {
            return await handlePut(request, env, user);
        } else {
            return new Response('方法不被允许', { status: 405, headers: addCorsHeaders() });
        }
    } catch (e) {
        console.error('Admin management error:', e);
        return new Response(JSON.stringify({ error: e.message }), {
            status: 500,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
}
async function getUser(request, env) {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return null;
    }
    const token = authHeader.split(' ')[1];
    const payload = await verifyToken(token, requireJwtSecret(env));
    if (!payload) return null;
    return await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(payload.id).first();
}
async function handleGet(request, env, user) {
    const url = new URL(request.url);
    const action = url.searchParams.get('action');
    if (action === 'banned_users') {
        if (!isSuperAdmin(user)) {
            return new Response(JSON.stringify({ error: '需要超级管理员权限' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const limit = Math.min(parseInt(url.searchParams.get('limit')) || 20, 100);
        const cursor = url.searchParams.get('cursor');
        let query = `
            SELECT id, email, nickname, created_at
            FROM users
            WHERE is_banned = 1
        `;
        const params = [];
        if (cursor) {
            const sepIdx = cursor.lastIndexOf('|');
            if (sepIdx > 0) {
                const cursorCreatedAt = cursor.slice(0, sepIdx);
                const cursorId = parseInt(cursor.slice(sepIdx + 1));
                if (cursorCreatedAt && cursorId) {
                    query += ` AND (created_at < ? OR (created_at = ? AND id < ?))`;
                    params.push(cursorCreatedAt, cursorCreatedAt, cursorId);
                }
            }
        }
        query += ` ORDER BY created_at DESC, id DESC LIMIT ?`;
        params.push(limit + 1);
        const { results } = await env.DB.prepare(query).bind(...params).all();
        const hasMore = results.length > limit;
        const users = hasMore ? results.slice(0, limit) : results;
        let nextCursor = null;
        if (hasMore && users.length > 0) {
            const last = users[users.length - 1];
            nextCursor = `${last.created_at}|${last.id}`;
        }
        return new Response(JSON.stringify({
            success: true,
            users,
            nextCursor,
            hasMore
        }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
    if (action === 'search') {
        if (!isSuperAdmin(user)) {
            return new Response(JSON.stringify({ error: '需要超级管理员权限' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const keyword = url.searchParams.get('keyword') || '';
        if (!keyword || keyword.trim().length < 4) {
            return new Response(JSON.stringify({ error: '请输入至少4个字符的邮箱前缀' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const kw = keyword.trim().toLowerCase();
        const limit = Math.min(parseInt(url.searchParams.get('limit')) || 20, 100);
        const cursor = url.searchParams.get('cursor');
        let query = "SELECT id, email, nickname, role, is_banned, avatar_key, avatar_banned, created_at FROM users WHERE email >= ? AND email < ? AND role != 'super_admin'";
        const params = [kw, kw + '\uffff'];
        if (cursor) {
            query += " AND email > ?";
            params.push(cursor);
        }
        query += " ORDER BY email ASC LIMIT ?";
        params.push(limit + 1);
        const { results } = await env.DB.prepare(query).bind(...params).all();
        const hasMore = results.length > limit;
        const users = hasMore ? results.slice(0, limit) : results;
        const nextCursor = hasMore && users.length > 0 ? users[users.length - 1].email : null;
        return new Response(JSON.stringify({ success: true, users, nextCursor, hasMore }), {
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    if (action === 'admins') {
        if (!isSuperAdmin(user)) {
            return new Response(JSON.stringify({ error: '需要超级管理员权限' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const limit = Math.min(parseInt(url.searchParams.get('limit')) || 20, 100);
        const cursor = url.searchParams.get('cursor');
        let query = "SELECT id, email, nickname, role, is_banned, avatar_key, avatar_banned, created_at FROM users WHERE role = 'admin'";
        const params = [];
        if (cursor) {
            query += " AND id > ?";
            params.push(parseInt(cursor));
        }
        query += " ORDER BY id ASC LIMIT ?";
        params.push(limit + 1);
        const { results } = await env.DB.prepare(query).bind(...params).all();
        const hasMore = results.length > limit;
        const users = hasMore ? results.slice(0, limit) : results;
        const nextCursor = hasMore ? users[users.length - 1].id : null;
        return new Response(JSON.stringify({ success: true, users, nextCursor, hasMore }), {
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    if (action === 'pending_count') {
        if (!isAdmin(user)) {
            return new Response(JSON.stringify({ error: '需要管理员权限' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        let query = `SELECT 1 as has_pending FROM admin_requests WHERE status = 'pending'`;
        const params = [];
        if (!isSuperAdmin(user)) {
            query += ` AND requested_by = ?`;
            params.push(user.id);
        }
        query += ` LIMIT 1`;
        const result = await env.DB.prepare(query).bind(...params).first();
        return new Response(JSON.stringify({
            success: true,
            has_pending: !!result
        }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
    if (!isAdmin(user)) {
        return new Response(JSON.stringify({ error: '需要管理员权限' }), {
            status: 403,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    const status = url.searchParams.get('status') || 'all';
    const limit = Math.min(parseInt(url.searchParams.get('limit')) || 20, 200);
    const cursor = url.searchParams.get('cursor');
    let query = `
        SELECT r.*, 
               requester.nickname as requester_nickname, 
               requester.email as requester_email,
               reviewer.nickname as reviewer_nickname,
               reviewer.email as reviewer_email
        FROM admin_requests r
        LEFT JOIN users requester ON r.requested_by = requester.id
        LEFT JOIN users reviewer ON r.reviewed_by = reviewer.id
    `;
    const params = [];
    const conditions = [];
    if (status !== 'all') {
        conditions.push('r.status = ?');
        params.push(status);
    }
    if (!isSuperAdmin(user) || url.searchParams.get('mine') === 'true') {
        conditions.push('r.requested_by = ?');
        params.push(user.id);
    }
    conditions.push("r.created_at >= datetime('now', '-7 days')");
    let cursorCreatedAt = null;
    let cursorId = null;
    if (cursor) {
        const sepIdx = cursor.lastIndexOf('|');
        if (sepIdx > 0) {
            cursorCreatedAt = cursor.slice(0, sepIdx);
            cursorId = parseInt(cursor.slice(sepIdx + 1));
        }
    }
    if (cursorCreatedAt && cursorId) {
        conditions.push('(r.created_at < ? OR (r.created_at = ? AND r.id < ?))');
        params.push(cursorCreatedAt, cursorCreatedAt, cursorId);
    }
    query += ' WHERE ' + conditions.join(' AND ');
    query += ' ORDER BY r.created_at DESC, r.id DESC LIMIT ?';
    params.push(limit + 1);
    const requests = await env.DB.prepare(query).bind(...params).all();
    const rows = requests.results || [];
    const hasMore = rows.length > limit;
    const data = hasMore ? rows.slice(0, limit) : rows;
    let nextCursor = null;
    if (hasMore && data.length > 0) {
        const last = data[data.length - 1];
        nextCursor = `${last.created_at}|${last.id}`;
    }
    return new Response(JSON.stringify({
        success: true,
        data,
        nextCursor,
        hasMore
    }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
}
async function handlePut(request, env, user) {
    const contentLength = request.headers.get('Content-Length');
    if (contentLength && parseInt(contentLength) > 10240) {
        return new Response(JSON.stringify({ error: '请求体过大' }), {
            status: 413,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    const body = await request.json();
    const { action } = body;
    if (action === 'promote' || action === 'demote') {
        if (!isSuperAdmin(user)) {
            return new Response(JSON.stringify({ error: '需要超级管理员权限' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const { user_id } = body;
        if (!user_id) {
            return new Response(JSON.stringify({ error: '缺少参数' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const targetUser = await env.DB.prepare('SELECT id, email, nickname, role FROM users WHERE id = ?').bind(user_id).first();
        if (!targetUser) {
            return new Response(JSON.stringify({ error: '用户不存在' }), {
                status: 404,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        if (targetUser.role === 'super_admin') {
            return new Response(JSON.stringify({ error: '不能修改超级管理员的角色' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        if (action === 'promote') {
            if (targetUser.role === 'admin') {
                return new Response(JSON.stringify({ error: '该用户已是管理员' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' })
                });
            }
            await env.DB.prepare("UPDATE users SET role = 'admin' WHERE id = ?").bind(user_id).run();
            await logAdminAction(env, user.id, 'promote_admin', 'user', user_id, '提升为管理员', JSON.stringify({ nickname: targetUser.nickname, target_email: targetUser.email, user_id: targetUser.id }));
        } else if (action === 'demote') {
            if (targetUser.role === 'user') {
                return new Response(JSON.stringify({ error: '该用户已是普通用户' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' })
                });
            }
            await env.DB.prepare("UPDATE users SET role = 'user' WHERE id = ?").bind(user_id).run();
            await logAdminAction(env, user.id, 'demote_admin', 'user', user_id, '降级为普通用户', JSON.stringify({ nickname: targetUser.nickname, target_email: targetUser.email, user_id: targetUser.id }));
        }
        return new Response(JSON.stringify({ success: true }), {
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    if (action === 'reset_avatar' || action === 'ban_avatar' || action === 'unban_avatar') {
        if (!isAdmin(user)) {
            return new Response(JSON.stringify({ error: '需要管理员权限' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const { user_id, reason } = body;
        if (!user_id) {
            return new Response(JSON.stringify({ error: '缺少用户ID' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const targetUser = await env.DB.prepare('SELECT id, email, nickname, role, avatar_key, avatar_banned FROM users WHERE id = ?').bind(user_id).first();
        if (!targetUser) {
            return new Response(JSON.stringify({ error: '用户不存在' }), {
                status: 404,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        if ((action === 'reset_avatar' || action === 'ban_avatar') && (targetUser.role === 'admin' || targetUser.role === 'super_admin') && !isSuperAdmin(user)) {
            return new Response(JSON.stringify({ error: '无权操作管理员头像' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        if (action === 'reset_avatar') {
            await env.DB.prepare('UPDATE users SET avatar_key = NULL WHERE id = ?').bind(user_id).run();
            if (targetUser.avatar_key) {
                await deleteAvatarObject(env, targetUser.avatar_key);
            }
            await logAdminAction(env, user.id, 'reset_avatar', 'user', user_id, reason || '管理员重置用户头像', JSON.stringify({ nickname: targetUser.nickname, old_avatar_key: targetUser.avatar_key }));
        } else if (action === 'ban_avatar') {
            await env.DB.prepare('UPDATE users SET avatar_key = NULL, avatar_banned = TRUE WHERE id = ?').bind(user_id).run();
            if (targetUser.avatar_key) {
                await deleteAvatarObject(env, targetUser.avatar_key);
            }
            await logAdminAction(env, user.id, 'ban_avatar', 'user', user_id, reason || '管理员禁止用户上传头像', JSON.stringify({ nickname: targetUser.nickname, old_avatar_key: targetUser.avatar_key }));
        } else {
            await env.DB.prepare('UPDATE users SET avatar_banned = FALSE WHERE id = ?').bind(user_id).run();
            await logAdminAction(env, user.id, 'unban_avatar', 'user', user_id, reason || '管理员解除头像上传限制', JSON.stringify({ nickname: targetUser.nickname }));
        }
        return new Response(JSON.stringify({ success: true }), {
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    if (action === 'ban') {
        if (!isSuperAdmin(user)) {
            return new Response(JSON.stringify({ error: '需要超级管理员权限' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const { user_id } = body;
        if (!user_id) {
            return new Response(JSON.stringify({ error: '缺少用户ID' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const targetUser = await env.DB.prepare('SELECT id, email, nickname, role FROM users WHERE id = ?').bind(user_id).first();
        if (!targetUser) {
            return new Response(JSON.stringify({ error: '用户不存在' }), {
                status: 404,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        if (targetUser.role === 'admin' || targetUser.role === 'super_admin') {
            return new Response(JSON.stringify({ error: '无法封禁管理员' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        await env.DB.prepare('UPDATE users SET is_banned = TRUE WHERE id = ?').bind(user_id).run();
        await env.DB.prepare('DELETE FROM oauth_access_tokens WHERE user_id = ?').bind(user_id).run();
        await env.DB.prepare('DELETE FROM oauth_authorization_codes WHERE user_id = ?').bind(user_id).run();
        await logAdminAction(env, user.id, 'ban_user', 'user', user_id, '封禁用户', JSON.stringify({ nickname: targetUser.nickname, target_email: targetUser.email, user_id: targetUser.id }));
        return new Response(JSON.stringify({ success: true }), {
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    if (action === 'unban') {
        if (!isSuperAdmin(user)) {
            return new Response(JSON.stringify({ error: '需要超级管理员权限' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const { user_id } = body;
        if (!user_id) {
            return new Response(JSON.stringify({ error: '缺少用户ID' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const targetUser = await env.DB.prepare('SELECT id, email, nickname FROM users WHERE id = ?').bind(user_id).first();
        await env.DB.prepare('UPDATE users SET is_banned = FALSE WHERE id = ?').bind(user_id).run();
        await logAdminAction(env, user.id, 'unban_user', 'user', user_id, '解封用户', JSON.stringify({ nickname: targetUser ? targetUser.nickname : null, target_email: targetUser ? targetUser.email : null, user_id: user_id }));
        return new Response(JSON.stringify({ success: true }), {
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
        if (action === 'approve' || action === 'reject') {
            if (!isSuperAdmin(user)) {
                return new Response(JSON.stringify({ error: '只有超级管理员可以审批请求' }), {
                    status: 403,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' })
                });
            }
            try {
                await env.DB.prepare("DELETE FROM admin_requests WHERE created_at < datetime('now', '-7 days')").run();
            } catch (cleanupErr) {
                console.error('自动清理旧请求失败:', cleanupErr);
            }
            const { request_id, request_ids, review_note } = body;
            const MAX_REQUEST_IDS = 100;
            let idsToProcess = [];
            if (request_ids && Array.isArray(request_ids)) {
                idsToProcess = request_ids.slice(0, MAX_REQUEST_IDS);
            } else if (request_id) {
                idsToProcess = [request_id];
            } else {
                return new Response(JSON.stringify({ error: '缺少请求ID' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' })
                });
            }
            if (idsToProcess.length === 0) {
                return new Response(JSON.stringify({ success: true, count: 0, message: '未选择任何请求' }), {
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' })
                });
            }
            const newStatus = action === 'approve' ? 'approved' : 'rejected';
            const placeholders = idsToProcess.map(() => '?').join(',');
            const fetched = await env.DB.prepare(
                `SELECT * FROM admin_requests WHERE id IN (${placeholders}) AND status = ?`
            ).bind(...idsToProcess, 'pending').all();
            const adminRequests = (fetched.results || []);
            const banUnbanRequests = action === 'approve'
                ? adminRequests.filter(r => r.request_type === 'ban_user' || r.request_type === 'unban_user')
                : [];
            const guestbookIdsNeedingLookup = [];
            const allTargetUserIds = new Set();
            const guestbookIdToRequestId = new Map();
            for (const req of banUnbanRequests) {
                let data;
                try { data = JSON.parse(req.request_data); } catch { continue; }
                if (data.user_id) {
                    allTargetUserIds.add(data.user_id);
                } else if (data.guestbook_id) {
                    guestbookIdsNeedingLookup.push(data.guestbook_id);
                    guestbookIdToRequestId.set(data.guestbook_id, req.id);
                }
            }
            const guestbookUserIdMap = new Map();
            if (guestbookIdsNeedingLookup.length > 0) {
                const gbPh = guestbookIdsNeedingLookup.map(() => '?').join(',');
                const gbRes = await env.DB.prepare(
                    `SELECT id, user_id FROM guestbook WHERE id IN (${gbPh})`
                ).bind(...guestbookIdsNeedingLookup).all();
                for (const g of (gbRes.results || [])) {
                    guestbookUserIdMap.set(g.id, g.user_id);
                    if (g.user_id) allTargetUserIds.add(g.user_id);
                }
            }
            const userRoleMap = new Map();
            const targetUserIdsArr = [...allTargetUserIds];
            if (targetUserIdsArr.length > 0) {
                const uPh = targetUserIdsArr.map(() => '?').join(',');
                const uRes = await env.DB.prepare(
                    `SELECT id, role FROM users WHERE id IN (${uPh})`
                ).bind(...targetUserIdsArr).all();
                for (const u of (uRes.results || [])) {
                    userRoleMap.set(u.id, u.role);
                }
            }
            const banUnbanContext = { guestbookUserIdMap, userRoleMap, guestbookIdToRequestId };
            let successCount = 0;
            let failCount = 0;
            let accumulatedKeys = [];
            let accumulatedJobs = [];
            let errors = [];
            const BATCH_TIME_BUDGET_MS = 25000;
            const startTime = Date.now();
            for (const adminRequest of adminRequests) {
                if (Date.now() - startTime > BATCH_TIME_BUDGET_MS) {
                    errors.push(`处理超时，剩余 ${adminRequests.length - successCount - failCount} 个请求未处理`);
                    break;
                }
                try {
                    const requestDataObj = adminRequest.request_data ? JSON.parse(adminRequest.request_data) : null;
                    const logDetails = { request_type: adminRequest.request_type, review_note: review_note || null };
                    if (requestDataObj) {
                        if (requestDataObj.nickname) logDetails.nickname = requestDataObj.nickname;
                        if (requestDataObj.user_id) logDetails.user_id = requestDataObj.user_id;
                        if (requestDataObj.content_preview) logDetails.snapshot_content = requestDataObj.content_preview;
                        if (requestDataObj.email) logDetails.target_email = requestDataObj.email;
                    }
                    await env.DB.batch([
                        env.DB.prepare(`
                            UPDATE admin_requests 
                            SET status = ?, reviewed_by = ?, review_note = ?, reviewed_at = CURRENT_TIMESTAMP
                            WHERE id = ?
                        `).bind(newStatus, user.id, review_note || null, adminRequest.id),
                        env.DB.prepare(
                            'INSERT INTO admin_logs (action, target_type, target_id, reason, details, operator_id) VALUES (?, ?, ?, ?, ?, ?)'
                        ).bind(
                            action === 'approve' ? 'approve_request' : 'reject_request',
                            'admin_request', adminRequest.id,
                            action === 'approve' ? '批准请求' : '拒绝请求',
                            JSON.stringify(logDetails),
                            user.id
                        )
                    ]);
                    if (action === 'approve') {
                        try {
                            const execResult = await executeApprovedRequest(adminRequest, env, banUnbanContext, user.id);
                            if (execResult && execResult.action_required === 'delete_files_frontend') {
                                accumulatedKeys.push(...execResult.keys);
                            } else if (execResult && execResult.action_required === 'delete_files_server') {
                                accumulatedJobs.push({ jobId: execResult.jobId, count: execResult.count });
                            }
                        } catch (execErr) {
                            console.error(`Request ${adminRequest.id} execution failed:`, execErr);
                            await env.DB.prepare(`
                                UPDATE admin_requests SET status = 'pending', reviewed_by = NULL, review_note = NULL, reviewed_at = NULL
                                WHERE id = ?
                            `).bind(adminRequest.id).run();
                            await env.DB.prepare(
                                'DELETE FROM admin_logs WHERE target_type = ? AND target_id = ?'
                            ).bind('admin_request', adminRequest.id).run();
                            throw execErr;
                        }
                    }
                    successCount++;
                } catch (e) {
                    console.error(`Batch process error for ID ${adminRequest.id}:`, e);
                    failCount++;
                    errors.push(`ID ${adminRequest.id}: ${e.message}`);
                }
            }
            await cleanupAdminLogs(env);
            let executeResult = null;
            if (accumulatedJobs.length > 0) {
                executeResult = {
                    action_required: 'delete_files_server',
                    jobs: accumulatedJobs
                };
            }
            if (accumulatedKeys.length > 0) {
                executeResult = executeResult || { action_required: 'delete_files_frontend', keys: [] };
                executeResult.keys = accumulatedKeys;
            }
            const message = successCount > 0
                ? (action === 'approve' ? `成功批准 ${successCount} 个请求` : `成功拒绝 ${successCount} 个请求`)
                : `操作失败`;
            return new Response(JSON.stringify({
                success: successCount > 0,
                count: successCount,
                failCount: failCount,
                errors: errors,
                executeResult,
                message: message + (failCount > 0 ? ` (${failCount} 个失败)` : '')
            }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
    return new Response(JSON.stringify({ error: '未知操作' }), {
        status: 400,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
}
async function executeApprovedRequest(adminRequest, env, banUnbanContext = null, operatorId = null) {
    const requestData = JSON.parse(adminRequest.request_data);
    switch (adminRequest.request_type) {
        case 'delete_file':
        case 'delete_folder': {
            const keys = requestData.keys || [requestData.key];
            const jobInfo = await enqueueDeleteKeysJob(env, keys, operatorId);
            if (jobInfo) {
                return {
                    action_required: 'delete_files_server',
                    jobId: jobInfo.jobId,
                    count: jobInfo.count,
                    is_folder: adminRequest.request_type === 'delete_folder'
                };
            }
            return {
                action_required: 'delete_files_frontend',
                keys,
                is_folder: adminRequest.request_type === 'delete_folder'
            };
        }
        case 'ban_user':
            return await executeBanUser(requestData, env, banUnbanContext);
        case 'unban_user':
            return await executeUnbanUser(requestData, env, banUnbanContext);
        default:
            throw new Error(`未知的请求类型: ${adminRequest.request_type}`);
    }
}
async function executeBanUser(data, env, ctx = null) {
    const { user_id, guestbook_id } = data;
    let targetUserId = user_id;
    if (guestbook_id && !targetUserId) {
        if (ctx && ctx.guestbookUserIdMap) {
            targetUserId = ctx.guestbookUserIdMap.get(guestbook_id);
        } else {
            const guestbook = await env.DB.prepare(
                'SELECT user_id FROM guestbook WHERE id = ?'
            ).bind(guestbook_id).first();
            if (guestbook) {
                targetUserId = guestbook.user_id;
            }
        }
    }
    if (!targetUserId) {
        throw new Error('未找到目标用户');
    }
    if (ctx && ctx.userRoleMap) {
        const role = ctx.userRoleMap.get(targetUserId);
        if (role && (role === 'admin' || role === 'super_admin')) {
            throw new Error('无法封禁管理员');
        }
    } else {
        const targetUser = await env.DB.prepare(
            'SELECT role FROM users WHERE id = ?'
        ).bind(targetUserId).first();
        if (targetUser && (targetUser.role === 'admin' || targetUser.role === 'super_admin')) {
            throw new Error('无法封禁管理员');
        }
    }
    await env.DB.prepare(
        'UPDATE users SET is_banned = TRUE WHERE id = ?'
    ).bind(targetUserId).run();
    await env.DB.prepare('DELETE FROM oauth_access_tokens WHERE user_id = ?').bind(targetUserId).run();
    await env.DB.prepare('DELETE FROM oauth_authorization_codes WHERE user_id = ?').bind(targetUserId).run();
    return { banned_user_id: targetUserId };
}
async function executeUnbanUser(data, env, ctx = null) {
    const { user_id } = data;
    if (!user_id) {
        throw new Error('未指定用户ID');
    }
    await env.DB.prepare(
        'UPDATE users SET is_banned = FALSE WHERE id = ?'
    ).bind(user_id).run();
    return { unbanned_user_id: user_id };
}
export async function onRequestOptions() {
    return new Response(null, { headers: addCorsHeaders() });
}