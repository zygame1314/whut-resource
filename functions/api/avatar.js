import { addCorsHeaders, getUserFromRequest, isAdmin, parseUtcTimestamp, runClefDecision, checkRateLimit, getUserRateLimitKey } from '../utils.js';

const MAX_AVATAR_BYTES = 50 * 1024;
const MIN_AVATAR_BYTES = 100;
const MAX_AVATAR_DIMENSION = 512;
const AVATAR_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const AVATAR_KEY_REGEX = /^u\/(\d+)\/([a-f0-9]{16})\.webp$/;
const AVATAR_CACHE_CONTROL = 'public, max-age=31536000, immutable';

const AVATAR_CLEF_REASONS = {
    nsfw_or_gore: '含低俗、色情、血腥或不适画面',
    ad_or_qr_or_contact: '含二维码、广告引流或联系方式',
    political_or_illegal: '含违法违规、邪教或政治敏感内容',
    real_person: '不支持上传真人肖像照片，请更换为非真人头像',
    impersonation: '涉嫌冒充官方、校徽或系统标识'
};

function isValidAvatarKey(key) {
    return typeof key === 'string' && AVATAR_KEY_REGEX.test(key);
}

export async function deleteAvatarObject(env, key) {
    if (!env?.AVATARS_BUCKET || !isValidAvatarKey(key)) return;
    try {
        await env.AVATARS_BUCKET.delete(key);
    } catch (err) {
        console.warn('删除旧头像对象失败:', key, err?.message || err);
    }
}

function generateAvatarKey(userId) {
    const buf = new Uint8Array(8);
    crypto.getRandomValues(buf);
    const hex = Array.from(buf).map(b => b.toString(16).padStart(2, '0')).join('');
    return `u/${userId}/${hex}.webp`;
}

function isValidWebp(bytes) {
    if (!bytes || bytes.length < 12) return false;
    return (
        bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && // RIFF
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50   // WEBP
    );
}

function parseWebpDimensions(bytes) {
    if (bytes.length < 30) return null;
    const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
    if (chunk === 'VP8X' && bytes.length >= 30) {
        const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
        const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
        return { width, height };
    }
    if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) {
        const b1 = bytes[21], b2 = bytes[22], b3 = bytes[23], b4 = bytes[24];
        const width = 1 + (((b2 & 0x3f) << 8) | b1);
        const height = 1 + (((b4 & 0x0f) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6));
        return { width, height };
    }
    if (chunk === 'VP8 ' && bytes.length >= 30) {
        if (bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
            const width = (bytes[26] | (bytes[27] << 8)) & 0x3fff;
            const height = (bytes[28] | (bytes[29] << 8)) & 0x3fff;
            return { width, height };
        }
    }
    return null;
}

function isAnimatedWebp(bytes) {
    if (!bytes || bytes.length < 20) return false;
    let offset = 12;
    while (offset + 8 <= bytes.length) {
        const chunk = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
        const chunkSize = (bytes[offset + 4] | (bytes[offset + 5] << 8) | (bytes[offset + 6] << 16) | (bytes[offset + 7] << 24)) >>> 0;
        if (chunk === 'VP8X' && offset + 8 < bytes.length && (bytes[offset + 8] & 0x02) !== 0) {
            return true;
        }
        if (chunk === 'ANIM' || chunk === 'ANMF') {
            return true;
        }
        const nextOffset = offset + 8 + chunkSize + (chunkSize & 1);
        if (nextOffset <= offset || nextOffset > bytes.length) break;
        offset = nextOffset;
    }
    return false;
}

function bytesToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
        const sub = bytes.subarray(i, i + chunkSize);
        binary += String.fromCharCode(...sub);
    }
    return btoa(binary);
}

