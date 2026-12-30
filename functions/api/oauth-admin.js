import { verifyToken, requireJwtSecret, addCorsHeaders, hashPassword, isSuperAdmin, logAdminAction, expireStaleOAuthAuthorizations } from '../utils.js';

async function getUser(request, env) {
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.split(' ')[1];
    const payload = await verifyToken(token, requireJwtSecret(env));
    if (!payload) return null;
    return await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(payload.id).first();
}

function generateClientId() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const randomBytes = new Uint8Array(24);
    crypto.getRandomValues(randomBytes);
    return 'whut_' + Array.from(randomBytes, b => chars[b % chars.length]).join('');
}

async function generateClientSecret() {
    const randomBytes = new Uint8Array(32);
    crypto.getRandomValues(randomBytes);
    return Array.from(randomBytes, b => b.toString(16).padStart(2, '0')).join('');
}

function isAllowedHttpUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return false;
    try {
        const parsed = new URL(value);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
        return false;
    }
}

function parseListCursor(raw) {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.created_at === 'string' && Number.isInteger(parsed.id)) return parsed;
    } catch {
    }
    return { created_at: raw, id: null };
}

export async function onRequestGet(context) {
    const { request, env } = context;
    try {
        const user = await getUser(request, env);
        if (!user) {
            return new Response(JSON.stringify({ success: false, error: '未授权' }), { status: 401, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (!isSuperAdmin(user)) {
            return new Response(JSON.stringify({ success: false, error: '需要超级管理员权限' }), { status: 403, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        const url = new URL(request.url);
        const action = url.searchParams.get('action');
        if (action === 'list') {
            const PAGE_SIZE = 20;
            const cursor = parseListCursor(url.searchParams.get('cursor'));
            let query, binds;
            if (cursor && cursor.id !== null) {
                query = 'SELECT id, client_id, client_name, redirect_uris, description, logo_url, is_active, created_at, created_by FROM oauth_clients WHERE (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?';
                binds = [cursor.created_at, cursor.id, PAGE_SIZE + 1];
            } else if (cursor) {
                query = 'SELECT id, client_id, client_name, redirect_uris, description, logo_url, is_active, created_at, created_by FROM oauth_clients WHERE created_at < ? ORDER BY created_at DESC, id DESC LIMIT ?';
                binds = [cursor.created_at, PAGE_SIZE + 1];
            } else {
                query = 'SELECT id, client_id, client_name, redirect_uris, description, logo_url, is_active, created_at, created_by FROM oauth_clients ORDER BY created_at DESC, id DESC LIMIT ?';
                binds = [PAGE_SIZE + 1];
            }
            const clients = await env.DB.prepare(query).bind(...binds).all();
            let hasMore = (clients.results || []).length > PAGE_SIZE;
            const results = hasMore ? (clients.results || []).slice(0, PAGE_SIZE) : (clients.results || []);
            const lastClient = results[results.length - 1];
            const nextCursor = hasMore && lastClient
                ? JSON.stringify({ created_at: lastClient.created_at, id: lastClient.id })
                : null;
            const enrichedClients = await Promise.all(results.map(async (c) => {
                if (c.created_by) {
                    const creator = await env.DB.prepare('SELECT nickname, email FROM users WHERE id = ?').bind(c.created_by).first();
                    return { ...c, created_by_name: creator ? (creator.nickname || creator.email) : '未知' };
                }
                return { ...c, created_by_name: '系统' };
            }));
            return new Response(JSON.stringify({
                success: true,
                clients: enrichedClients,
                has_more: hasMore,
                next_cursor: nextCursor
            }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'detail' && url.searchParams.get('client_id')) {
            const client = await env.DB.prepare(
                'SELECT id, client_id, client_name, redirect_uris, description, logo_url, is_active, created_at, created_by FROM oauth_clients WHERE client_id = ?'
            ).bind(url.searchParams.get('client_id')).first();
            if (!client) {
                return new Response(JSON.stringify({ success: false, error: '客户端不存在' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            const recentAuthorizations = await env.DB.prepare(
                `SELECT a.id, a.scope, a.status, a.error_code, a.ip, a.created_at, a.updated_at,
                        u.nickname, u.email
                   FROM oauth_authorizations a
                   LEFT JOIN users u ON a.user_id = u.id
                  WHERE a.client_id = ?
                  ORDER BY a.created_at DESC, a.id DESC
                  LIMIT 20`
            ).bind(client.client_id).all();
            return new Response(JSON.stringify({
                success: true,
                client,
                recentAuthorizations: recentAuthorizations.results || []
            }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        return new Response(JSON.stringify({ success: false, error: '未知操作' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    } catch (e) {
        console.error('OAuth admin GET error:', e);
        return new Response(JSON.stringify({ success: false, error: e.message }), { status: 500, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
}

export async function onRequestPost(context) {
    const { request, env } = context;
    try {
        const user = await getUser(request, env);
        if (!user) {
            return new Response(JSON.stringify({ success: false, error: '未授权' }), { status: 401, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (!isSuperAdmin(user)) {
            return new Response(JSON.stringify({ success: false, error: '需要超级管理员权限' }), { status: 403, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        const body = await request.json();
        const { action } = body;
        if (action === 'create') {
            const { client_name, redirect_uris, description, logo_url } = body;
            if (!client_name || !redirect_uris) {
                return new Response(JSON.stringify({ success: false, error: '客户端名称和回调地址不能为空' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            const uriList = (typeof redirect_uris === 'string' ? redirect_uris : '').split(',').map(u => u.trim()).filter(Boolean);
            if (uriList.length === 0) {
                return new Response(JSON.stringify({ success: false, error: '客户端名称和回调地址不能为空' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            for (const uri of uriList) {
                if (!isAllowedHttpUrl(uri)) {
                    return new Response(JSON.stringify({ success: false, error: `无效的回调地址: ${uri}` }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
                }
            }
            const logo = typeof logo_url === 'string' ? logo_url.trim() : '';
            if (logo && !isAllowedHttpUrl(logo)) {
                return new Response(JSON.stringify({ success: false, error: `无效的 Logo URL: ${logo}` }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            const clientId = generateClientId();
            const clientSecret = await generateClientSecret();
            const secretHash = await hashPassword(clientSecret, env.SALT);
            await env.DB.prepare(
                'INSERT INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris, description, logo_url, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'
            ).bind(clientId, secretHash, client_name.trim(), uriList.join(','), description || '', logo, user.id).run();
            await logAdminAction(env, user.id, 'oauth_client_create', 'oauth_client', clientId, `创建OAuth客户端: ${client_name} (${clientId})`, JSON.stringify({ client_name: client_name.trim(), client_id: clientId, redirect_uris: uriList.join(',') }));
            return new Response(JSON.stringify({
                success: true,
                client: { client_id: clientId, client_secret: clientSecret, client_name: client_name.trim(), redirect_uris: uriList.join(','), description: description || '', logo_url: logo },
                message: '请妥善保管 client_secret，此为唯一一次展示机会'
            }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'reset_secret') {
            const { client_id } = body;
            if (!client_id) {
                return new Response(JSON.stringify({ success: false, error: '缺少 client_id' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            const client = await env.DB.prepare('SELECT * FROM oauth_clients WHERE client_id = ?').bind(client_id).first();
            if (!client) {
                return new Response(JSON.stringify({ success: false, error: '客户端不存在' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            const newSecret = await generateClientSecret();
            const secretHash = await hashPassword(newSecret, env.SALT);
            await env.DB.prepare('UPDATE oauth_clients SET client_secret_hash = ? WHERE client_id = ?').bind(secretHash, client_id).run();
            await logAdminAction(env, user.id, 'oauth_client_reset_secret', 'oauth_client', client_id, `重置OAuth客户端密钥: ${client.client_name} (${client_id})`, JSON.stringify({ client_name: client.client_name, client_id }));
            return new Response(JSON.stringify({
                success: true,
                client_secret: newSecret,
                message: '请妥善保管新的 client_secret，此为唯一一次展示机会'
            }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'toggle') {
            const { client_id } = body;
            if (!client_id) {
                return new Response(JSON.stringify({ success: false, error: '缺少 client_id' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            const client = await env.DB.prepare('SELECT * FROM oauth_clients WHERE client_id = ?').bind(client_id).first();
            if (!client) {
                return new Response(JSON.stringify({ success: false, error: '客户端不存在' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            const newActive = !client.is_active;
            await env.DB.prepare('UPDATE oauth_clients SET is_active = ? WHERE client_id = ?').bind(newActive ? 1 : 0, client_id).run();
            await logAdminAction(env, user.id, 'oauth_client_toggle', 'oauth_client', client_id, `${newActive ? '启用' : '禁用'}OAuth客户端: ${client.client_name} (${client_id})`, JSON.stringify({ client_name: client.client_name, client_id, is_active: newActive }));
            return new Response(JSON.stringify({ success: true, is_active: newActive }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'update') {
            const { client_id, client_name, redirect_uris, description, logo_url } = body;
            if (!client_id) {
                return new Response(JSON.stringify({ success: false, error: '缺少 client_id' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            const client = await env.DB.prepare('SELECT * FROM oauth_clients WHERE client_id = ?').bind(client_id).first();
            if (!client) {
                return new Response(JSON.stringify({ success: false, error: '客户端不存在' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            const updates = [];
            const binds = [];
            const changedFields = [];
            if (client_name !== undefined) {
                const name = typeof client_name === 'string' ? client_name.trim() : '';
                if (!name) {
                    return new Response(JSON.stringify({ success: false, error: '客户端名称不能为空' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
                }
                if (name !== client.client_name) {
                    updates.push('client_name = ?');
                    binds.push(name);
                    changedFields.push('client_name');
                }
            }
            if (redirect_uris !== undefined) {
                const uriList = (typeof redirect_uris === 'string' ? redirect_uris : '').split(',').map(u => u.trim()).filter(Boolean);
                if (uriList.length === 0) {
                    return new Response(JSON.stringify({ success: false, error: '回调地址不能为空' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
                }
                for (const uri of uriList) {
                    if (!isAllowedHttpUrl(uri)) {
                        return new Response(JSON.stringify({ success: false, error: `无效的回调地址: ${uri}` }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
                    }
                }
                const normalized = uriList.join(',');
                if (normalized !== client.redirect_uris) {
                    updates.push('redirect_uris = ?');
                    binds.push(normalized);
                    changedFields.push('redirect_uris');
                }
            }
            if (description !== undefined) {
                const desc = typeof description === 'string' ? description.trim() : '';
                if (desc !== (client.description || '')) {
                    updates.push('description = ?');
                    binds.push(desc);
                    changedFields.push('description');
                }
            }
            if (logo_url !== undefined) {
                const logo = typeof logo_url === 'string' ? logo_url.trim() : '';
                if (logo && !isAllowedHttpUrl(logo)) {
                    return new Response(JSON.stringify({ success: false, error: `无效的 Logo URL: ${logo}` }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
                }
                if (logo !== (client.logo_url || '')) {
                    updates.push('logo_url = ?');
                    binds.push(logo);
                    changedFields.push('logo_url');
                }
            }
            if (updates.length === 0) {
                return new Response(JSON.stringify({ success: false, error: '没有需要更新的字段' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            binds.push(client_id);
            await env.DB.prepare(`UPDATE oauth_clients SET ${updates.join(', ')} WHERE client_id = ?`).bind(...binds).run();
            await logAdminAction(env, user.id, 'oauth_client_update', 'oauth_client', client_id, `更新OAuth客户端: ${client.client_name} (${client_id})`, JSON.stringify({ client_id, client_name: client.client_name, changed_fields: changedFields }));
            const updated = await env.DB.prepare(
                'SELECT client_id, client_name, redirect_uris, description, logo_url, is_active FROM oauth_clients WHERE client_id = ?'
            ).bind(client_id).first();
            return new Response(JSON.stringify({ success: true, message: '更新成功', client: updated, changed_fields: changedFields }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'delete') {
            const { client_id } = body;
            if (!client_id) {
                return new Response(JSON.stringify({ success: false, error: '缺少 client_id' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            const client = await env.DB.prepare('SELECT * FROM oauth_clients WHERE client_id = ?').bind(client_id).first();
            if (!client) {
                return new Response(JSON.stringify({ success: false, error: '客户端不存在' }), { status: 404, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            await env.DB.prepare('DELETE FROM oauth_access_tokens WHERE client_id = ?').bind(client_id).run();
            await env.DB.prepare('DELETE FROM oauth_authorization_codes WHERE client_id = ?').bind(client_id).run();
            await env.DB.prepare('DELETE FROM oauth_authorizations WHERE client_id = ?').bind(client_id).run();
            await env.DB.prepare('DELETE FROM oauth_clients WHERE client_id = ?').bind(client_id).run();
            await logAdminAction(env, user.id, 'oauth_client_delete', 'oauth_client', client_id, `删除OAuth客户端: ${client.client_name} (${client_id})`, JSON.stringify({ client_name: client.client_name, client_id }));
            return new Response(JSON.stringify({ success: true, message: '客户端已删除' }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'revoke_tokens') {
            const { client_id } = body;
            if (!client_id) {
                return new Response(JSON.stringify({ success: false, error: '缺少 client_id' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
            }
            const result = await env.DB.prepare('DELETE FROM oauth_access_tokens WHERE client_id = ?').bind(client_id).run();
            await logAdminAction(env, user.id, 'oauth_revoke_tokens', 'oauth_client', client_id, `撤销OAuth客户端所有令牌: ${client_id}, 影响行数: ${result.meta?.changes || 0}`, JSON.stringify({ client_id, revoked_count: result.meta?.changes || 0 }));
            return new Response(JSON.stringify({ success: true, message: '已撤销该客户端的所有令牌' }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        if (action === 'cleanup') {
            const now = new Date().toISOString();
            const expiredCodes = await env.DB.prepare('DELETE FROM oauth_authorization_codes WHERE expires_at < ?').bind(now).run();
            const expiredTokens = await env.DB.prepare('DELETE FROM oauth_access_tokens WHERE expires_at < ?').bind(now).run();
            await expireStaleOAuthAuthorizations(env);
            return new Response(JSON.stringify({
                success: true,
                message: `清理完成：删除 ${expiredCodes.meta?.changes || 0} 条过期授权码，${expiredTokens.meta?.changes || 0} 条过期令牌`
            }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }
        return new Response(JSON.stringify({ success: false, error: '未知操作' }), { status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    } catch (e) {
        console.error('OAuth admin POST error:', e);
        return new Response(JSON.stringify({ success: false, error: e.message }), { status: 500, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    }
}

export async function onRequestOptions() {
    return new Response(null, { status: 204, headers: addCorsHeaders() });
}