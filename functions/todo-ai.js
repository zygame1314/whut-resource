import { runClefDecision, logAdminAction } from './utils.js';

const TRAILING_RESOURCE_WORDS_RE = /(?:往年|历年|期末|期中|平时|复习|考试|复习资料|课程资料|资料|真题|试卷|题库|试题|答案|解析|课件|ppt|笔记|总结|教材|课本|电子书|网课|作业|实验报告|报告|讲义|习题|手册|合集|汇总)+$/gi;
const NOISE_CONNECTORS_RE = /(?:与|和|及|的|之|课程)/g;
const SOFT_WORDS_RE = /(?:基础|科学)/g;
const TRAILING_LEVEL_RE = /(?:[a-d]|ⅰ|ⅱ|ⅲ|ⅳ|一|二|三|四|1|2|3|4|上|下|i|ii|iii|iv|\(上\)|\(下\)|（上）|（下）)+$/gi;
const PUNCT_SPACE_RE = /[\s·•.,，。、!！?？:：;；/\\\-—_()（）[\]【】{}<>《》"'“”‘’+]+/g;

export function normalizeTodoStrict(raw) {
    if (!raw) return '';
    let s = String(raw).trim().toLowerCase();
    s = s.replace(PUNCT_SPACE_RE, '');
    s = s.replace(TRAILING_RESOURCE_WORDS_RE, '');
    return s;
}

export function normalizeTodoKey(raw) {
    let s = normalizeTodoStrict(raw);
    if (!s) return '';
    const noLevel = s.replace(TRAILING_LEVEL_RE, '');
    if (noLevel.length >= 2) s = noLevel;
    const noConn = s.replace(NOISE_CONNECTORS_RE, '');
    if (noConn.length >= 2) s = noConn;
    const noSoft = s.replace(SOFT_WORDS_RE, '');
    return noSoft.length >= 4 ? noSoft : s;
}

export function parseTodoAliases(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) {
        return [...new Set(raw.map(a => String(a || '').trim()).filter(Boolean))];
    }
    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            return [...new Set(parsed.map(a => String(a || '').trim()).filter(Boolean))];
        }
    } catch {
        // ignore invalid json
    }
    return [];
}

export function mergeAliasList(existingAliases, extras, canonicalCategory) {
    const canonicalLower = String(canonicalCategory || '').trim().toLowerCase();
    const set = new Map();
    for (const item of [...parseTodoAliases(existingAliases), ...(extras || [])]) {
        const trimmed = String(item || '').trim().substring(0, 100);
        if (!trimmed) continue;
        const lower = trimmed.toLowerCase();
        if (lower === canonicalLower) continue;
        if (!set.has(lower)) set.set(lower, trimmed);
    }
    return [...set.values()].slice(0, 20);
}

function getBigrams(str) {
    const s = String(str || '');
    if (s.length <= 1) return s ? new Set([s]) : new Set();
    const out = new Set();
    for (let i = 0; i < s.length - 1; i++) {
        out.add(s.slice(i, i + 2));
    }
    return out;
}

function diceSimilarity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const ba = getBigrams(a);
    const bb = getBigrams(b);
    if (ba.size === 0 || bb.size === 0) return 0;
    let overlap = 0;
    for (const g of ba) {
        if (bb.has(g)) overlap++;
    }
    return (2 * overlap) / (ba.size + bb.size);
}