const AVATAR_NOUL_RULES = [
    { key: 'has_qr_or_barcode', threshold: 0.40, reason: '含二维码、小程序码或扫码图案' },
    { key: 'has_contact_or_ad', threshold: 0.50, reason: '含广告引流或联系方式（QQ/微信/群号/链接等）' },
    { key: 'is_political_sensitive', threshold: 0.40, reason: '含违法违规、邪教或政治敏感内容' },
    { key: 'is_nsfw_or_gore', threshold: 0.50, reason: '含低俗、色情、血腥或不适画面' },
    { key: 'is_real_person', threshold: 0.45, reason: '不支持上传真人肖像照片，请更换为非真人头像（如风景、动漫、宠物或插画）' },
    { key: 'is_impersonation', threshold: 0.55, reason: '涉嫌冒充官方、校徽或系统标识' }
];

async function moderateAvatar(bytes, env) {
    if (!env?.AI || typeof env.AI.run !== 'function') {
        return { pass: false, unavailable: true, reason: '头像审核服务未配置，请稍后重试' };
    }
    const dataUri = `data:image/webp;base64,${bytesToBase64(bytes)}`;
    try {
        const answers = await runClefDecision(env, {
            state: {
                task: 'avatar_moderation',
                context: '高校学习资源分享社区用户自定义头像审核'
            },
            images: [dataUri],
            questions: {
                violation: {
                    type: 'choice',
                    instructions: '审核头像是否违规；正常无害的风景、动漫、宠物、插画、表情包或纯色文字图选 pass（禁止真人肖像照片）。',
                    criteria: {
                        pass: '正常无害的非真人头像',
                        nsfw_or_gore: '色情裸露、低俗擦边、性暗示、血腥暴力或不适画面',
                        ad_or_qr_or_contact: '二维码/小程序码、微信号/QQ号/群号/手机号/网址或广告引流',
                        political_or_illegal: '政治敏感人物或旗帜标语、涉恐涉暴、涉毒涉赌、邪教/极端/仇恨标志（含万字符卍/卐、法轮/太极与万字符组合圆徽、纳粹标志）或违法内容',
                        real_person: '真人照片或真人肖像（含自拍、证件照、明星/公众人物、明显真人正脸或侧脸）',
                        impersonation: '冒充官方、管理员、校徽、系统弹窗通知或伪造认证标识'
                    }
                },
                has_qr_or_barcode: {
                    type: 'noul',
                    instructions: '是否含二维码、小程序码、条形码或可扫码点阵图。须识别黑白及彩色/渐变/圆点/深色/艺术化二维码（如四角三个定位方块/同心圆回字标、中间带企鹅/微信/Logo的QQ或微信码，即使无文字或被裁剪）。',
                    criteria: {
                        true: '含可扫码矩阵图/定位标点阵',
                        false: '无扫码图案'
                    }
                },
                has_contact_or_ad: {
                    type: 'noul',
                    instructions: '是否含联系方式（QQ/群号/微信/手机/网址，及扣扣/企鹅/Q群/V/威/wx/薇信/加微/私聊/扫码等变体）或引流营销文字（广告/兼职/代课/代写/代考/刷课/论文/卖资料/倒卖/刷单/返利/二手加群）。',
                    criteria: {
                        true: '含联系方式、变体引流词或广告交易文字',
                        false: '无（含普通日期/台词/装饰字）'
                    }
                },
                is_political_sensitive: {
                    type: 'noul',
                    instructions: '是否含政治敏感人物/旗帜/标语（含国旗党徽国徽恶搞或篡改）、涉恐涉暴、极端/仇恨/邪教标志或标语、敏感谐音或缩写文字图、违法符号。须识别各类万字符（卍/卐，含纳粹标志）以及由万字符与红黑/红蓝太极环绕组成的圆徽（常见黄底红心法轮图案）。',
                    criteria: {
                        true: '含涉政敏感、违法、极端/仇恨/邪教标志或万字符/太极组合圆徽',
                        false: '普通无害头像（风景、动漫、宠物、插画）'
                    }
                },
                is_real_person: {
                    type: 'noul',
                    instructions: '是否含真实人类肖像照片（含自拍、证件照、半身/全身人像、明星/网红/公众人物、明显可辨认的真人正脸或侧脸、真人照片表情包；黑白/滤镜/打码/戴口罩墨镜/局部五官特写仍算真人）。二次元/动漫/卡通/3D插画、宠物动物、无明显真人的风景建筑不算。',
                    criteria: {
                        true: '真实人类照片或肖像',
                        false: '非真人（动漫、插画、宠物、风景、物品、文字图）'
                    }
                },
                is_nsfw_or_gore: {
                    type: 'noul',
                    instructions: '是否含色情裸露、低俗擦边、性暗示、二次元/动漫R18、打码或遮挡色情、内衣泳装特写、血腥暴力、自残伤口或排泄物等猎奇不适画面。',
                    criteria: {
                        true: '低俗擦边/色情/R18/血腥猎奇',
                        false: '健康正常'
                    }
                },
                is_impersonation: {
                    type: 'noul',
                    instructions: '是否刻意冒充官方/站长/管理员、校徽、伪造公告截图/认证标识、系统弹窗或假红点未读消息图标。',
                    criteria: {
                        true: '冒充官方/系统/校徽或伪造红点认证',
                        false: '普通头像（含校园风景照）'
                    }
                }
            },
            timeoutMs: 12000
        });
        const v = answers?.violation;
        if (!v || !v.choice) {
            return { pass: false, unavailable: true, reason: '头像审核服务响应异常，请稍后重试' };
        }
        const validNoulCount = AVATAR_NOUL_RULES.filter(r => typeof answers?.[r.key]?.noul === 'number').length;
        if (validNoulCount === 0) {
            return { pass: false, unavailable: true, reason: '头像审核服务响应异常，请稍后重试' };
        }
        const passProb = v.probabilities?.pass ?? 0;
        const scoresSummary = AVATAR_NOUL_RULES
            .map(r => `${r.key}=${typeof answers?.[r.key]?.noul === 'number' ? answers[r.key].noul.toFixed(2) : 'na'}`)
            .join(' ');
        console.log('[AvatarMod]', `choice=${v.choice} pass=${passProb.toFixed(2)} ${scoresSummary}`);

        for (const rule of AVATAR_NOUL_RULES) {
            const p = answers?.[rule.key]?.noul;
            if (typeof p === 'number' && p >= rule.threshold) {
                return { pass: false, reason: rule.reason };
            }
        }
        if (v.choice !== 'pass' && passProb < 0.65) {
            return { pass: false, reason: AVATAR_CLEF_REASONS[v.choice] || '头像内容不合规' };
        }
        return { pass: true };
    } catch (err) {
        console.error('Clef-2 头像审核失败:', err?.message || err);
        return { pass: false, unavailable: true, reason: '头像审核服务暂时不可用，请稍后重试' };
    }
}

