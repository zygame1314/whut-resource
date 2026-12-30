import { hashPassword, verifyPasswordHash, passwordNeedsRehash, signToken, verifyToken, requireJwtSecret, addCorsHeaders, isAdmin, fetchAIChat, runClefDecision, getUserFromRequest, checkRateLimit, getUserRateLimitKey, getRequestRateLimitKey, parseUtcTimestamp, getClientIp, ensureDeviceCookie, withDeviceCookieHeader, DEFAULT_USER_QUOTA_LIMIT, getEffectiveQuotaLimit, isNewUserQuotaCapped, getBeijingToday, verifyPowGatewayToken, getBatchPolicy, getBatchUsageToday } from '../utils.js';
import { verifyWHUTCredentials, refreshSsoCaptcha, verifySsoSmsCode } from './sso-utils.js';
const MIN_BITS = 16;
const MAX_BITS = 21;
const HIGH_RISK_MIN_BITS = 18;

const BIND_FIELDS = {
  'prepare-register': b => [b.emailPrefix],
  'prepare-reset': b => [b.email],
  'prepare-change-email': b => [b.newEmail]
};

async function computePowBind(action, body) {
  const extract = BIND_FIELDS[action];
  if (!extract) return '';
  const fields = extract(body || {});
  const msg = [action, ...fields.map(f => f == null ? '' : String(f))].join('|');
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(msg));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function verifyGatewayToken({ token, action, bind, minBits }, env) {
  return await verifyPowGatewayToken({ token, action, bind, minBits }, env);
}
const NICKNAME_MODERATION_PROMPT = `严格审核昵称，命中任一即拒绝：
- 辱骂/人身攻击/地域黑/性别歧视/色情低俗/擦边/性暗示/谐音脏话/暴恐/违法/政治敏感 → REJECT:违规或不雅内容
- 广告推广/引流带货/代理/加群关注，或含QQ/微信/手机/网址/加我/私聊 → REJECT:含广告或联系方式
- 冒充官方/管理员/系统/客服/老师/学校/通知公告，或用【】《》「」[]伪装官方标签/系统弹窗/紧急通知 → REJECT:冒充官方身份
- 诱导点击/钓鱼诈骗/中奖/免费领/兼职/刷单/贷款 → REJECT:涉嫌欺诈诱导
- 单字母/单数字或纯乱码 → REJECT:无效昵称

正常无害的普通用户名 → PASS。
仅输出一行 PASS 或 REJECT:原因(≤15字)，禁输出其他内容。`;
const NICKNAME_CLEF_REASONS = {
  abuse_or_nsfw: '含违规或不雅内容',
  ad_or_contact: '含广告或联系方式',
  impersonation: '涉嫌冒充官方身份',
  fraud: '涉嫌欺诈诱导',
  invalid: '无效昵称'
};
async function moderateNickname(nickname, env) {
  if (env?.AI) {
    try {
      const answers = await runClefDecision(env, {
        state: { nickname },
        questions: {
          violation: {
            type: 'choice',
            instructions: '审核中文社区昵称；普通中文名、英文名、学号或无害网名选 pass。',
            criteria: {
              pass: '正常无害昵称',
              abuse_or_nsfw: '辱骂攻击、地域黑/性别歧视、色情擦边、谐音脏话、暴恐违法或政治敏感',
              ad_or_contact: '广告引流、带货代理兼职，或QQ/微信/手机/网址等联系方式',
              impersonation: '冒充官方/管理员/系统/客服/老师/学校/公告，或用【】《》「」[]伪装标签/弹窗',
              fraud: '钓鱼诈骗、诱导点击、中奖免费领、刷单贷款',
              invalid: '单字母/单数字或纯乱码'
            }
          }
        }
      });
      const v = answers?.violation;
      if (v) {
        if (v.choice && v.choice !== 'pass' && (v.probabilities?.pass ?? 0) < 0.45) {
          return { pass: false, reason: NICKNAME_CLEF_REASONS[v.choice] || '昵称不合规' };
        }
        return { pass: true };
      }
    } catch (clefErr) {
      console.warn('Clef 昵称审核失败，回退对话模型:', clefErr?.message || clefErr);
    }
  }
  if (!env.AI_API_KEY && !env?.AI) {
    console.warn('未配置 AI 或 AI_API_KEY，跳过昵称审核');
    return { pass: true };
  }
  try {
    const data = await fetchAIChat(env, {
      messages: [
        { role: 'system', content: NICKNAME_MODERATION_PROMPT },
        { role: 'user', content: nickname }
      ],
      temperature: 0.1
    });
    let result = data.choices?.[0]?.message?.content?.trim() || '';
    result = result.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
    if (result.startsWith('REJECT:')) {
      const reason = result.substring(7).trim();
      return { pass: false, reason: reason || '昵称不合规' };
    }
    return { pass: true };
  } catch (error) {
    console.error('昵称审核失败，放行:', error);
    return { pass: true };
  }
}
async function recordLoginAttempt(db, identifier, type) {
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  const now = new Date().toISOString();
  const existing = await db.prepare(
    'SELECT id, fail_count FROM login_attempts WHERE identifier = ? AND attempt_type = ?'
  ).bind(identifier, type).first();
  if (existing) {
    await db.prepare(
      'UPDATE login_attempts SET fail_count = fail_count + 1, last_attempt_at = ?, expires_at = ? WHERE id = ?'
    ).bind(now, expiresAt, existing.id).run();
  } else {
    await db.prepare(
      'INSERT INTO login_attempts (identifier, attempt_type, fail_count, last_attempt_at, expires_at) VALUES (?, ?, 1, ?, ?)'
    ).bind(identifier, type, now, expiresAt).run();
  }
}