function pairSimilarity(catA, keyA, catB, keyB) {
    const sa = normalizeTodoStrict(catA);
    const sb = normalizeTodoStrict(catB);
    if (!sa || !sb) return 0;
    if (sa === sb) return 1;
    const ka = keyA || normalizeTodoKey(catA);
    const kb = keyB || normalizeTodoKey(catB);
    if (ka && kb && ka === kb) return 0.92;
    let score = Math.max(diceSimilarity(sa, sb), diceSimilarity(ka, kb));
    if (sa.length >= 2 && sb.length >= 2 && (sa.includes(sb) || sb.includes(sa))) {
        const minLen = Math.min(sa.length, sb.length);
        const maxLen = Math.max(sa.length, sb.length);
        score = Math.max(score, 0.55 + 0.35 * (minLen / maxLen));
    } else if (ka.length >= 2 && kb.length >= 2 && (ka.includes(kb) || kb.includes(ka))) {
        const minLen = Math.min(ka.length, kb.length);
        const maxLen = Math.max(ka.length, kb.length);
        score = Math.max(score, 0.55 + 0.32 * (minLen / maxLen));
    }
    return Math.min(score, 0.99);
}

function todoAllNames(todo) {
    return [todo.category, ...parseTodoAliases(todo.aliases)].filter(Boolean);
}

function scoreTodoAgainstCategory(todo, rawCategory, targetKey) {
    let best = 0;
    for (const name of todoAllNames(todo)) {
        const s = pairSimilarity(name, normalizeTodoKey(name), rawCategory, targetKey);
        if (s > best) best = s;
    }
    return best;
}

export async function findBestMatchingTodo(env, rawCategory, { useClef = true } = {}) {
    if (!env?.DB || !rawCategory) return null;
    const trimmed = String(rawCategory).trim().substring(0, 100);
    if (!trimmed) return null;
    const strict = normalizeTodoStrict(trimmed);
    const key = normalizeTodoKey(trimmed);

    const exact = await env.DB.prepare(
        "SELECT id, category, aliases, normalized_key FROM todos WHERE category = ? AND status = 'pending' LIMIT 1"
    ).bind(trimmed).first();
    if (exact) return { todo: exact, matchType: 'exact' };

    const { results } = await env.DB.prepare(
        "SELECT id, category, aliases, normalized_key FROM todos WHERE status = 'pending' ORDER BY last_requested_at DESC, created_at DESC LIMIT 300"
    ).all();
    const pendingTodos = results || [];
    if (pendingTodos.length === 0) return null;

    // Exact match against strict normalized name or existing aliases
    for (const t of pendingTodos) {
        for (const name of todoAllNames(t)) {
            if (normalizeTodoStrict(name) === strict && strict.length > 0) {
                return { todo: t, matchType: 'alias_or_strict' };
            }
        }
    }

    // Score candidates
    const candidates = pendingTodos
        .map(t => ({ todo: t, score: scoreTodoAgainstCategory(t, trimmed, key) }))
        .filter(c => c.score >= 0.58)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);

    if (candidates.length === 0) return null;

    // Ask Clef when available to avoid merging genuinely distinct courses (e.g. 高等数学A vs 高等数学B)
    if (useClef && env?.AI) {
        try {
            const criteria = { none: '没有完全相同的课程，或虽然名称相似但明显是不同课程/不同难度分级且应分开追踪' };
            const candidateMap = new Map();
            for (const c of candidates) {
                const choiceKey = `todo_${c.todo.id}`;
                const aliasText = parseTodoAliases(c.todo.aliases);
                const label = aliasText.length > 0
                    ? `${c.todo.category}（别名：${aliasText.join('、')}）`
                    : c.todo.category;
                criteria[choiceKey] = `与「${label}」属于同一门课程或同一个资源待办（简称、语序差异、仅多出“基础/科学/与/及”等冗余词）`;
                candidateMap.set(choiceKey, c.todo);
            }
            const answers = await runClefDecision(env, {
                state: {
                    new_category: trimmed,
                    candidates: candidates.map(c => ({ id: c.todo.id, category: c.todo.category, aliases: parseTodoAliases(c.todo.aliases) }))
                },
                questions: {
                    merge_target: {
                        type: 'choice',
                        instructions: '判断新课程待办 new_category 是否应合并到某个已有待办。规则：简称/全称/多出“与”“及”“基础”“科学”或无实质差异的别名应合并；如果一个带 A/B/C/D 或明确是不同课程（如物理化学 vs 大学物理、工程图学A vs 工程图学B），选 none；但如果仅是无后缀通用名与同一门课的不同写法（如“电工电子技术基础”和“电工与电子技术”、“计算机导论”和“计算机科学导论”），应合并。',
                        criteria
                    }
                }
            });
            const pick = answers?.merge_target;
            if (pick?.choice && pick.choice !== 'none' && candidateMap.has(pick.choice)) {
                const prob = pick.probabilities?.[pick.choice] ?? 0;
                const noneProb = pick.probabilities?.none ?? 1;
                if (prob >= 0.60 && noneProb < 0.35) {
                    return { todo: candidateMap.get(pick.choice), matchType: 'clef', confidence: prob };
                }
                return null;
            }
            if (pick?.choice === 'none') {
                return null;
            }
        } catch (err) {
            console.warn('Clef 待办查重失败，回退规则匹配:', err?.message || err);
        }
    }

    // Rule fallback: only auto-merge when similarity is very high (avoid false merges)
    if (candidates[0].score >= 0.92 && key && normalizeTodoKey(candidates[0].todo.category) === key) {
        return { todo: candidates[0].todo, matchType: 'normalized_key' };
    }
    return null;
}