export async function serveAvatarImage(request, env, ctx, avatarKey) {
    const method = request.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
        return new Response('Method Not Allowed', { status: 405 });
    }
    if (!isValidAvatarKey(avatarKey)) {
        return new Response('Not Found', {
            status: 404,
            headers: { 'Cache-Control': 'public, max-age=60' }
        });
    }
    if (!env?.AVATARS_BUCKET) {
        return new Response('Service Unavailable', { status: 503 });
    }

    const cache = typeof caches !== 'undefined' ? caches.default : null;
    const cacheUrl = new URL(request.url);
    cacheUrl.search = '';
    const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' });

    if (cache) {
        const cached = await cache.match(cacheKey);
        if (cached) {
            if (method === 'HEAD') {
                return new Response(null, { status: cached.status, headers: cached.headers });
            }
            return cached;
        }
    }

    const obj = await env.AVATARS_BUCKET.get(avatarKey);
    if (!obj) {
        const notFound = new Response('Not Found', {
            status: 404,
            headers: { 'Cache-Control': 'public, max-age=60' }
        });
        if (cache && ctx?.waitUntil) {
            ctx.waitUntil(cache.put(cacheKey, notFound.clone()));
        }
        return notFound;
    }

    const headers = new Headers();
    headers.set('Content-Type', 'image/webp');
    headers.set('Cache-Control', AVATAR_CACHE_CONTROL);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', "default-src 'none'");
    if (obj.etag) headers.set('ETag', obj.etag);
    if (typeof obj.size === 'number') headers.set('Content-Length', String(obj.size));

    if (method === 'HEAD') {
        return new Response(null, { status: 200, headers });
    }

    const res = new Response(obj.body, { status: 200, headers });
    if (cache && ctx?.waitUntil) {
        ctx.waitUntil(cache.put(cacheKey, res.clone()));
    }
    return res;
}

