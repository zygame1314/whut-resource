import { addCorsHeaders, hybridSearch, fetchAIChat, getUserFromRequest, checkRateLimit, getUserRateLimitKey, resolveConstraintScope, mergeScopeFirst, filterByRelevance, searchByLiteralTerms, applyTimeConstraint, rerankRows, sanitizeConstraintTerms, describeCurrentTime, prioritizeByTimeConstraint, hasCurrentSemesterHit, annotateUploaders } from '../utils.js';
const SEARCH_PROMPT = `把搜索语解析成检索计划，只输出一行 JSON：
{"keywords":"...","constraint":"...","unrelated":false}

keywords：核心课程名或连续词，空格分隔；简称原样保留，禁止拆成"资料""答案"等通用词。
constraint：附加限定，写成库里可能连续出现的字面词。
- 若用户问"这学期/本学期"或具体某年某季（如"今年上半年/春季""今年下半年/秋季"），直接根据【当前学期】填对应学年学期标签（如 2026-2027-1 或 2025-2026-2）；
- 只写"今年/去年/前年"未指定学期时，换算成四位年份（如 2026）；用户写明的学年学期原样保留；
- 老师只写姓名，不确定留空。

示例（当前 2026 年 12 月，当前学期 2026-2027-1）：
给我2024年的高数 → {"keywords":"高数","constraint":"2024","unrelated":false}
前年的毛概 → {"keywords":"毛概","constraint":"2024","unrelated":false}
这学期的形势与政策 → {"keywords":"形势与政策","constraint":"2026-2027-1","unrelated":false}
张老师的线代课件 → {"keywords":"线代","constraint":"张","unrelated":false}
今天好烦 → {"keywords":"","constraint":"","unrelated":true}`;
export async function onRequestGet({ request, env }) {
    const authHeader = request.headers.get('Authorization');
    let user = null;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.substring(7);
        if (env.AI_BOT_TOKEN && token === env.AI_BOT_TOKEN) {
            user = { id: 0, role: 'bot', username: 'AI_BOT' };
        } else {
            user = await getUserFromRequest(request, env);
        }
    }
    if (!user) {
        return new Response(JSON.stringify({ success: false, error: '未授权' }), {
            status: 401,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const rlKey = getUserRateLimitKey(user, 'ai-search');
    if (!checkRateLimit(rlKey, 20)) {
        return new Response(JSON.stringify({ success: false, error: '搜索请求过于频繁，请稍后再试' }), {
            status: 429, headers: { ...addCorsHeaders({ 'Content-Type': 'application/json' }), 'Retry-After': '60' }
        });
    }
    const url = new URL(request.url);
    const query = url.searchParams.get('query');
    const rawTopK = parseInt(url.searchParams.get('topK') || '50', 10);
    const topK = Math.min(Math.max(Number.isFinite(rawTopK) ? rawTopK : 50, 1), 50);
    if (!query || query.trim().length === 0) {
        return new Response(JSON.stringify({ success: false, error: '缺少搜索关键词' }), {
            status: 400, headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    const DB = env.DB;
    const VECTORIZE = env.VECTORIZE;
    if (!DB || !VECTORIZE) {
        return new Response(JSON.stringify({ success: false, error: '服务器配置错误' }), {
            status: 500, headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    try {
        const now = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
        let finalKeywords = query;
        let constraint = '';
        if (env.AI_API_KEY || env?.AI) {
            try {
                const llmResponse = await fetchAIChat(env, {
                    messages: [{ role: 'system', content: SEARCH_PROMPT + `\n${describeCurrentTime(now)}` }, { role: 'user', content: query }]
                });
                const plan = parseSearchPlan(llmResponse.choices?.[0]?.message?.content);
                if (plan) {
                    if (plan.unrelated) {
                        return new Response(JSON.stringify({
                            success: true,
                            files: [],
                            directories: [],
                            keywords: '',
                            message: '未识别到与学习相关的搜索内容'
                        }), {
                            status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' })
                        });
                    }
                    if (plan.keywords) finalKeywords = plan.keywords;
                    constraint = plan.constraint;
                }
            } catch (e) {
                console.error('LLM 解析检索计划失败，使用原始查询:', e);
            }
        }
        const constraintTerms = constraint
            ? sanitizeConstraintTerms(constraint.split(/\s+/))
            : [];
        let scopedPath = '';
        let constraintResolved = true;
        let scopedByName = false;
        let literalHit = null;
        if (constraintTerms.length > 0) {
            const rawLiteral = await searchByLiteralTerms(DB, finalKeywords, constraintTerms, topK);
            literalHit = applyTimeConstraint(rawLiteral, constraint, query, now);
            if (literalHit) scopedByName = true;
        }
        let filesWithScores;
        if (literalHit && hasCurrentSemesterHit(literalHit, constraint, query, now)) {
            const ranked = await rerankRows(env, query, literalHit, { topN: topK });
            const trimmed = filterByRelevance(ranked, { minRelevance: 0.15, relativeRatio: 0.3 });
            const timeRanked = prioritizeByTimeConstraint(trimmed, constraint, query, now);
            filesWithScores = timeRanked.map(row => ({
                ...row,
                similarity_score: row.rerank_score ?? 1,
                relevance: row.relevance ?? 1,
                scoped: true
            }));
        } else {
            const searchResult = await hybridSearch(DB, VECTORIZE, env, finalKeywords, { topK: topK });
            const allResults = searchResult.results || [];
            filesWithScores = filterByRelevance(allResults);
            if (constraint) {
                try {
                    const scope = await resolveConstraintScope(env, DB, query, constraint, allResults, now);
                    if (scope) {
                        scopedByName = scope.mode === 'name';
                        scopedPath = scope.path || '';
                        filesWithScores = prioritizeByTimeConstraint(mergeScopeFirst(scope, filesWithScores), constraint, query, now);
                    } else if (literalHit) {
                        const ranked = await rerankRows(env, query, literalHit, { topN: topK });
                        const trimmed = filterByRelevance(ranked, { minRelevance: 0.15, relativeRatio: 0.3 });
                        filesWithScores = prioritizeByTimeConstraint(trimmed, constraint, query, now).map(row => ({
                            ...row,
                            similarity_score: row.rerank_score ?? 1,
                            relevance: row.relevance ?? 1,
                            scoped: true
                        }));
                    } else {
                        constraintResolved = false;
                    }
                } catch (e) {
                    constraintResolved = Boolean(literalHit);
                    console.error('限定条件定位失败:', e);
                }
            }
        }
        let constraintNote = '';
        if (constraint) {
            if (!constraintResolved) {
                constraintNote = `未能定位到符合「${constraint}」的资源，以下为仅按关键词命中的内容，请自行核对`;
            } else if (scopedByName) {
                constraintNote = `已按「${constraint}」筛选`;
            } else if (scopedPath) {
                constraintNote = `已限定到「${scopedPath}」`;
            }
        }
        if (filesWithScores.length === 0) {
            return new Response(JSON.stringify({
                success: true,
                files: [],
                directories: [],
                keywords: finalKeywords,
                constraint,
                constraintResolved,
                scopedPath,
                constraintNote: '',
                message: buildEmptyMessage(constraint),
                totalItems: 0,
                isAISearch: true
            }), {
                status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const directories = filesWithScores.filter(f => f.is_directory);
        const files = filesWithScores.filter(f => !f.is_directory);
        await annotateUploaders(DB, files);
        return new Response(JSON.stringify({
            success: true,
            files: files,
            directories: directories,
            keywords: finalKeywords,
            constraint,
            constraintResolved,
            constraintNote,
            scopedPath,
            totalItems: filesWithScores.length,
            isAISearch: true
        }), {
            status: 200, headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    } catch (error) {
        console.error('AI 搜索出错:', error);
        return new Response(JSON.stringify({ success: false, error: error.message }), {
            status: 500, headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
}
function parseSearchPlan(rawContent) {
    const cleaned = stripThink(rawContent);
    if (!cleaned) return null;
    if (cleaned.toUpperCase() === 'NULL') {
        return { keywords: '', constraint: '', unrelated: true };
    }
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    let parsed;
    try {
        parsed = JSON.parse(match[0]);
    } catch {
        return null;
    }
    return {
        keywords: typeof parsed.keywords === 'string' ? parsed.keywords.trim() : '',
        constraint: typeof parsed.constraint === 'string' ? parsed.constraint.trim() : '',
        unrelated: parsed.unrelated === true
    };
}
function buildEmptyMessage(constraint) {
    if (constraint) return `未找到符合「${constraint}」的资源`;
    return '未找到相关资源';
}
function stripThink(rawContent) {
    if (typeof rawContent !== 'string') return '';
    let text = rawContent;
    const open = '<' + 'think>';
    const close = '<' + '/think>';
    while (text.includes(open) && text.includes(close)) {
        const start = text.indexOf(open);
        const end = text.indexOf(close, start);
        if (end < 0) break;
        text = text.slice(0, start) + text.slice(end + close.length);
    }
    return text.trim();
}
export async function onRequestOptions() {
    return new Response(null, { status: 204, headers: addCorsHeaders() });
}
