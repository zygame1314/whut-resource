import { processWithAIAgent } from '../functions/api/guestbook-ai.js';
import { runFileTask, recordFileTaskFailure, runMaintenanceJob, MAINTENANCE_JOB_TYPE } from '../functions/utils.js';

const AI_QUEUE_MAX_RETRIES = 3;

export default {
    async queue(batch, env, ctx) {
        for (const msg of batch.messages) {
            const payload = msg.body;
            if (!payload) {
                msg.retry();
                continue;
            }
            if (payload.type === MAINTENANCE_JOB_TYPE) {
                try {
                    await runMaintenanceJob(env, payload.jobId);
                    msg.ack();
                } catch (err) {
                    console.error('维护任务队列消费失败:', err);
                    await recordFileTaskFailure(env, { op: MAINTENANCE_JOB_TYPE, jobId: payload.jobId }, err?.message || err);
                    msg.retry();
                }
                continue;
            }
            if (payload.type === 'file') {
                try {
                    await runFileTask(env, payload);
                    msg.ack();
                } catch (err) {
                    console.error('文件任务队列消费失败:', err);
                    await recordFileTaskFailure(env, payload, err?.message || err);
                    msg.retry();
                }
                continue;
            }
            const { guestbookId, adminTriggered, todoRecheck } = payload;
            if (!guestbookId) {
                msg.retry();
                continue;
            }
            const attempts = msg.attempts || 1;
            try {
                const entry = await env.DB.prepare(
                    'SELECT g.*, u.nickname, u.role FROM guestbook g LEFT JOIN users u ON g.user_id = u.id WHERE g.id = ?'
                ).bind(guestbookId).first();
                if (!entry) {
                    msg.ack();
                    continue;
                }
                if (todoRecheck && entry.status !== 'unresolved') {
                    msg.ack();
                    continue;
                }

                const wasHidden = entry.is_hidden === 1;
                const aiResult = await processWithAIAgent(entry, env, { isRecheck: Boolean(todoRecheck) });
                console.log('[AI]', `gb=${guestbookId} action=${aiResult?.action || 'none'} success=${aiResult?.success !== false} recheck=${Boolean(todoRecheck)} count=${Array.isArray(aiResult?.searchResults) ? aiResult.searchResults.length : 0}${aiResult?.constraint ? ` constraint=${aiResult.constraint}` : ''}`);
                if (todoRecheck) {
                    msg.ack();
                    continue;
                }
                if (aiResult && aiResult.success === false && aiResult.message !== '无法封禁管理员') {
                    console.warn(`AI 审核未完成 (gb=${guestbookId}, attempt=${attempts}): ${aiResult.message || aiResult.action}`);
                    if (attempts <= AI_QUEUE_MAX_RETRIES) {
                        msg.retry({ delaySeconds: 15 * attempts });
                        continue;
                    }
                    await recordFileTaskFailure(env, { op: 'guestbook_ai', guestbookId }, aiResult.message || `AI 审核失败 (${aiResult.action})`);
                    msg.ack();
                    continue;
                }
                if (aiResult && aiResult.success &&
                    (aiResult.action === 'no_action' || aiResult.action === 'keep_pending' || aiResult.action === 'resolve')) {
                    if (adminTriggered) {
                        if (wasHidden) {
                            await env.DB.prepare('UPDATE guestbook SET is_hidden = 0 WHERE id = ? AND is_hidden = 1').bind(guestbookId).run();
                            const fresh = await env.DB.prepare(
                                'SELECT g.*, u.nickname, u.role, u.avatar_key FROM guestbook g LEFT JOIN users u ON g.user_id = u.id WHERE g.id = ?'
                            ).bind(guestbookId).first();
                            const { broadcastGuestbookUpdate } = await import('../functions/utils.js');
                            if (fresh) await broadcastGuestbookUpdate(env, guestbookId, 'new_message', { message: fresh });
                        }
                    } else {
                        await env.DB.prepare('UPDATE guestbook SET is_hidden = 0 WHERE id = ?').bind(guestbookId).run();
                        const fresh = await env.DB.prepare(
                            'SELECT g.*, u.nickname, u.role, u.avatar_key FROM guestbook g LEFT JOIN users u ON g.user_id = u.id WHERE g.id = ?'
                        ).bind(guestbookId).first();
                        const { broadcastGuestbookUpdate } = await import('../functions/utils.js');
                        if (fresh) await broadcastGuestbookUpdate(env, guestbookId, 'new_message', { message: fresh });
                    }
                } else if (aiResult && aiResult.success &&
                    (aiResult.action === 'search_no_results' || aiResult.action === 'search_completed')) {
                    if (wasHidden || !adminTriggered) {
                        await env.DB.prepare('UPDATE guestbook SET is_hidden = 0 WHERE id = ?').bind(guestbookId).run();
                        const fresh = await env.DB.prepare(
                            'SELECT g.*, u.nickname, u.role, u.avatar_key FROM guestbook g LEFT JOIN users u ON g.user_id = u.id WHERE g.id = ?'
                        ).bind(guestbookId).first();
                        const { broadcastGuestbookUpdate } = await import('../functions/utils.js');
                        if (fresh) await broadcastGuestbookUpdate(env, guestbookId, 'new_message', { message: fresh });
                    }
                }
                msg.ack();
            } catch (err) {
                console.error('AI 队列消费失败:', err);
                if (attempts <= AI_QUEUE_MAX_RETRIES) {
                    msg.retry({ delaySeconds: 15 * attempts });
                } else {
                    await recordFileTaskFailure(env, { op: 'guestbook_ai', guestbookId }, err?.message || err);
                    msg.ack();
                }
            }
        }
    }
};