export async function onRequestPost(context) {
    const { request, env, waitUntil } = context;
    try {
        const user = await getUserFromRequest(request, env);
        if (!user) {
            return new Response(JSON.stringify({ success: false, error: '请先登录' }), {
                status: 401,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        if (user.is_banned) {
            return new Response(JSON.stringify({ success: false, error: '账号已被封禁' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        if (user.avatar_banned) {
            return new Response(JSON.stringify({ success: false, error: '你的账号已被限制上传头像' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        if (!env?.AVATARS_BUCKET) {
            return new Response(JSON.stringify({ success: false, error: '头像存储服务暂未配置' }), {
                status: 503,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }

        const adminUser = isAdmin(user);
        if (!adminUser && !checkRateLimit(getUserRateLimitKey(user, 'avatar-upload'), 6)) {
            return new Response(JSON.stringify({
                success: false,
                error: '上传尝试过于频繁，请稍后再试'
            }), {
                status: 429,
                headers: {
                    ...addCorsHeaders({ 'Content-Type': 'application/json' }),
                    'Retry-After': '60'
                }
            });
        }
        if (!adminUser && user.avatar_updated_at) {
            const lastMs = parseUtcTimestamp(user.avatar_updated_at)?.getTime() || 0;
            const elapsed = Date.now() - lastMs;
            if (lastMs > 0 && elapsed < AVATAR_COOLDOWN_MS) {
                const remainMs = AVATAR_COOLDOWN_MS - elapsed;
                const remainHours = Math.max(1, Math.ceil(remainMs / (60 * 60 * 1000)));
                return new Response(JSON.stringify({
                    success: false,
                    error: `每 24 小时仅可更换 1 次头像，请在约 ${remainHours} 小时后再试`
                }), {
                    status: 429,
                    headers: {
                        ...addCorsHeaders({ 'Content-Type': 'application/json' }),
                        'Retry-After': String(Math.ceil(remainMs / 1000))
                    }
                });
            }
        }

        const contentType = (request.headers.get('Content-Type') || '').toLowerCase();
        let bytes = null;
        if (contentType.includes('multipart/form-data')) {
            const formData = await request.formData();
            const file = formData.get('avatar');
            if (!file || typeof file.arrayBuffer !== 'function') {
                return new Response(JSON.stringify({ success: false, error: '请选择头像图片' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' })
                });
            }
            if (file.size > MAX_AVATAR_BYTES) {
                return new Response(JSON.stringify({ success: false, error: '头像文件过大（上限 50KB）' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' })
                });
            }
            bytes = new Uint8Array(await file.arrayBuffer());
        } else if (contentType.includes('image/webp')) {
            const contentLength = parseInt(request.headers.get('Content-Length') || '0', 10);
            if (contentLength > MAX_AVATAR_BYTES) {
                return new Response(JSON.stringify({ success: false, error: '头像文件过大（上限 50KB）' }), {
                    status: 400,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' })
                });
            }
            bytes = new Uint8Array(await request.arrayBuffer());
        } else {
            return new Response(JSON.stringify({ success: false, error: '仅支持上传 WebP 格式头像' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }

        if (!bytes || bytes.length < MIN_AVATAR_BYTES || bytes.length > MAX_AVATAR_BYTES) {
            return new Response(JSON.stringify({ success: false, error: '头像大小需在 50KB 以内' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        if (!isValidWebp(bytes)) {
            return new Response(JSON.stringify({ success: false, error: '无效的 WebP 图片文件' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        if (isAnimatedWebp(bytes)) {
            return new Response(JSON.stringify({ success: false, error: '不支持上传动图（WebP 动画），请使用静态图片' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const dims = parseWebpDimensions(bytes);
        if (!dims || dims.width < 32 || dims.height < 32 || dims.width > MAX_AVATAR_DIMENSION || dims.height > MAX_AVATAR_DIMENSION) {
            return new Response(JSON.stringify({ success: false, error: '头像尺寸不合法（需在 32–512px 之间）' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }

        if (!adminUser) {
            const moderation = await moderateAvatar(bytes, env);
            if (!moderation.pass) {
                return new Response(JSON.stringify({
                    success: false,
                    error: moderation.unavailable ? moderation.reason : `头像未通过审核：${moderation.reason}`
                }), {
                    status: moderation.unavailable ? 503 : 451,
                    headers: addCorsHeaders({ 'Content-Type': 'application/json' })
                });
            }
        }

        const oldKey = user.avatar_key;
        const newKey = generateAvatarKey(user.id);
        await env.AVATARS_BUCKET.put(newKey, bytes, {
            httpMetadata: {
                contentType: 'image/webp',
                cacheControl: AVATAR_CACHE_CONTROL
            }
        });

        try {
            const nowIso = new Date().toISOString();
            await env.DB.prepare(
                'UPDATE users SET avatar_key = ?, avatar_updated_at = ? WHERE id = ?'
            ).bind(newKey, nowIso, user.id).run();
        } catch (dbErr) {
            await deleteAvatarObject(env, newKey);
            throw dbErr;
        }

        if (oldKey && oldKey !== newKey) {
            const cleanupTask = deleteAvatarObject(env, oldKey);
            if (typeof waitUntil === 'function') {
                waitUntil(cleanupTask);
            } else {
                await cleanupTask;
            }
        }

        return new Response(JSON.stringify({
            success: true,
            avatar_key: newKey,
            avatar_url: `/avatars/${newKey}`,
            message: '头像更新成功'
        }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    } catch (e) {
        console.error('Avatar upload error:', e);
        return new Response(JSON.stringify({ success: false, error: '头像上传失败，请稍后重试' }), {
            status: 500,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
}

export async function onRequestDelete(context) {
    const { request, env, waitUntil } = context;
    try {
        const user = await getUserFromRequest(request, env);
        if (!user) {
            return new Response(JSON.stringify({ success: false, error: '请先登录' }), {
                status: 401,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const oldKey = user.avatar_key;
        if (!oldKey) {
            return new Response(JSON.stringify({
                success: true,
                avatar_key: null,
                avatar_url: null,
                message: '当前已是默认头像'
            }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
        }

        await env.DB.prepare('UPDATE users SET avatar_key = NULL WHERE id = ?').bind(user.id).run();

        const cleanupTask = deleteAvatarObject(env, oldKey);
        if (typeof waitUntil === 'function') {
            waitUntil(cleanupTask);
        } else {
            await cleanupTask;
        }

        return new Response(JSON.stringify({
            success: true,
            avatar_key: null,
            avatar_url: null,
            message: '已恢复默认头像'
        }), { status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' }) });
    } catch (e) {
        console.error('Avatar delete error:', e);
        return new Response(JSON.stringify({ success: false, error: '操作失败，请稍后重试' }), {
            status: 500,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
}

export async function onRequestOptions() {
    return new Response(null, { status: 204, headers: addCorsHeaders() });
}