export async function createOrMergeTodoSmart(guestbookEntry, category, note, env, { useClef = true } = {}) {
    if (!category || !env || !env.DB) return null;
    try {
        const trimmedCategory = String(category).trim().substring(0, 100);
        if (!trimmedCategory) return null;
        const normalizedKey = normalizeTodoKey(trimmedCategory);
        const match = await findBestMatchingTodo(env, trimmedCategory, { useClef });
        let todoId;
        let finalCategory = trimmedCategory;
        if (match?.todo) {
            todoId = match.todo.id;
            finalCategory = match.todo.category;
            const mergedAliases = mergeAliasList(match.todo.aliases, [trimmedCategory], finalCategory);
            const aliasesJson = mergedAliases.length > 0 ? JSON.stringify(mergedAliases) : null;
            await env.DB.prepare(
                'UPDATE todos SET aliases = ?, normalized_key = COALESCE(normalized_key, ?), last_requested_at = CURRENT_TIMESTAMP WHERE id = ?'
            ).bind(aliasesJson, normalizeTodoKey(finalCategory), todoId).run();
        } else {
            const insertResult = await env.DB.prepare(
                'INSERT INTO todos (category, description, normalized_key, status, last_requested_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)'
            ).bind(trimmedCategory, note ? String(note).trim().substring(0, 500) : null, normalizedKey || null, 'pending').run();
            todoId = insertResult.meta.last_row_id;
        }
        if (guestbookEntry?.id) {
            const alreadyLinked = await env.DB.prepare(
                'SELECT 1 FROM todo_guestbook WHERE todo_id = ? AND guestbook_id = ?'
            ).bind(todoId, guestbookEntry.id).first();
            if (!alreadyLinked) {
                await env.DB.prepare(
                    'INSERT INTO todo_guestbook (todo_id, guestbook_id) VALUES (?, ?)'
                ).bind(todoId, guestbookEntry.id).run();
            }
        }
        return { todoId, category: finalCategory, merged: Boolean(match?.todo), matchType: match?.matchType || 'new' };
    } catch (e) {
        console.error('创建/合并待办失败:', e);
        return null;
    }
}