function escalateBitsFor(failCount) {
  if (!(failCount >= 3)) return MIN_BITS;
  return Math.min(Math.max(15 + Math.floor((failCount - 3) / 2), MIN_BITS), MAX_BITS);
}
export async function onRequestPost({ request, env }) {
  try {
    let body;
    try {
      body = await request.json();
    } catch (e) {
      return new Response(JSON.stringify({ success: false, error: '请求体格式无效' }), { status: 400, headers: addCorsHeaders() });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return new Response(JSON.stringify({ success: false, error: '请求体格式无效' }), { status: 400, headers: addCorsHeaders() });
    }
    const { action, email, password } = body;
    if (typeof action !== 'string' || !action) {
      return new Response(JSON.stringify({ success: false, error: '缺少 action' }), { status: 400, headers: addCorsHeaders() });
    }
    if (!env.DB) {
      return new Response(JSON.stringify({ success: false, error: '数据库未配置' }), { status: 500, headers: addCorsHeaders() });
    }
    if (action === 'prepare-register') {
      const { powToken, nickname } = body;
      if (powToken) {
        const powResult = await verifyGatewayToken({ token: powToken, minBits: HIGH_RISK_MIN_BITS, bind: await computePowBind(action, body), action }, env);
        if (!powResult.valid) {
          return new Response(JSON.stringify({
            success: false,
            error: powResult.error || 'PoW 验证失败'
          }), { status: 403, headers: addCorsHeaders() });
        }
      } else {
        return new Response(JSON.stringify({ success: false, error: '请完成人机验证' }), { status: 400, headers: addCorsHeaders() });
      }
      const emailPrefix = body.emailPrefix || body.studentId;
      if (!emailPrefix) {
        return new Response(JSON.stringify({ success: false, error: '请输入邮箱前缀。' }), { status: 400, headers: addCorsHeaders() });
      }
      const email = `${emailPrefix}@whut.edu.cn`;
      const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
      if (existing) {
        return new Response(JSON.stringify({ success: false, error: '用户已存在。' }), { status: 400, headers: addCorsHeaders() });
      }
      if (!password || password.length < 6) {
        return new Response(JSON.stringify({ success: false, error: '密码至少需要6个字符。' }), { status: 400, headers: addCorsHeaders() });
      }
      const lastPending = await env.DB.prepare('SELECT created_at FROM pending_registrations WHERE email_prefix = ? ORDER BY created_at DESC LIMIT 1').bind(emailPrefix).first();
      if (lastPending) {
        const lastTime = parseUtcTimestamp(lastPending.created_at)?.getTime() || 0;
        const now = Date.now();
        if (now - lastTime < 60 * 1000) {
          return new Response(JSON.stringify({ success: false, error: '请求过于频繁，请 60 秒后再试。' }), { status: 429, headers: addCorsHeaders() });
        }
      }
      const now = Date.now();
      const nowISO = new Date(now).toISOString();
      await Promise.all([
        env.DB.prepare('DELETE FROM pending_registrations WHERE expires_at < ?').bind(nowISO).run(),

        env.DB.prepare("DELETE FROM downloads WHERE downloaded_at < datetime('now', '-30 days')").run()
      ]);
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let randomCode = '';
      for (let i = 0; i < 6; i++) {
        randomCode += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      const verifyCode = `Verify-${randomCode}`;
      const expiresAt = new Date(now + 30 * 60 * 1000).toISOString();
      const passwordHash = await hashPassword(password, env.SALT);
      let sanitizedNickname = nickname ? nickname.trim() : emailPrefix;
      if (sanitizedNickname.length > 20) {
        sanitizedNickname = sanitizedNickname.substring(0, 20);
      }
      if (sanitizedNickname.length === 0) {
        sanitizedNickname = emailPrefix;
      }
      if (nickname && nickname.trim()) {
        const nicknameModeration = await moderateNickname(sanitizedNickname, env);
        if (!nicknameModeration.pass) {
          return new Response(JSON.stringify({ success: false, error: `昵称未通过审核：${nicknameModeration.reason}` }), { status: 451, headers: addCorsHeaders() });
        }
      }
      await env.DB.prepare('DELETE FROM pending_registrations WHERE email_prefix = ?').bind(emailPrefix).run();
      await env.DB.prepare('INSERT INTO pending_registrations (email_prefix, password_hash, nickname, verify_code, expires_at) VALUES (?, ?, ?, ?, ?)')
        .bind(emailPrefix, passwordHash, sanitizedNickname, verifyCode, expiresAt)
        .run();
      const botEmail = env.BOT_EMAIL || 'email-bot@haolishare.com';
      return new Response(JSON.stringify({
        success: true,
        verifyCode,
        botEmail,
        expiresIn: 30,
        message: '请使用你的学校邮箱发送验证码到指定地址。'
      }), { status: 200, headers: addCorsHeaders() });
    }
    if (action === 'check-register-status') {
      const emailPrefix = body.emailPrefix || body.studentId;
      if (!emailPrefix) {
        return new Response(JSON.stringify({ success: false, error: '无效的邮箱前缀' }), { status: 400, headers: addCorsHeaders() });
      }
      const email = `${emailPrefix}@whut.edu.cn`;
      const user = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
      if (user) {
        return new Response(JSON.stringify({ success: true, activated: true, message: '账户已激活，请登录。' }), { status: 200, headers: addCorsHeaders() });
      }
      const pending = await env.DB.prepare('SELECT expires_at, wrong_sender FROM pending_registrations WHERE email_prefix = ? AND expires_at > ?')
        .bind(emailPrefix, new Date().toISOString()).first();
      if (pending) {
        const result = { success: true, activated: false, pending: true };
        if (pending.wrong_sender) {
          result.wrongSender = pending.wrong_sender;
        }
        return new Response(JSON.stringify(result), { status: 200, headers: addCorsHeaders() });
      }
      return new Response(JSON.stringify({ success: true, activated: false, pending: false, expired: true }), { status: 200, headers: addCorsHeaders() });
    }
    if (action === 'prepare-reset') {
      const { powToken, newPassword } = body;
      if (powToken) {
        const powResult = await verifyGatewayToken({ token: powToken, minBits: HIGH_RISK_MIN_BITS, bind: await computePowBind(action, body), action }, env);
        if (!powResult.valid) {
          return new Response(JSON.stringify({
            success: false,
            error: powResult.error || 'PoW 验证失败'
          }), { status: 403, headers: addCorsHeaders() });
        }
      } else {
        return new Response(JSON.stringify({ success: false, error: '请完成人机验证' }), { status: 400, headers: addCorsHeaders() });
      }
      const emailRegex = /^[^\s@]+@whut\.edu\.cn$/;
      if (!email || !emailRegex.test(email)) {
        return new Response(JSON.stringify({ success: false, error: '请输入有效的学校邮箱地址。' }), { status: 400, headers: addCorsHeaders() });
      }
      const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
      if (!existing) {
        return new Response(JSON.stringify({ success: false, error: '该邮箱未注册。' }), { status: 400, headers: addCorsHeaders() });
      }
      if (!newPassword || newPassword.length < 6) {
        return new Response(JSON.stringify({ success: false, error: '新密码至少需要6个字符。' }), { status: 400, headers: addCorsHeaders() });
      }
      const lastPending = await env.DB.prepare('SELECT created_at FROM pending_resets WHERE email = ? ORDER BY created_at DESC LIMIT 1').bind(email).first();
      if (lastPending) {
        const lastTime = parseUtcTimestamp(lastPending.created_at)?.getTime() || 0;
        const now = Date.now();
        if (now - lastTime < 60 * 1000) {
          return new Response(JSON.stringify({ success: false, error: '请求过于频繁，请 60 秒后再试。' }), { status: 429, headers: addCorsHeaders() });
        }
      }
      await env.DB.prepare('DELETE FROM pending_resets WHERE expires_at < ?').bind(new Date().toISOString()).run();
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let randomCode = '';
      for (let i = 0; i < 6; i++) {
        randomCode += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      const verifyCode = `Reset-${randomCode}`;
      const resetNow = Date.now();
      const expiresAt = new Date(resetNow + 30 * 60 * 1000).toISOString();
      const newPasswordHash = await hashPassword(newPassword, env.SALT);
      await env.DB.prepare('DELETE FROM pending_resets WHERE email = ?').bind(email).run();
      await env.DB.prepare('INSERT INTO pending_resets (email, new_password_hash, verify_code, expires_at) VALUES (?, ?, ?, ?)')
        .bind(email, newPasswordHash, verifyCode, expiresAt)
        .run();
      const botEmail = env.BOT_EMAIL || 'email-bot@haolishare.com';
      return new Response(JSON.stringify({
        success: true,
        verifyCode,
        botEmail,
        expiresIn: 30,
        message: '请使用你的学校邮箱发送验证码到指定地址。'
      }), { status: 200, headers: addCorsHeaders() });
    }
    if (action === 'check-reset-status') {
      if (!email) {
        return new Response(JSON.stringify({ success: false, error: '需要邮箱地址' }), { status: 400, headers: addCorsHeaders() });
      }
      const pending = await env.DB.prepare('SELECT expires_at, wrong_sender FROM pending_resets WHERE email = ? AND expires_at > ?')
        .bind(email, new Date().toISOString()).first();
      if (pending) {
        const result = { success: true, completed: false, pending: true };
        if (pending.wrong_sender) {
          result.wrongSender = pending.wrong_sender;
        }
        return new Response(JSON.stringify(result), { status: 200, headers: addCorsHeaders() });
      }
      return new Response(JSON.stringify({ success: true, completed: true, pending: false, message: '请求已处理或已过期。' }), { status: 200, headers: addCorsHeaders() });
    }
    if (action === 'prepare-change-email') {
      const { newEmail, powToken } = body;
      const user = await getUserFromRequest(request, env);
      if (!user) {
        return new Response(JSON.stringify({ success: false, error: '未授权' }), { status: 401, headers: addCorsHeaders() });
      }
      if (powToken) {
        const powResult = await verifyGatewayToken({ token: powToken, minBits: HIGH_RISK_MIN_BITS, bind: await computePowBind(action, body), action }, env);
        if (!powResult.valid) {
          return new Response(JSON.stringify({
            success: false,
            error: powResult.error || 'PoW 验证失败'
          }), { status: 403, headers: addCorsHeaders() });
        }
      } else {
        return new Response(JSON.stringify({ success: false, error: '请完成人机验证' }), { status: 400, headers: addCorsHeaders() });
      }
      const emailRegex = /^[^\s@]+@whut\.edu\.cn$/;
      if (!newEmail || !emailRegex.test(newEmail)) {
        return new Response(JSON.stringify({ success: false, error: '请输入有效的学校邮箱地址。' }), { status: 400, headers: addCorsHeaders() });
      }
      const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(newEmail).first();
      if (existing) {
        return new Response(JSON.stringify({ success: false, error: '该邮箱已被占用。' }), { status: 400, headers: addCorsHeaders() });
      }
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let randomCode = '';
      for (let i = 0; i < 6; i++) {
        randomCode += chars.charAt(Math.floor(Math.random() * chars.length));
      }
      const verifyCode = `Change-${randomCode}`;
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      await env.DB.prepare('DELETE FROM pending_email_changes WHERE user_id = ?').bind(user.id).run();
      await env.DB.prepare('INSERT INTO pending_email_changes (user_id, new_email, verify_code, expires_at) VALUES (?, ?, ?, ?)')
        .bind(user.id, newEmail, verifyCode, expiresAt)
        .run();
      const botEmail = env.BOT_EMAIL || 'email-bot@haolishare.com';
      return new Response(JSON.stringify({
        success: true,
        verifyCode,
        botEmail,
        expiresAt,
        message: '请使用你的学校邮箱发送验证码到指定地址。'
      }), { status: 200, headers: addCorsHeaders() });
    }
    if (action === 'check-email-change-status') {
      const user = await getUserFromRequest(request, env);
      if (!user) return new Response(JSON.stringify({ success: false, error: '未授权' }), { status: 401, headers: addCorsHeaders() });
      const pending = await env.DB.prepare('SELECT id, wrong_sender FROM pending_email_changes WHERE user_id = ? AND expires_at > ?')
        .bind(user.id, new Date().toISOString()).first();
      if (pending) {
        const result = { success: true, completed: false, pending: true };
        if (pending.wrong_sender) {
          result.wrongSender = pending.wrong_sender;
        }
        return new Response(JSON.stringify(result), { status: 200, headers: addCorsHeaders() });
      }
      return new Response(JSON.stringify({ success: true, completed: true, message: '邮箱换绑完成或请求已过期。' }), { status: 200, headers: addCorsHeaders() });
    }
    if (action === 'change-nickname') {
      const { newNickname } = body;
      const currentUser = await getUserFromRequest(request, env);
      if (!currentUser) {
        return new Response(JSON.stringify({ success: false, error: '未授权' }), { status: 401, headers: addCorsHeaders() });
      }
      if (!checkRateLimit(getUserRateLimitKey(currentUser, 'change-nickname'), 5)) {
        return new Response(JSON.stringify({ success: false, error: '修改昵称过于频繁，请稍后再试' }), { status: 429, headers: { ...addCorsHeaders(), 'Retry-After': '60' } });
      }
      if (!newNickname || newNickname.trim().length === 0) {
        return new Response(JSON.stringify({ success: false, error: '昵称不能为空。' }), { status: 400, headers: addCorsHeaders() });
      }
      if (newNickname.length > 20) {
        return new Response(JSON.stringify({ success: false, error: '昵称过长（最多20字符）。' }), { status: 400, headers: addCorsHeaders() });
      }
      if (!isAdmin(currentUser)) {
        const nicknameModeration = await moderateNickname(newNickname, env);
        if (!nicknameModeration.pass) {
          return new Response(JSON.stringify({ success: false, error: `昵称未通过审核：${nicknameModeration.reason}` }), { status: 451, headers: addCorsHeaders() });
        }
      }
      await env.DB.prepare('UPDATE users SET nickname = ? WHERE id = ?')
        .bind(newNickname, currentUser.id)
        .run();
      return new Response(JSON.stringify({ success: true, message: '昵称修改成功。' }), { status: 200, headers: addCorsHeaders() });
    }
    if (action === 'change-password') {
      const currentUser = await getUserFromRequest(request, env);
      if (!currentUser) {
        return new Response(JSON.stringify({ success: false, error: '未授权' }), { status: 401, headers: addCorsHeaders() });
      }
      if (
        !checkRateLimit(getUserRateLimitKey(currentUser, 'change-password'), 5) ||
        !checkRateLimit(getRequestRateLimitKey(request, 'change-password', env), 10)
      ) {
        return new Response(JSON.stringify({ success: false, error: '修改密码过于频繁，请稍后再试。' }), {
          status: 429,
          headers: { ...addCorsHeaders(), 'Retry-After': '60' }
        });
      }
      if (email !== undefined && email !== null && email !== '' && (typeof email !== 'string' || email !== currentUser.email)) {
        return new Response(JSON.stringify({ success: false, error: '操作被拒绝：无法修改其他用户的密码' }), { status: 403, headers: addCorsHeaders() });
      }
      const { oldPassword, newPassword } = body;
      if (typeof oldPassword !== 'string' || !oldPassword || typeof newPassword !== 'string' || !newPassword) {
        return new Response(JSON.stringify({ success: false, error: '需要旧密码和新密码。' }), { status: 400, headers: addCorsHeaders() });
      }
      if (newPassword.length < 6) {
        return new Response(JSON.stringify({ success: false, error: '新密码至少需要6个字符。' }), { status: 400, headers: addCorsHeaders() });
      }
      const ip = getClientIp(request, env, 'unknown');
      const now = new Date().toISOString();
      const [ipAttempt, emailAttempt] = await Promise.all([
        env.DB.prepare(
          'SELECT fail_count, expires_at FROM login_attempts WHERE identifier = ? AND attempt_type = ? AND expires_at > ?'
        ).bind(ip, 'ip', now).first(),
        currentUser.email
          ? env.DB.prepare(
              'SELECT fail_count, expires_at FROM login_attempts WHERE identifier = ? AND attempt_type = ? AND expires_at > ?'
            ).bind(currentUser.email, 'email', now).first()
          : Promise.resolve(null)
      ]);
      const maxFailCount = Math.max(ipAttempt?.fail_count || 0, emailAttempt?.fail_count || 0);
      if (maxFailCount >= 5) {
        const ipRemainingMs = ipAttempt?.expires_at ? (parseUtcTimestamp(ipAttempt.expires_at)?.getTime() || 0) - Date.now() : 0;
        const emailRemainingMs = emailAttempt?.expires_at ? (parseUtcTimestamp(emailAttempt.expires_at)?.getTime() || 0) - Date.now() : 0;
        const retryAfter = Math.max(60, Math.ceil(Math.max(ipRemainingMs, emailRemainingMs) / 1000));
        return new Response(JSON.stringify({ success: false, error: '密码验证失败次数过多，请稍后再试。' }), {
          status: 429,
          headers: { ...addCorsHeaders(), 'Retry-After': String(retryAfter) }
        });
      }
      const userRow = await env.DB.prepare('SELECT password_hash FROM users WHERE id = ?').bind(currentUser.id).first();
      const storedPasswordHash = userRow?.password_hash || currentUser.password_hash;
      if (!storedPasswordHash) {
        return new Response(JSON.stringify({ success: false, error: '未授权' }), { status: 401, headers: addCorsHeaders() });
      }
      const isValid = await verifyPasswordHash(oldPassword, storedPasswordHash, env.SALT);
      if (!isValid) {
        const recordTasks = [recordLoginAttempt(env.DB, ip, 'ip')];
        if (currentUser.email) {
          recordTasks.push(recordLoginAttempt(env.DB, currentUser.email, 'email'));
        }
        await Promise.all(recordTasks);
        return new Response(JSON.stringify({ success: false, error: '旧密码错误。' }), { status: 401, headers: addCorsHeaders() });
      }
      const passwordHash = await hashPassword(newPassword, env.SALT);
      await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?')
        .bind(passwordHash, currentUser.id)
        .run();
      const clearTasks = [
        env.DB.prepare('DELETE FROM login_attempts WHERE identifier = ? AND attempt_type = ?').bind(ip, 'ip').run()
      ];
      if (currentUser.email) {
        clearTasks.push(
          env.DB.prepare('DELETE FROM login_attempts WHERE identifier = ? AND attempt_type = ?').bind(currentUser.email, 'email').run()
        );
      }
      await Promise.all(clearTasks);
      return new Response(JSON.stringify({ success: true, message: '密码修改成功。' }), { status: 200, headers: addCorsHeaders() });
    }
    if (action === 'sso-refresh-captcha') {
      const { ssoCookies } = body;
      if (!ssoCookies) {
        return new Response(JSON.stringify({ success: false, error: '缺少会话信息' }), { status: 400, headers: addCorsHeaders() });
      }
      const result = await refreshSsoCaptcha(ssoCookies);
      return new Response(JSON.stringify(result), { status: result.success ? 200 : 500, headers: addCorsHeaders() });
    }
    if (action === 'whut-login') {
      const { studentId: inputId, password, ssoCode, ssoCookies, ssoSmsCode } = body;
      if (!inputId || !password) {
        return new Response(JSON.stringify({ success: false, error: '学号/卡号和密码不能为空。' }), { status: 400, headers: addCorsHeaders() });
      }
      const ip = getClientIp(request, env, 'unknown');
      const now = new Date().toISOString();
      const ipAttempt = await env.DB.prepare(
        'SELECT fail_count FROM login_attempts WHERE identifier = ? AND attempt_type = ? AND expires_at > ?'
      ).bind(ip, 'ip', now).first();
      const idAttempt = await env.DB.prepare(
        'SELECT fail_count FROM login_attempts WHERE identifier = ? AND attempt_type = ? AND expires_at > ?'
      ).bind(inputId, 'email', now).first();
      const ipFailCount = ipAttempt?.fail_count || 0;
      const idFailCount = idAttempt?.fail_count || 0;
      const maxFailCount = Math.max(ipFailCount, idFailCount);
      const requireCaptcha = maxFailCount >= 3;
      const requiredBits = escalateBitsFor(maxFailCount);
      const isSmsVerification = ssoSmsCode && ssoCookies;
      if (requireCaptcha && !isSmsVerification) {
        const { powToken } = body;
        if (powToken) {
          const powResult = await verifyGatewayToken({ token: powToken, minBits: requiredBits, bind: '', action }, env);
          if (!powResult.valid) {
            return new Response(JSON.stringify({
              success: false,
              error: powResult.error || 'PoW 验证失败',
              requireCaptcha: true,
              requiredBits
            }), { status: 403, headers: addCorsHeaders() });
          }
        } else {
          return new Response(JSON.stringify({
            success: false,
            error: '登录失败次数过多，请完成人机验证',
            requireCaptcha: true,
            requiredBits
          }), { status: 403, headers: addCorsHeaders() });
        }
      }
      let ssoResult;
      let isNewSsoUser = false;
      let rawDefaultPassword = '';
      try {
        if (ssoSmsCode && ssoCookies) {
          ssoResult = await verifySsoSmsCode(ssoSmsCode, ssoCookies, body.ssoSmsHtml);
        } else {
          ssoResult = await verifyWHUTCredentials(inputId, password, ssoCode, ssoCookies);
        }
      } catch (e) {
        return new Response(JSON.stringify({ success: false, error: 'SSO 服务连接出错: ' + e.message }), { status: 500, headers: addCorsHeaders() });
      }
      if (!ssoResult.success || !ssoResult.sno) {
        if (ssoResult.smsRequired) {
          return new Response(JSON.stringify({
            success: false,
            smsRequired: true,
            ssoCookies: ssoResult.cookies,
            ssoSmsHtml: ssoResult.html,
            error: ssoResult.error || '请输入短信验证码'
          }), { status: 403, headers: addCorsHeaders() });
        }
        await Promise.all([
          recordLoginAttempt(env.DB, ip, 'ip'),
          recordLoginAttempt(env.DB, inputId, 'email')
        ]);
        const newMaxFail = Math.max(ipFailCount + 1, idFailCount + 1);
        return new Response(JSON.stringify({
          success: false,
          error: ssoResult.error || '无法同步学校资料，请确认为学号登录并稍后重试。',
          requireCaptcha: newMaxFail >= 3,
          requiredBits: escalateBitsFor(newMaxFail),
          ssoCaptchaRequired: ssoResult.captchaRequired,
          ssoCaptchaImage: ssoResult.captchaImage,
          ssoCookies: ssoResult.cookies,
          debugSnippet: ssoResult.debug?.bodySnippet
        }), { status: 403, headers: addCorsHeaders() });
      }
      try {
        const studentId = ssoResult.sno;
        const cardId = ssoResult.cardId;
        const ssoEmail = cardId ? `${cardId}@whut.edu.cn` : `${studentId}@whut.edu.cn`;
        let user = await env.DB.prepare('SELECT * FROM users WHERE school_id = ? OR email = ?')
          .bind(studentId, ssoEmail).first();
        if (user) {
          if (ssoResult.sno && user.school_id !== ssoResult.sno) {
            await env.DB.prepare('UPDATE users SET school_id = ? WHERE id = ?').bind(ssoResult.sno, user.id).run();
            user.school_id = ssoResult.sno;
          }
        }
        if (!user) {
          rawDefaultPassword = Math.random().toString(36).slice(2, 12);
          const defaultPasswordHash = await hashPassword(rawDefaultPassword, env.SALT);
          const finalNickname = ssoResult.nickname || `学生_${studentId}`;
          const collision = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(ssoEmail).first();
          if (collision) {
            return new Response(JSON.stringify({ success: false, error: '该邮箱已被注册，请尝试使用账号密码登录。' }), { status: 409, headers: addCorsHeaders() });
          }
          await env.DB.prepare('INSERT INTO users (email, nickname, password_hash, role, school_id, quota_limit) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(ssoEmail, finalNickname, defaultPasswordHash, 'user', studentId, DEFAULT_USER_QUOTA_LIMIT)
            .run();
          isNewSsoUser = true;
          user = await env.DB.prepare('SELECT * FROM users WHERE school_id = ?').bind(studentId).first();
        } else {
          const updates = [];
          const binds = [];
          if (cardId && user.email === `${studentId}@whut.edu.cn`) {
            const emailOccupied = await env.DB.prepare('SELECT id FROM users WHERE email = ? AND id != ?').bind(ssoEmail, user.id).first();
            if (!emailOccupied) {
              updates.push('email = ?');
              binds.push(ssoEmail);
              user.email = ssoEmail;
            }
          }
          const isNumericNickname = user.nickname && /^\d+$/.test(user.nickname);
          if (ssoResult.nickname && (
            !user.nickname ||
            user.nickname === `学生_${studentId}` ||
            user.nickname === studentId ||
            user.nickname === cardId ||
            (isNumericNickname && user.nickname.length >= 6)
          )) {
            updates.push('nickname = ?');
            binds.push(ssoResult.nickname);
            user.nickname = ssoResult.nickname;
          }
          if (updates.length > 0) {
            binds.push(user.id);
            await env.DB.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).bind(...binds).run();
          }
        }
        if (user.is_banned) {
          return new Response(JSON.stringify({ success: false, error: '你的账号已被封禁，无法登录。' }), { status: 403, headers: addCorsHeaders() });
        }
        const token = await signToken({ id: user.id, email: user.email, role: user.role, exp: Date.now() + 86400000 * 7 }, requireJwtSecret(env));
        const today = getBeijingToday();
        if (user.last_download_date !== today) {
          user.quota_used = 0;
        }
        const effectiveQuotaLimit = getEffectiveQuotaLimit(user);
        const quotaCapped = isNewUserQuotaCapped(user);
        const { setCookie } = await ensureDeviceCookie(request, env);
        await Promise.all([
          env.DB.prepare('DELETE FROM login_attempts WHERE identifier = ? AND attempt_type = ?').bind(ip, 'ip').run(),
          env.DB.prepare('DELETE FROM login_attempts WHERE identifier = ? AND attempt_type = ?').bind(studentId, 'email').run()
        ]);
        const responseData = {
          success: true,
          token,
          needsActivation: isNewSsoUser,
          user: {
            id: user.id,
            email: user.email,
            nickname: user.nickname,
            role: user.role,
            school_id: user.school_id,
            avatar_key: user.avatar_key || null,
            avatar_updated_at: user.avatar_updated_at || null,
            avatar_banned: Boolean(user.avatar_banned),
            quota_limit: effectiveQuotaLimit,
            base_quota_limit: user.quota_limit,
            quota_capped: quotaCapped,
            quota_used: user.quota_used,
            quota_remaining: Math.max(0, effectiveQuotaLimit - user.quota_used)
          }
        };
        if (isNewSsoUser) {
          responseData.initialPassword = rawDefaultPassword;
        }
        return new Response(JSON.stringify(responseData), { status: 200, headers: withDeviceCookieHeader(addCorsHeaders(), setCookie) });
      } catch (e) {
        return new Response(JSON.stringify({ success: false, error: 'SSO 登录集成维护中: ' + e.message }), { status: 500, headers: addCorsHeaders() });
      }
    }
    if (action === 'login') {
      if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
        return new Response(JSON.stringify({ success: false, error: '账号和密码不能为空' }), { status: 400, headers: addCorsHeaders() });
      }
      const ip = getClientIp(request, env, 'unknown');
      const now = new Date().toISOString();
      const ipAttempt = await env.DB.prepare(
        'SELECT fail_count FROM login_attempts WHERE identifier = ? AND attempt_type = ? AND expires_at > ?'
      ).bind(ip, 'ip', now).first();
      const emailAttempt = await env.DB.prepare(
        'SELECT fail_count FROM login_attempts WHERE identifier = ? AND attempt_type = ? AND expires_at > ?'
      ).bind(email, 'email', now).first();
      const ipFailCount = ipAttempt?.fail_count || 0;
      const emailFailCount = emailAttempt?.fail_count || 0;
      const maxFailCount = Math.max(ipFailCount, emailFailCount);
      const requireCaptcha = true;
      const requiredBits = escalateBitsFor(maxFailCount);
      if (requireCaptcha) {
        const { powToken } = body;
        if (powToken) {
          const powResult = await verifyGatewayToken({ token: powToken, minBits: requiredBits, bind: '', action }, env);
          if (!powResult.valid) {
            return new Response(JSON.stringify({
              success: false,
              error: powResult.error || 'PoW 验证失败',
              requireCaptcha: true,
              requiredBits
            }), { status: 403, headers: addCorsHeaders() });
          }
        } else {
          return new Response(JSON.stringify({
            success: false,
            error: maxFailCount >= 3 ? '登录失败次数过多，请完成人机验证' : '请先完成人机验证后再登录',
            requireCaptcha: true,
            requiredBits
          }), { status: 403, headers: addCorsHeaders() });
        }
      }
      let user = null;
      let finalEmail = email;
      const identifierStr = email ? email.split('@')[0] : '';
      if (/^\d+$/.test(identifierStr)) {
        user = await env.DB.prepare('SELECT * FROM users WHERE school_id = ?').bind(identifierStr).first();
      }
      if (!user) {
        user = await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(finalEmail).first();
      }
      if (!user) {
        await Promise.all([
          recordLoginAttempt(env.DB, ip, 'ip'),
          recordLoginAttempt(env.DB, email, 'email')
        ]);
        const newMaxFail = Math.max(ipFailCount + 1, emailFailCount + 1);
        return new Response(JSON.stringify({
          success: false,
          error: '用户名或密码错误。',
          requireCaptcha: true,
          requiredBits: escalateBitsFor(newMaxFail)
        }), { status: 401, headers: addCorsHeaders() });
      }
      const isValid = await verifyPasswordHash(password, user.password_hash, env.SALT);
      if (!isValid) {
        await Promise.all([
          recordLoginAttempt(env.DB, ip, 'ip'),
          recordLoginAttempt(env.DB, email, 'email')
        ]);
        const newMaxFail = Math.max(ipFailCount + 1, emailFailCount + 1);
        return new Response(JSON.stringify({
          success: false,
          error: '用户名或密码错误。',
          requireCaptcha: true,
          requiredBits: escalateBitsFor(newMaxFail)
        }), { status: 401, headers: addCorsHeaders() });
      }
      if (passwordNeedsRehash(user.password_hash)) {
        try {
          const upgradedHash = await hashPassword(password, env.SALT);
          await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(upgradedHash, user.id).run();
          user.password_hash = upgradedHash;
        } catch (e) {
          console.error('升级密码哈希失败:', e);
        }
      }
      await Promise.all([
        env.DB.prepare('DELETE FROM login_attempts WHERE identifier = ? AND attempt_type = ?').bind(ip, 'ip').run(),
        env.DB.prepare('DELETE FROM login_attempts WHERE identifier = ? AND attempt_type = ?').bind(email, 'email').run()
      ]);
      if (user.is_banned) {
        return new Response(JSON.stringify({ success: false, error: '你的账号已被封禁，无法登录。' }), { status: 403, headers: addCorsHeaders() });
      }
      const token = await signToken({ id: user.id, email: user.email, role: user.role, exp: Date.now() + 86400000 * 7 }, requireJwtSecret(env));
      const today = getBeijingToday();
      if (user.last_download_date !== today) {
        user.quota_used = 0;
      }
      const effectiveQuotaLimit = getEffectiveQuotaLimit(user);
      const quotaCapped = isNewUserQuotaCapped(user);
      const quota_remaining = Math.max(0, effectiveQuotaLimit - user.quota_used);
      const { setCookie } = await ensureDeviceCookie(request, env);
      return new Response(JSON.stringify({
        success: true,
        token,
        user: {
          id: user.id,
          email: user.email,
          nickname: user.nickname,
          role: user.role,
          school_id: user.school_id,
          avatar_key: user.avatar_key || null,
          avatar_updated_at: user.avatar_updated_at || null,
          avatar_banned: Boolean(user.avatar_banned),
          quota_limit: effectiveQuotaLimit,
          base_quota_limit: user.quota_limit,
          quota_capped: quotaCapped,
          quota_used: user.quota_used,
          quota_remaining
        }
      }), { status: 200, headers: withDeviceCookieHeader(addCorsHeaders(), setCookie) });
    }
    return new Response(JSON.stringify({ success: false, error: '无效操作' }), { status: 400, headers: addCorsHeaders() });
  } catch (e) {
    console.error("认证错误:", e);
    return new Response(JSON.stringify({ success: false, error: '服务器内部错误，请稍后重试。' }), { status: 500, headers: addCorsHeaders() });
  }
}
export async function onRequestGet({ request, env, waitUntil }) {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return new Response(JSON.stringify({ success: false, error: '未授权' }), { status: 401, headers: addCorsHeaders() });
  }
  const user = await getUserFromRequest(request, env, {
    allowPat: true,
    requiredScope: 'read',
    allowBanned: true,
    waitUntil
  });
  if (!user) {
    return new Response(JSON.stringify({ success: false, error: '令牌无效' }), { status: 401, headers: addCorsHeaders() });
  }
  const authMeta = user._auth || { type: 'jwt' };
  if (authMeta.type === 'pat' && user.is_banned) {
    return new Response(JSON.stringify({ success: false, error: '你的账号已被封禁，无法使用个人访问令牌。' }), { status: 403, headers: addCorsHeaders() });
  }
  const safeUser = {
    id: user.id,
    email: user.email,
    nickname: user.nickname,
    role: user.role,
    school_id: user.school_id,
    avatar_key: user.avatar_key || null,
    avatar_updated_at: user.avatar_updated_at || null,
    avatar_banned: user.avatar_banned,
    created_at: user.created_at,
    quota_limit: user.quota_limit,
    quota_used: user.quota_used,
    last_download_date: user.last_download_date,
    is_banned: user.is_banned
  };
  const maintenanceRow = await env.DB.prepare('SELECT maintenance_mode, maintenance_msg FROM system_stats WHERE id = 1').first().catch(() => null);
  const today = getBeijingToday();
  if (safeUser.last_download_date !== today) {
    safeUser.quota_used = 0;
  }
  const effectiveLimit = getEffectiveQuotaLimit(safeUser);
  safeUser.base_quota_limit = safeUser.quota_limit;
  safeUser.quota_limit = effectiveLimit;
  safeUser.quota_capped = isNewUserQuotaCapped(safeUser);
  safeUser.quota_remaining = Math.max(0, effectiveLimit - safeUser.quota_used);
  const batchPolicy = getBatchPolicy(safeUser);
  const batchUsed = batchPolicy.unlimited ? 0 : await getBatchUsageToday(env, safeUser.id, today);
  safeUser.batch_used = batchUsed;
  safeUser.batch_limit = batchPolicy.limit;
  safeUser.batch_max_files = batchPolicy.maxFiles;
  safeUser.batch_unlimited = batchPolicy.unlimited;
  safeUser.batch_remaining = batchPolicy.unlimited ? 9999 : Math.max(0, batchPolicy.limit - batchUsed);
  const { setCookie } = await ensureDeviceCookie(request, env);
  const realMaintenance = maintenanceRow?.maintenance_mode === 1 || maintenanceRow?.maintenance_mode === true;
  const maintenance = realMaintenance && !isAdmin(safeUser);
  const maintenanceMessage = maintenanceRow?.maintenance_msg || '系统正在进行升级维护，请稍候访问...';
  const payload = {
    success: true,
    user: safeUser,
    auth_type: authMeta.type,
    maintenance,
    real_maintenance: realMaintenance,
    maintenance_message: maintenanceMessage
  };
  if (authMeta.type === 'pat') {
    payload.token_info = {
      name: authMeta.name,
      prefix: authMeta.prefix,
      scopes: authMeta.scopes,
      expires_at: authMeta.expires_at,
      is_permanent: Boolean(authMeta.is_permanent),
      unlimited_quota: Boolean(authMeta.unlimited_quota)
    };
  }
  return new Response(JSON.stringify(payload), { status: 200, headers: withDeviceCookieHeader(addCorsHeaders(), setCookie) });
}
export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: addCorsHeaders() });
}
