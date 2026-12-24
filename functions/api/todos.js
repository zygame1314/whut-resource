import { verifyToken, requireJwtSecret, addCorsHeaders, isAdmin, isSuperAdmin, logAdminAction, createNotification } from '../utils.js';
import {
    createOrMergeTodoSmart,
    parseTodoAliases,
    normalizeTodoKey,
    mergeTodos,
    findDuplicateTodoGroups,
    autoArchiveStaleTodos,
    queuePendingTodosRecheck
} from '../todo-ai.js';

export async function onRequest(context) {
    const { request, env } = context;
    if (request.method === 'OPTIONS') {
        return new Response(null, { headers: addCorsHeaders() });
    }
    try {
        if (request.method === 'GET') {
            return await handleGet(request, env);
        } else if (request.method === 'POST') {
            return await handlePost(request, env);
        } else if (request.method === 'PUT') {
            return await handlePut(request, env);
        } else if (request.method === 'DELETE') {
            return await handleDelete(request, env);
        }
        return new Response(JSON.stringify({ error: '方法不允许' }), {
            status: 405,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    } catch (e) {
        console.error('Todos API 错误:', e);
        return new Response(JSON.stringify({ error: e.message }), {
            status: 500,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
}

async function getUser(request, env) {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.split(' ')[1];
    const payload = await verifyToken(token, requireJwtSecret(env));
    if (!payload) return null;
    return await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(payload.id).first();
}

async function handleGet(request, env) {
    const user = await getUser(request, env);
    if (!user) {
        return new Response(JSON.stringify({ error: '请先登录' }), {
            status: 401,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    if (!isAdmin(user)) {
        return new Response(JSON.stringify({ error: '需要管理员权限' }), {
            status: 403,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    const url = new URL(request.url);
    const action = url.searchParams.get('action');
    if (action === 'pending_exists') {
        const row = await env.DB.prepare(`
            SELECT
                COUNT(*) AS pending_count,
                SUM(CASE WHEN COALESCE(cnt, 0) >= 2 THEN 1 ELSE 0 END) AS hot_count
            FROM todos t
            LEFT JOIN (SELECT todo_id, COUNT(*) AS cnt FROM todo_guestbook GROUP BY todo_id) tg ON t.id = tg.todo_id
            WHERE t.status = 'pending'
        `).first();
        const pendingCount = row?.pending_count || 0;
        return new Response(JSON.stringify({
            success: true,
            has_pending: pendingCount > 0,
            pending_count: pendingCount,
            hot_count: row?.hot_count || 0
        }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
    if (action === 'suggest_duplicates') {
        const groups = await findDuplicateTodoGroups(env);
        return new Response(JSON.stringify({
            success: true,
            groups
        }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
    const status = url.searchParams.get('status') || 'pending';
    const validStatuses = ['pending', 'resolved', 'archived', 'all'];
    const statusFilter = validStatuses.includes(status) ? status : 'pending';
    const sort = url.searchParams.get('sort') === 'time' ? 'time' : 'hot';
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '20'), 50);
    const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0') || 0);
    const cursorStr = url.searchParams.get('cursor') || null;

    let cursorObj = null;
    if (cursorStr) {
        try { cursorObj = JSON.parse(atob(cursorStr)); } catch (e) { cursorObj = null; }
    }

    const whereParts = [];
    const params = [];

    if (statusFilter !== 'all') {
        whereParts.push('t.status = ?');
        params.push(statusFilter);
    }

    let query;
    let useOffset = false;
    if (sort === 'hot' && statusFilter !== 'resolved') {
        useOffset = true;
        const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
        query = `
            SELECT t.*, COALESCE(tg.cnt, 0) AS guestbook_count,
                   COALESCE(t.last_requested_at, t.created_at) AS active_at
            FROM todos t
            LEFT JOIN (SELECT todo_id, COUNT(*) AS cnt FROM todo_guestbook GROUP BY todo_id) tg ON t.id = tg.todo_id
            ${whereClause}
            ORDER BY guestbook_count DESC, active_at DESC, t.id DESC
            LIMIT ? OFFSET ?
        `;
        params.push(limit + 1, offset);
    } else {
        if (cursorObj && cursorObj.c && cursorObj.i) {
            whereParts.push('(t.created_at < ? OR (t.created_at = ? AND t.id < ?))');
            params.push(cursorObj.c, cursorObj.c, cursorObj.i);
        }
        const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
        query = `
            SELECT t.*, COALESCE(tg.cnt, 0) AS guestbook_count,
                   COALESCE(t.last_requested_at, t.created_at) AS active_at
            FROM todos t
            LEFT JOIN (SELECT todo_id, COUNT(*) AS cnt FROM todo_guestbook GROUP BY todo_id) tg ON t.id = tg.todo_id
            ${whereClause}
            ORDER BY t.created_at DESC, t.id DESC
            LIMIT ?
        `;
        params.push(limit + 1);
    }

    const result = await env.DB.prepare(query).bind(...params).all();
    const rows = result.results || [];
    const hasMore = rows.length > limit;
    const pageItems = hasMore ? rows.slice(0, limit) : rows;

    let nextCursor = null;
    if (hasMore && pageItems.length > 0) {
        if (useOffset) {
            nextCursor = String(offset + pageItems.length);
        } else {
            const lastItem = pageItems[pageItems.length - 1];
            const cd = { c: lastItem.created_at, i: lastItem.id };
            nextCursor = btoa(JSON.stringify(cd));
        }
    }

    let todosWithMessages = [];
    if (pageItems.length > 0) {
        const todoIds = pageItems.map(t => t.id);
        const ph = todoIds.map(() => '?').join(',');
        const allMessages = await env.DB.prepare(
            `SELECT tg.todo_id, g.id, g.content, g.status as guestbook_status, g.created_at, u.nickname, u.role FROM todo_guestbook tg JOIN guestbook g ON tg.guestbook_id = g.id LEFT JOIN users u ON g.user_id = u.id WHERE tg.todo_id IN (${ph}) ORDER BY g.created_at ASC`
        ).bind(...todoIds).all();
        const msgMap = {};
        for (const m of (allMessages.results || [])) {
            if (!msgMap[m.todo_id]) msgMap[m.todo_id] = [];
            msgMap[m.todo_id].push(m);
        }
        todosWithMessages = pageItems.map(t => ({
            ...t,
            aliases: parseTodoAliases(t.aliases),
            guestbook_count: t.guestbook_count ?? (msgMap[t.id] || []).length,
            messages: msgMap[t.id] || []
        }));
    }

    const statsRow = await env.DB.prepare(`
        SELECT
            SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
            SUM(CASE WHEN status = 'archived' THEN 1 ELSE 0 END) AS archived_count,
            SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolved_count
        FROM todos
    `).first();

    return new Response(JSON.stringify({
        success: true,
        todos: todosWithMessages,
        nextCursor,
        hasMore,
        sort,
        stats: {
            pending_count: statsRow?.pending_count || 0,
            archived_count: statsRow?.archived_count || 0,
            resolved_count: statsRow?.resolved_count || 0
        }
    }), {
        headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
}

async function handlePost(request, env) {
    const user = await getUser(request, env);
    if (!user) {
        return new Response(JSON.stringify({ error: '请先登录' }), {
            status: 401,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    if (!isAdmin(user)) {
        return new Response(JSON.stringify({ error: '需要管理员权限' }), {
            status: 403,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    const body = await request.json();
    if (body.action === 'ai_organize') {
        const cleanup = await autoArchiveStaleTodos(env, 30);
        const recheck = await queuePendingTodosRecheck(env, { limit: 40 });
        const duplicateGroups = await findDuplicateTodoGroups(env);
        return new Response(JSON.stringify({
            success: true,
            orphans_removed: cleanup.orphansRemoved,
            archived_count: cleanup.archivedCount,
            checked_todos: recheck.checkedTodos,
            matched_todos: recheck.matchedTodos || 0,
            queued_messages: recheck.queuedMessages,
            duplicate_groups: duplicateGroups
        }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
    const { category, description, guestbook_ids } = body;
    if (!category || !category.trim()) {
        return new Response(JSON.stringify({ error: '分类不能为空' }), {
            status: 400,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    const trimmedCategory = category.trim().substring(0, 100);
    const trimmedDescription = (description || '').trim().substring(0, 500);

    const created = await createOrMergeTodoSmart(null, trimmedCategory, trimmedDescription, env, { useClef: true });
    let todoId = created?.todoId;
    if (!todoId) {
        const insertResult = await env.DB.prepare(
            'INSERT INTO todos (category, description, normalized_key, status, last_requested_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)'
        ).bind(trimmedCategory, trimmedDescription || null, normalizeTodoKey(trimmedCategory) || null, 'pending').run();
        todoId = insertResult.meta.last_row_id;
    }

    const linkedIds = [];
    if (guestbook_ids && Array.isArray(guestbook_ids)) {
        for (const gid of guestbook_ids) {
            const exists = await env.DB.prepare(
                'SELECT 1 FROM guestbook WHERE id = ?'
            ).bind(gid).first();
            if (!exists) continue;
            const alreadyLinked = await env.DB.prepare(
                'SELECT 1 FROM todo_guestbook WHERE todo_id = ? AND guestbook_id = ?'
            ).bind(todoId, gid).first();
            if (alreadyLinked) continue;
            await env.DB.prepare(
                'INSERT INTO todo_guestbook (todo_id, guestbook_id) VALUES (?, ?)'
            ).bind(todoId, gid).run();
            linkedIds.push(gid);
        }
    }

    const todo = await env.DB.prepare('SELECT * FROM todos WHERE id = ?').bind(todoId).first();
    const messages = await env.DB.prepare(
        'SELECT g.id, g.content, g.status as guestbook_status, g.created_at, u.nickname, u.role FROM todo_guestbook tg JOIN guestbook g ON tg.guestbook_id = g.id LEFT JOIN users u ON g.user_id = u.id WHERE tg.todo_id = ? ORDER BY g.created_at ASC'
    ).bind(todoId).all();

    return new Response(JSON.stringify({
        success: true,
        todo: { ...todo, messages: messages.results || [], guestbook_count: (messages.results || []).length }
    }), {
        headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
}

async function handlePut(request, env) {
    const user = await getUser(request, env);
    if (!user) {
        return new Response(JSON.stringify({ error: '请先登录' }), {
            status: 401,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    if (!isAdmin(user)) {
        return new Response(JSON.stringify({ error: '需要管理员权限' }), {
            status: 403,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    const body = await request.json();
    const { id, action } = body;
    if (!id || !action) {
        return new Response(JSON.stringify({ error: '缺少参数' }), {
            status: 400,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    const todo = await env.DB.prepare('SELECT * FROM todos WHERE id = ?').bind(id).first();
    if (!todo) {
        return new Response(JSON.stringify({ error: '待办不存在' }), {
            status: 404,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }

    if (action === 'resolve') {
        await env.DB.prepare(
            'UPDATE todos SET status = ?, resolved_at = CURRENT_TIMESTAMP, resolved_by = ? WHERE id = ?'
        ).bind('resolved', user.id, id).run();
        const linkedMessages = await env.DB.prepare(
            'SELECT guestbook_id FROM todo_guestbook WHERE todo_id = ?'
        ).bind(id).all();
        const resolvedIds = [];
        const toNotifyIds = [];
        for (const row of (linkedMessages.results || [])) {
            const gb = await env.DB.prepare(
                'SELECT id, user_id, status FROM guestbook WHERE id = ?'
            ).bind(row.guestbook_id).first();
            if (!gb) continue;
            if (gb.status !== 'resolved') {
                await env.DB.prepare(
                    "UPDATE guestbook SET status = 'resolved', reject_reason = NULL, ai_handled = 0, is_hidden = 0 WHERE id = ?"
                ).bind(row.guestbook_id).run();
                resolvedIds.push(row.guestbook_id);
                if (gb.user_id && gb.user_id !== user.id) {
                    toNotifyIds.push({ id: gb.id, userId: gb.user_id });
                }
            }
        }
        await logAdminAction(env, user.id, 'resolve_todo', 'todo', id, `解决待办「${todo.category}」，关联留言: ${resolvedIds.join(', ')}`, null);
        for (const n of toNotifyIds) {
            await createNotification(env, {
                userId: n.userId,
                type: 'guestbook_reply',
                title: '你的留言已被解决',
                body: `已随待办「${todo.category}」一并处理`,
                link: `#gb-${n.id}`,
                payload: { guestbookId: n.id, todoId: id, todoCategory: todo.category }
            });
        }
        return new Response(JSON.stringify({
            success: true,
            resolved_guestbook_ids: resolvedIds
        }), { headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }

    if (action === 'archive') {
        await env.DB.prepare(
            "UPDATE todos SET status = 'archived' WHERE id = ?"
        ).bind(id).run();
        await logAdminAction(env, user.id, 'archive_todo', 'todo', id, `归档待办「${todo.category}」`, null);
        return new Response(JSON.stringify({ success: true }), {
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }

    if (action === 'merge') {
        const sourceIds = Array.isArray(body.source_ids) ? body.source_ids : [];
        if (sourceIds.length === 0) {
            return new Response(JSON.stringify({ error: '缺少待合并的源待办ID' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const merged = await mergeTodos(env, id, sourceIds, user.id);
        return new Response(JSON.stringify({ success: true, ...merged }), {
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }

    if (action === 'unresolve') {
        await env.DB.prepare(
            "UPDATE todos SET status = 'pending', resolved_at = NULL, resolved_by = NULL, last_requested_at = CURRENT_TIMESTAMP WHERE id = ?"
        ).bind(id).run();
        await logAdminAction(env, user.id, 'unresolve_todo', 'todo', id, `重新打开待办「${todo.category}」`, null);
        return new Response(JSON.stringify({ success: true }), {
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }

    if (action === 'add_message') {
        const { guestbook_id } = body;
        if (!guestbook_id) {
            return new Response(JSON.stringify({ error: '缺少留言ID' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const msgExists = await env.DB.prepare('SELECT 1 FROM guestbook WHERE id = ?').bind(guestbook_id).first();
        if (!msgExists) {
            return new Response(JSON.stringify({ error: '留言不存在' }), {
                status: 404,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const alreadyLinked = await env.DB.prepare(
            'SELECT 1 FROM todo_guestbook WHERE todo_id = ? AND guestbook_id = ?'
        ).bind(id, guestbook_id).first();
        if (alreadyLinked) {
            return new Response(JSON.stringify({ error: '该留言已关联到此待办' }), {
                status: 409,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        await env.DB.prepare(
            'INSERT INTO todo_guestbook (todo_id, guestbook_id) VALUES (?, ?)'
        ).bind(id, guestbook_id).run();
        return new Response(JSON.stringify({ success: true }), {
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }

    if (action === 'remove_message') {
        const { guestbook_id } = body;
        if (!guestbook_id) {
            return new Response(JSON.stringify({ error: '缺少留言ID' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        await env.DB.prepare(
            'DELETE FROM todo_guestbook WHERE todo_id = ? AND guestbook_id = ?'
        ).bind(id, guestbook_id).run();
        return new Response(JSON.stringify({ success: true }), {
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }

    if (action === 'update') {
        const { category: newCategory, description: newDescription } = body;
        if (newCategory !== undefined) {
            const trimmedCat = (newCategory || '').trim().substring(0, 100);
            if (!trimmedCat) {
                return new Response(JSON.stringify({ error: '分类不能为空' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' })
                });
            }
            await env.DB.prepare('UPDATE todos SET category = ?, normalized_key = ? WHERE id = ?').bind(trimmedCat, normalizeTodoKey(trimmedCat) || null, id).run();
        }
        if (newDescription !== undefined) {
            const trimmedDesc = (newDescription || '').trim().substring(0, 500);
            await env.DB.prepare('UPDATE todos SET description = ? WHERE id = ?').bind(trimmedDesc || null, id).run();
        }
        const updatedTodo = await env.DB.prepare('SELECT * FROM todos WHERE id = ?').bind(id).first();
        return new Response(JSON.stringify({ success: true, todo: updatedTodo }), {
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }

    return new Response(JSON.stringify({ error: '未知操作' }), {
        status: 400,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
}

async function handleDelete(request, env) {
    const user = await getUser(request, env);
    if (!user) {
        return new Response(JSON.stringify({ error: '请先登录' }), {
            status: 401,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    if (!isAdmin(user)) {
        return new Response(JSON.stringify({ error: '需要管理员权限' }), {
            status: 403,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    const url = new URL(request.url);
    const id = url.searchParams.get('id');
    if (!id) {
        return new Response(JSON.stringify({ error: '缺少待办ID' }), {
            status: 400,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    const todo = await env.DB.prepare('SELECT * FROM todos WHERE id = ?').bind(id).first();
    if (!todo) {
        return new Response(JSON.stringify({ error: '待办不存在' }), {
            status: 404,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    await env.DB.prepare('DELETE FROM todo_guestbook WHERE todo_id = ?').bind(id).run();
    await env.DB.prepare('DELETE FROM todos WHERE id = ?').bind(id).run();
    await logAdminAction(env, user.id, 'delete_todo', 'todo', id, `删除待办「${todo.category}」`, null);
    return new Response(JSON.stringify({ success: true }), {
        headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
}