export async function mergeTodos(env, targetId, sourceIds, operatorId = null) {
    if (!env?.DB) throw new Error('数据库未配置');
    const tid = parseInt(targetId);
    const sids = [...new Set((Array.isArray(sourceIds) ? sourceIds : []).map(id => parseInt(id)).filter(id => id && id !== tid))];
    if (!tid || sids.length === 0) throw new Error('缺少有效的合并目标或源待办');

    const target = await env.DB.prepare('SELECT * FROM todos WHERE id = ?').bind(tid).first();
    if (!target) throw new Error('目标待办不存在');

    const ph = sids.map(() => '?').join(',');
    const { results: sources } = await env.DB.prepare(`SELECT * FROM todos WHERE id IN (${ph})`).bind(...sids).all();
    if (!sources || sources.length === 0) throw new Error('源待办不存在');

    const validSourceIds = sources.map(s => s.id);
    const extraAliases = [];
    let latestRequested = target.last_requested_at || target.created_at || null;
    for (const s of sources) {
        extraAliases.push(s.category);
        extraAliases.push(...parseTodoAliases(s.aliases));
        const sTime = s.last_requested_at || s.created_at || null;
        if (sTime && (!latestRequested || sTime > latestRequested)) {
            latestRequested = sTime;
        }
    }
    const mergedAliases = mergeAliasList(target.aliases, extraAliases, target.category);
    const aliasesJson = mergedAliases.length > 0 ? JSON.stringify(mergedAliases) : null;

    const vPh = validSourceIds.map(() => '?').join(',');
    const { results: linkedRows } = await env.DB.prepare(
        `SELECT DISTINCT guestbook_id FROM todo_guestbook WHERE todo_id IN (${vPh})`
    ).bind(...validSourceIds).all();

    const stmts = [];
    for (const row of (linkedRows || [])) {
        stmts.push(
            env.DB.prepare('INSERT OR IGNORE INTO todo_guestbook (todo_id, guestbook_id) VALUES (?, ?)').bind(tid, row.guestbook_id)
        );
    }
    stmts.push(env.DB.prepare(`DELETE FROM todo_guestbook WHERE todo_id IN (${vPh})`).bind(...validSourceIds));
    stmts.push(env.DB.prepare(`DELETE FROM todos WHERE id IN (${vPh})`).bind(...validSourceIds));
    stmts.push(
        env.DB.prepare(
            'UPDATE todos SET aliases = ?, normalized_key = COALESCE(normalized_key, ?), last_requested_at = ? WHERE id = ?'
        ).bind(aliasesJson, normalizeTodoKey(target.category), latestRequested, tid)
    );
    await env.DB.batch(stmts);

    const sourceNames = sources.map(s => s.category).join('、');
    await logAdminAction(
        env,
        operatorId,
        'merge_todo',
        'todo',
        tid,
        `合并待办「${sourceNames}」至「${target.category}」`,
        JSON.stringify({ target_id: tid, source_ids: validSourceIds, merged_aliases: mergedAliases })
    );

    return {
        targetId: tid,
        mergedCount: validSourceIds.length,
        mergedNames: sources.map(s => s.category),
        aliases: mergedAliases
    };
}

export async function findDuplicateTodoGroups(env) {
    if (!env?.DB) return [];
    const { results } = await env.DB.prepare(`
        SELECT t.id, t.category, t.aliases, t.normalized_key, t.created_at, t.last_requested_at,
               COUNT(tg.guestbook_id) AS guestbook_count
        FROM todos t
        LEFT JOIN todo_guestbook tg ON t.id = tg.todo_id
        WHERE t.status = 'pending'
        GROUP BY t.id
        ORDER BY guestbook_count DESC, COALESCE(t.last_requested_at, t.created_at) DESC
    `).all();
    const todos = results || [];
    if (todos.length < 2) return [];

    // Union-Find clustering
    const parent = new Map();
    const find = (x) => {
        let p = parent.get(x);
        while (p !== parent.get(p)) p = parent.get(p);
        return p;
    };
    const union = (a, b) => {
        const ra = find(a);
        const rb = find(b);
        if (ra !== rb) parent.set(rb, ra);
    };
    for (const t of todos) parent.set(t.id, t.id);

    for (let i = 0; i < todos.length; i++) {
        for (let j = i + 1; j < todos.length; j++) {
            const a = todos[i];
            const b = todos[j];
            const sim = Math.max(
                pairSimilarity(a.category, a.normalized_key, b.category, b.normalized_key),
                scoreTodoAgainstCategory(a, b.category, b.normalized_key),
                scoreTodoAgainstCategory(b, a.category, a.normalized_key)
            );
            if (sim >= 0.68) {
                union(a.id, b.id);
            }
        }
    }

    const clusters = new Map();
    for (const t of todos) {
        const r = find(t.id);
        if (!clusters.has(r)) clusters.set(r, []);
        clusters.get(r).push(t);
    }

    const groups = [];
    for (const items of clusters.values()) {
        if (items.length < 2) continue;
        // Prefer the item with most linked messages, then shorter canonical name
        items.sort((a, b) => (b.guestbook_count - a.guestbook_count) || (a.category.length - b.category.length) || (a.id - b.id));
        groups.push({
            suggestedTargetId: items[0].id,
            items: items.map(i => ({
                id: i.id,
                category: i.category,
                aliases: parseTodoAliases(i.aliases),
                guestbook_count: i.guestbook_count
            }))
        });
    }
    groups.sort((a, b) => b.items.reduce((s, x) => s + x.guestbook_count, 0) - a.items.reduce((s, x) => s + x.guestbook_count, 0));
    return groups;
}

export async function autoResolveCompletedTodos(env, guestbookIds) {
    if (!env?.DB || !Array.isArray(guestbookIds) || guestbookIds.length === 0) return [];
    const ids = [...new Set(guestbookIds.map(id => parseInt(id)).filter(Boolean))];
    if (ids.length === 0) return [];
    const ph = ids.map(() => '?').join(',');
    const { results: candidateTodos } = await env.DB.prepare(`
        SELECT DISTINCT t.id, t.category
        FROM todo_guestbook tg
        JOIN todos t ON tg.todo_id = t.id
        WHERE tg.guestbook_id IN (${ph}) AND t.status = 'pending'
    `).bind(...ids).all();
    const resolvedIds = [];
    for (const t of (candidateTodos || [])) {
        // Only auto-resolve if NO linked message is still unresolved AND NO linked message is a partial resolve
        const openRow = await env.DB.prepare(`
            SELECT 1
            FROM todo_guestbook tg
            JOIN guestbook g ON tg.guestbook_id = g.id
            WHERE tg.todo_id = ?
              AND (
                g.status = 'unresolved'
                OR (g.status = 'resolved' AND g.resolve_note LIKE '%"partial":true%')
              )
            LIMIT 1
        `).bind(t.id).first();
        if (!openRow) {
            await env.DB.prepare(
                "UPDATE todos SET status = 'resolved', resolved_at = CURRENT_TIMESTAMP, resolved_by = NULL WHERE id = ? AND status = 'pending'"
            ).bind(t.id).run();
            resolvedIds.push(t.id);
            await logAdminAction(env, null, 'resolve_todo', 'todo', t.id, `关联留言已全部解决，自动完成待办「${t.category}」`, null);
        }
    }
    return resolvedIds;
}

export async function autoArchiveStaleTodos(env, staleDays = 30) {
    if (!env?.DB) return { orphansRemoved: 0, archivedCount: 0 };
    let orphansRemoved = 0;
    let archivedCount = 0;
    try {
        const orphanRes = await env.DB.prepare(`
            DELETE FROM todos
            WHERE status = 'pending'
              AND NOT EXISTS (SELECT 1 FROM todo_guestbook tg WHERE tg.todo_id = todos.id)
        `).run();
        orphansRemoved = orphanRes?.meta?.changes || 0;
    } catch (e) {
        console.error('清理孤儿待办失败:', e);
    }
    try {
        const modifier = `-${Math.max(7, parseInt(staleDays) || 30)} days`;
        const archiveRes = await env.DB.prepare(`
            UPDATE todos
            SET status = 'archived'
            WHERE status = 'pending'
              AND COALESCE(last_requested_at, created_at) < datetime('now', ?)
              AND NOT EXISTS (
                  SELECT 1 FROM todo_guestbook tg
                  JOIN guestbook g ON tg.guestbook_id = g.id
                  WHERE tg.todo_id = todos.id
                    AND g.created_at >= datetime('now', ?)
              )
        `).bind(modifier, modifier).run();
        archivedCount = archiveRes?.meta?.changes || 0;
    } catch (e) {
        console.error('自动归档过期待办失败:', e);
    }
    return { orphansRemoved, archivedCount };
}

export function matchTodoNamesAgainstText(todo, normalizedStrictText, normalizedKeyText = '') {
    if (!normalizedStrictText && !normalizedKeyText) return false;
    for (const name of todoAllNames(todo)) {
        const strict = normalizeTodoStrict(name);
        if (strict.length >= 2 && normalizedStrictText.includes(strict)) return true;
        const noLevel = strict.replace(TRAILING_LEVEL_RE, '');
        if (noLevel.length >= 3 && normalizedStrictText.includes(noLevel)) return true;
        const key = normalizeTodoKey(name);
        if (key.length >= 4 && (normalizedStrictText.includes(key) || (normalizedKeyText && normalizedKeyText.includes(key)))) return true;
    }
    return false;
}

export async function enqueueTodoRecheckForFiles(env, fileIds, { maxMessages = 10 } = {}) {
    if (!env?.DB || !env?.AI_QUEUE || !Array.isArray(fileIds) || fileIds.length === 0) return 0;
    const ids = [...new Set(fileIds.map(id => parseInt(id)).filter(Boolean))].slice(0, 100);
    if (ids.length === 0) return 0;
    try {
        const ph = ids.map(() => '?').join(',');
        const { results: files } = await env.DB.prepare(
            `SELECT id, name, key, parent_path, is_directory FROM files WHERE id IN (${ph})`
        ).bind(...ids).all();
        if (!files || files.length === 0) return 0;

        const { results: pendingTodos } = await env.DB.prepare(
            "SELECT id, category, aliases, normalized_key FROM todos WHERE status = 'pending' LIMIT 300"
        ).all();
        if (!pendingTodos || pendingTodos.length === 0) return 0;

        const matchedTodoIds = new Set();
        for (const f of files) {
            const rawText = `${f.parent_path || ''} ${f.name || ''}`;
            const strictText = normalizeTodoStrict(rawText);
            const keyText = normalizeTodoKey(rawText);
            if (!strictText && !keyText) continue;
            for (const todo of pendingTodos) {
                if (matchedTodoIds.has(todo.id)) continue;
                if (matchTodoNamesAgainstText(todo, strictText, keyText)) {
                    matchedTodoIds.add(todo.id);
                }
            }
        }
        if (matchedTodoIds.size === 0) return 0;

        const todoIdArr = [...matchedTodoIds];
        const tPh = todoIdArr.map(() => '?').join(',');
        const { results: gbRows } = await env.DB.prepare(`
            SELECT DISTINCT g.id
            FROM todo_guestbook tg
            JOIN guestbook g ON tg.guestbook_id = g.id
            WHERE tg.todo_id IN (${tPh}) AND g.status = 'unresolved'
            ORDER BY g.created_at DESC
            LIMIT ?
        `).bind(...todoIdArr, maxMessages).all();

        let queued = 0;
        for (const row of (gbRows || [])) {
            await env.AI_QUEUE.send({ guestbookId: row.id, todoRecheck: true });
            queued++;
        }
        if (queued > 0) {
            console.log(`[TODO-RECHECK] 新文件命中 ${todoIdArr.length} 个待办，已入队 ${queued} 条留言复检`);
        }
        return queued;
    } catch (e) {
        console.warn('新文件匹配待办失败:', e?.message || e);
        return 0;
    }
}

export async function queuePendingTodosRecheck(env, { limit = 30 } = {}) {
    if (!env?.DB || !env?.AI_QUEUE) return { checkedTodos: 0, queuedMessages: 0 };
    const { results: pendingTodos } = await env.DB.prepare(`
        SELECT t.id, t.category, t.aliases, t.normalized_key
        FROM todos t
        WHERE t.status = 'pending'
          AND EXISTS (
              SELECT 1 FROM todo_guestbook tg
              JOIN guestbook g ON tg.guestbook_id = g.id
              WHERE tg.todo_id = t.id AND g.status = 'unresolved'
          )
        ORDER BY COALESCE(t.last_requested_at, t.created_at) DESC
        LIMIT ?
    `).bind(Math.min(Math.max(1, limit), 100)).all();
    const todos = pendingTodos || [];
    if (todos.length === 0) return { checkedTodos: 0, queuedMessages: 0 };

    // Single scan of files table in memory (avoids N*M full-index LIKE scans)
    const { results: fileRows } = await env.DB.prepare(
        'SELECT name, parent_path FROM files'
    ).all();
    const files = fileRows || [];
    if (files.length === 0) return { checkedTodos: todos.length, queuedMessages: 0 };

    const remaining = todos.map(todo => {
        const strictTerms = [];
        const keyTerms = [];
        const seenStrict = new Set();
        const seenKey = new Set();
        for (const name of todoAllNames(todo)) {
            const strict = normalizeTodoStrict(name);
            if (strict.length >= 2 && !seenStrict.has(strict)) {
                seenStrict.add(strict);
                strictTerms.push(strict);
            }
            const noLevel = strict.replace(TRAILING_LEVEL_RE, '');
            if (noLevel.length >= 3 && !seenStrict.has(noLevel)) {
                seenStrict.add(noLevel);
                strictTerms.push(noLevel);
            }
            const key = normalizeTodoKey(name);
            if (key.length >= 4 && !seenKey.has(key)) {
                seenKey.add(key);
                keyTerms.push(key);
            }
        }
        return { id: todo.id, strictTerms, keyTerms };
    }).filter(t => t.strictTerms.length > 0 || t.keyTerms.length > 0);

    const hitTodoIds = [];
    for (const f of files) {
        if (remaining.length === 0) break;
        const rawText = `${f.parent_path || ''} ${f.name || ''}`;
        const strictText = normalizeTodoStrict(rawText);
        const keyText = normalizeTodoKey(rawText);
        if (!strictText && !keyText) continue;
        for (let i = remaining.length - 1; i >= 0; i--) {
            const t = remaining[i];
            const matched =
                t.strictTerms.some(term => strictText.includes(term)) ||
                t.keyTerms.some(term => strictText.includes(term) || (keyText && keyText.includes(term)));
            if (matched) {
                hitTodoIds.push(t.id);
                remaining.splice(i, 1);
            }
        }
    }
    if (hitTodoIds.length === 0) return { checkedTodos: todos.length, queuedMessages: 0 };

    const ph = hitTodoIds.map(() => '?').join(',');
    const { results: gbRows } = await env.DB.prepare(`
        SELECT DISTINCT g.id
        FROM todo_guestbook tg
        JOIN guestbook g ON tg.guestbook_id = g.id
        WHERE tg.todo_id IN (${ph}) AND g.status = 'unresolved'
        ORDER BY g.created_at DESC
        LIMIT 30
    `).bind(...hitTodoIds).all();

    let queued = 0;
    for (const row of (gbRows || [])) {
        await env.AI_QUEUE.send({ guestbookId: row.id, todoRecheck: true });
        queued++;
    }
    return { checkedTodos: todos.length, matchedTodos: hitTodoIds.length, queuedMessages: queued };
}
