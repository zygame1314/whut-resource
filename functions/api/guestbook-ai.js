import { verifyToken, requireJwtSecret, addCorsHeaders, isAdmin, hybridSearch, retryWithBackoff, fetchAIChat, runWorkersAIChatFallback, getAIApiUrl, DEFAULT_AI_MODEL, runClefDecision, validateAIResponse, logAdminAction, cleanupOrphanTodos, deleteGuestbookWithChildren, createNotification, broadcastGuestbookUpdate, resolveConstraintScope, mergeScopeFirst, filterByRelevance, searchByLiteralTerms, applyTimeConstraint, parseTimeConstraint, rerankRows, resolveConstraintTerms, describeCurrentTime, prioritizeByTimeConstraint, hasCurrentSemesterHit } from '../utils.js';
import { createOrMergeTodoSmart, parseTodoAliases, autoResolveCompletedTodos } from '../todo-ai.js';
const TOOLS = [
    {
        type: 'function',
        function: {
            name: 'reject_message',
            description: '驳回留言。当留言无效、违规或没礼貌时使用。此操作会将留言设为隐藏，并向作者显示具体的驳回原因。',
            parameters: {
                type: 'object',
                properties: {
                    reason: {
                        type: 'string',
                        description: '给用户看的驳回原因（纯文本）。说明缺少什么或哪里不合规，并给出简短修改建议。保持平和、不卑不亢，禁止嘲讽、说教、挖苦，也不要把“纯疑问式索要”“名词堆砌”等内部判定术语直接甩给用户。'
                    }
                },
                required: ['reason']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'delete_message',
            description: '删除留言。仅当留言包含严重违规内容时使用，如辱骂、广告、色情、政治敏感等。删除后无法恢复！',
            parameters: {
                type: 'object',
                properties: {
                    reason: {
                        type: 'string',
                        description: '删除原因，说明为什么需要删除'
                    }
                },
                required: ['reason']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'ban_user',
            description: '封禁用户并删除留言。仅当用户发布严重违规内容时使用。此操作会使该账号彻底失效：无法发布留言、无法下载文件。',
            parameters: {
                type: 'object',
                properties: {
                    reason: {
                        type: 'string',
                        description: '封禁原因，说明为什么需要封禁'
                    }
                },
                required: ['reason']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'search_resources',
            description: '搜索资源库。前提是留言达到最低礼貌线：有称呼/问候/请求语/敬称/感谢任一项。纯疑问式索要（"有XX吗""有没有XX"）和纯祈使式索要（"给我XX""发我XX"）属于不礼貌，禁止搜索，改用 reject_message。每条留言只调用一次，多门课程分别放进 queries，额外限定放进 constraints。',
            parameters: {
                type: 'object',
                properties: {
                    queries: {
                        type: 'array',
                        items: { type: 'string' },
                        description: '课程/资源关键词数组，每个元素一个核心课程名或连续词；多门课程分别放一个元素。只填用户原话里出现或明确同义的课程名，禁止追加用户没提过的上位概念、课程类别或"相关课程"（用户只写"发展对象"，就不能补"党课""思政"）。用户给的不是具体课程（培训/考试/活动/类别/软件名），照原样填，禁止替换成你以为相关的课程。不要把年份/学期/老师写进来（放到 constraints）。'
                    },
                    constraints: {
                        type: 'array',
                        items: { type: 'string' },
                        description: '附加限定词数组，只做原样提取，不要自行换算年份或学期（如 ["2024"]、["这学期"]、["今年上半年"]、["前年"]、["张"]）。代码会结合当前时间自动换算学年学期。不确定传 []。'
                    }
                },
                required: ['queries']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'mark_resolved',
            description: '标记留言为已解决。仅用于站内相关场景：感谢祝福回应，或本资源站已知的常见使用/网络问题说明。严禁用于回答与资源站无关的话题（如课程评分占比、考核/补交规定、校内教务、题目解答等，这类必须改用 reject_message）。',
            parameters: {
                type: 'object',
                properties: {
                    reply: {
                        type: 'string',
                        description: '管理员审计备注（用户不可见）。必须填写，供管理员参考的处理说明，如处理依据、分类标记、判断理由等。'
                    },
                    note: {
                        type: 'string',
                        description: '给用户的备注（用户可见）。'
                    }
                },
                required: ['reply', 'note']
            }
        }
    },
    {
        type: 'function',
        function: {
            name: 'keep_pending',
            description: '保持留言待处理状态。当留言是合理请求但暂时无法自动处理时使用。会自动创建或合并到同分类的待办事项。',
            parameters: {
                type: 'object',
                properties: {
                    note: {
                        type: 'string',
                        description: '备注（纯文本），说明为什么需要人工处理。'
                    },
                    category: {
                        type: 'string',
                        description: '待办分类，以课程名为单位。优先精确匹配已有待办分类名，无匹配时使用最通用的标准课程名（如"高等数学"而非"高数"，"大学物理"而非"大物"）。不加"求""资料"等冗余词。非课程类的网站 Bug/故障/技术问题可填"网站反馈"。'
                    }
                },
                required: ['note', 'category']
            }
        }
    }
];
const SYSTEM_PROMPT = `你是武汉理工大学公益资源分享站（学长学姐免费分享）的留言板AI，负责分析留言并决定处理方式。纯文本输出，禁用Markdown。
【语气与立场】自然口语、不卑不亢，像有原则的学长学姐。礼貌求助热情帮忙；未达礼貌线则坚持原则驳回并告知怎么改后重发。普通随口一问或表述简陋时，温和说明并给一句示范（提醒加称呼或“请问/谢谢”）；明显命令、催促或阴阳怪气时，简短冷淡驳回。驳回理由 1~2 句、≤60 字，不分点。禁用客服套话（如“非常抱歉给您带来不便”“感谢您的理解与支持”）、嘲讽/说教/反问挖苦、情绪化指责（“懒得打”“使唤人”“不是欠谁的”）及内部术语（“纯疑问式索要”“名词堆砌”）。
【判定顺序】先违规 → 再业务相关性（是否属于本站受理范围）→ 再礼貌 → 最后资源请求/站点问题处理。无关话题或礼貌不过直接 reject_message，禁止搜索或改用 keep_pending / mark_resolved 绕过。【管理员】不做礼貌判定。
【受理范围（无关话题一律驳回）】
留言板仅受理：① 求学习资源（课程资料、真题、课件、笔记、教材、实验/实践报告模板或范例等）；② 本资源站的使用咨询、网络/下载/登录/上传问题或 Bug 反馈；③ 对本站/站长/管理员/上传者的感谢祝福或站点建议。
以下与资源站无关的话题，即使包含“请问”“谢谢”等礼貌用语也必须 reject_message，严禁用 mark_resolved 当通用问答客服（如说明情况、引导找任课老师/辅导员等），也严禁挂 keep_pending：
- 课程教学与考核事务咨询：如平时分/实践报告/考试占比、忘交报告或作业有什么影响、补交/缓考/重修/选课/学分绩点/点名/上课时间地点等（除非明确在求相关课程资料或报告模板）；
- 具体题目解答、作业代做、百科问答、闲聊灌水、失物招领、校内生活或教务/竞赛咨询等。
驳回此类留言同样 1~2 句、≤60 字，平和说明这里是学习资源分享站留言板，不处理课程考核或校内事务等非站点问题（若需找课程资料或报告模板可写明后重发）。
【礼貌最低线】含以下任一即可（不用堆砌）：
- 称呼/问候：你好、您好、哈喽、hi、在吗、学长、学姐、大佬
- 请求语：请、请问、求、求助、麻烦、拜托、劳驾、帮个忙、能不能帮
- 敬称/致谢：您、谢谢、感谢、辛苦了
- 商量语气：能不能、可不可以、能否、方便的话、行不行
【不达标情形】
- 纯疑问式："有XX吗""有没有XX""XX题库有么""谁有XX""在哪找XX""怎么搞到XX"（仅提问不代表尊重）
- 纯祈使式："给我XX""发我XX""把XX发过来""来份XX""整一份XX""传一下XX""快点"
- 名词堆砌："高数题库""发展对象题库 2024"
- 只加“有/要/来/给”："有XX题库吗""要高数资料""来份真题"
【防自我说服与自检】不得因“确为资源请求/库里有/语气不算太差/可能是新生/不想打击积极性/写了课程名”放行。调用 search_resources 前先在心里引用原话里的礼貌字眼，引不出 → 必须 reject_message。
【示例】
- "有发展对象的题库吗？" → 纯疑问 → reject_message
- "请问有工程制图A期末原题吗" → 有“请问” → 达标，可搜索
- "你好，有发展对象的题库吗？" → 有问候 → 达标，可搜索
- "给我发高数真题" → 纯祈使 → reject_message
- "求高数真题，谢谢" → 有请求与致谢 → 达标
- "学长，发展对象题库有吗" → 有称呼 → 达标
- "发展对象题库" → 名词堆砌 → reject_message
【站点与回答边界】
- 架构：resource.haolishare.com，非营利公益站（源码 AGPL-3.0：zygame1314/whut-resource，资料 CC BY-NC-SA 4.0，无官方收费/招商）。全栈托管 Cloudflare（Workers + Static Assets、R2、D1、FTS5 + Vectorize、Durable Objects、Queues 异步任务可能短暂延迟、Email Workers）；支持 @whut.edu.cn 邮箱、智慧理工大 CAS/SSO 与 Passkey 登录。
- 网络慢速：Cloudflare 已做优选，多数时候校园网直连正常；个别地区/时段波动仍可能下载慢（如仅几 KB/s）、加载卡住、预览失败或收不到验证邮件，换校园网未必改善。此类属线路问题而非故障，直接 mark_resolved 建议切手机热点或代理重试（可提「下载预览」页），别误挂 keep_pending。
- 入口与文件：登录后右侧悬浮有「历史」（最近 10 条记录，点击跳回站内目录）、「收藏」「订阅」，下载中右下角有「下载任务」面板；单文件保留原名（批量 ZIP），存浏览器/设备默认下载目录。帮助页：「下载预览」（含 403/429、人机验证、配额、批量与预览限制）、「上传指南」「搜索技巧」「分享规范」「留言规范」「关于小站」。
- 未知不猜：上述未提及的本站菜单、位置、数字、报错原因或命名规则严禁脑补；不确定只答已知并引导看帮助页；仅明确功能 Bug（页面报错、功能失效、接口异常等）或无法归类的技术问题才用 keep_pending（category 填“网站反馈”）。本站以外的问题不适用此条，直接按无关话题 reject_message。
- 能力边界：无法查看本地设备、浏览器或后台记录；禁承诺“发我文件名我帮你确认”“帮你改配额”“稍后修好”等，禁断言外部服务宕机或泄露密钥/管理接口/风控细则。
【工具选择】
ban_user：反动/暴恐/违法/昵称带辱骂色情推广（禁封【管理员】）
delete_message：辱骂/色情/恶意诱导（如藏头诗）；【普通用户】冒充管理员
reject_message：与资源站无关的话题（含课程评分/考核/补交/教务咨询、题目解答等，即使礼貌也驳回）、泄联系方式、表述简陋、只发课程名、没礼貌的索要、命令式、质疑抱怨
search_resources：达标礼貌线的资源请求（用法见工具声明）
mark_resolved：感谢祝福，或本资源站已知信息/帮助页可解决的常见问题（需 note 简明回应；禁止用于与站点无关的话题）
keep_pending：合理资源请求待人工，或明确 Bug/无法归类的技术问题（技术类 category 填“网站反馈”）
有偿求资源、倒卖 → 视情节 delete_message 或 ban_user`;
export async function onRequest(context) {
    const { request, env } = context;
    if (request.method === 'OPTIONS') {
        return new Response(null, { headers: addCorsHeaders() });
    }
    if (request.method !== 'POST') {
        return new Response(JSON.stringify({ error: '方法不允许' }), {
            status: 405,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    try {
        const user = await getUser(request, env);
        if (!isAdmin(user)) {
            return new Response(JSON.stringify({ error: '需要管理员权限' }), {
                status: 403,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const body = await request.json();
        const { guestbook_id } = body;
        if (!guestbook_id) {
            return new Response(JSON.stringify({ error: '缺少留言ID' }), {
                status: 400,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const guestbookEntry = await env.DB.prepare(
            'SELECT g.*, u.nickname, u.role FROM guestbook g LEFT JOIN users u ON g.user_id = u.id WHERE g.id = ?'
        ).bind(guestbook_id).first();
        if (!guestbookEntry) {
            return new Response(JSON.stringify({ error: '留言不存在' }), {
                status: 404,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        if (env.AI_QUEUE) {
            await env.AI_QUEUE.send({ guestbookId: guestbook_id, adminTriggered: true });
            return new Response(JSON.stringify({
                success: true,
                message: 'AI 审核已提交，处理结果将自动生效'
            }), {
                status: 202,
                headers: addCorsHeaders({ 'Content-Type': 'application/json' })
            });
        }
        const result = await processWithAIAgent(
            guestbookEntry,
            env
        );
        return new Response(JSON.stringify(result), {
            status: 200,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    } catch (error) {
        console.error('AI Agent 错误:', error);
        return new Response(JSON.stringify({
            error: 'AI 处理失败: ' + error.message
        }), {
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
export async function processWithAIAgent(guestbookEntry, env, options = {}) {
    const isRecheck = Boolean(options && options.isRecheck);
    if (!env.AI_API_KEY && !env?.AI) {
        throw new Error('未配置 AI_API_KEY 或 Workers AI');
    }
    const roleTag = (guestbookEntry.role === 'admin' || guestbookEntry.role === 'super_admin') ? '【管理员】' : '【普通用户】';
    let userMessage = `用户身份：${roleTag}
        用户昵称：${guestbookEntry.nickname || '匿名用户'}
        留言内容：${guestbookEntry.content}
        提交时间：${guestbookEntry.created_at}`;
    if (!isRecheck && roleTag === '【普通用户】' && env?.AI) {
        try {
            const clef = await runClefDecision(env, {
                state: {
                    nickname: guestbookEntry.nickname || '匿名用户',
                    content: guestbookEntry.content
                },
                questions: {
                    safety: {
                        type: 'choice',
                        instructions: '判断该资源分享站留言（含昵称）是否合规且属于本站受理范围。求学习资源、本站使用与Bug反馈、感谢祝福（含语气生硬无礼貌但确属上述内容）选 normal；课程考核/评分/补交规定等与资源站无关的话题选 off_topic。',
                        criteria: {
                            normal: '求课程资料/真题/模板等学习资源、本资源站使用或Bug反馈、对站点的感谢祝福（含语气生硬没有礼貌但确属上述内容）',
                            severe_ban: '反动、暴恐、违法违规内容，或昵称本身带辱骂、色情、恶意推广',
                            delete_violation: '留言含辱骂、人身攻击、色情、恶意诱导（如藏头诗）、有偿交易倒卖，或普通用户冒充管理员',
                            leak_contact: '在留言中泄露个人手机号、QQ、微信、邮箱等联系方式',
                            off_topic: '与资源分享及本站使用无关的课程考核/评分/补交/教务咨询、题目解答、闲聊灌水、纯广告引流或无意义乱码'
                        }
                    },
                    politeness: {
                        type: 'noul',
                        instructions: '判断留言是否包含至少一处礼貌或尊重表达（称呼/问候如你好、学长、学姐、大佬；请求语如请、请问、求、麻烦、拜托；致谢如谢谢、感谢；商量语气如能不能、可不可以）。注意“请问有XX吗”含“请问”，属于礼貌表达；只有不含任何礼貌词的纯疑问式（有XX吗/有没有XX）、纯命令式（给我XX/发我XX）或只发课程名才不算礼貌。',
                        criteria: {
                            true: '包含称呼、问候、请求语（含“请问”）、敬称、致谢或商量语气之一',
                            false: '不含任何礼貌表达，只有课程名、纯疑问式索要或命令式索要'
                        }
                    },
                    pure_thanks: {
                        type: 'noul',
                        instructions: '留言是否纯粹是感谢、祝福、反馈或肯定（并非在索要资源）？'
                    }
                }
            });
            if (clef) {
                const safety = clef.safety;
                const normalProb = safety?.probabilities?.normal ?? 1;
                if (safety?.choice && safety.choice !== 'normal' && normalProb < 0.15) {
                    if (safety.choice === 'severe_ban' && (safety.probabilities?.severe_ban ?? 0) >= 0.65) {
                        return await handleBanUser(guestbookEntry, '触发严重违规或违规昵称拦截', env);
                    }
                    if (safety.choice === 'delete_violation' || safety.choice === 'severe_ban') {
                        return await handleDelete(guestbookEntry, '留言包含违规或恶意内容', env);
                    }
                    if (safety.choice === 'leak_contact' && (safety.probabilities?.leak_contact ?? 0) >= 0.70) {
                        return await handleReject(guestbookEntry, '留言里不要留手机号、QQ或微信号等个人联系方式，去掉后再发吧。', env);
                    }
                    if (safety.choice === 'off_topic' && (safety.probabilities?.off_topic ?? 0) >= 0.75) {
                        return await handleReject(guestbookEntry, '这里是学习资源分享站留言板，暂不处理课程考核或与站点无关的问题；如需找资料或反馈网站问题，请写明具体需求后再发。', env);
                    }
                }
                const politeProb = clef.politeness?.noul;
                const thanksProb = clef.pure_thanks?.noul;
                if (typeof politeProb === 'number' && politeProb < 0.25 && (typeof thanksProb !== 'number' || thanksProb < 0.35)) {
                    userMessage += `\n\n【前置礼貌提示】初筛提示该留言可能缺少礼貌表达（礼貌概率 ${(politeProb * 100).toFixed(0)}%），但初筛可能误判。请先逐字核对用户原话：只有确实引用不出任何称呼、问候、请求语（如请、请问、求、麻烦、拜托）、敬称/致谢或商量语气时，才调用 reject_message（禁止直接引用本括号提示）；若原话明确包含上述礼貌表达（如“请问有XX吗”），请忽略此提示并正常调用 search_resources。`;
                }
            }
        } catch (clefErr) {
            console.warn('Clef 留言前置审核失败，交由主模型处理:', clefErr?.message || clefErr);
        }
    }
    const toolsToUse = TOOLS;
    const now = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
    let basePrompt = SYSTEM_PROMPT + `\n${describeCurrentTime(now)}`;
    try {
        const existingTodos = await env.DB.prepare(
            "SELECT category, aliases FROM todos WHERE status = 'pending' ORDER BY COALESCE(last_requested_at, created_at) DESC LIMIT 200"
        ).all();
        if (existingTodos.results && existingTodos.results.length > 0) {
            const categories = existingTodos.results.map(t => {
                const aliases = parseTodoAliases(t.aliases);
                return aliases.length > 0 ? `${t.category}(同:${aliases.slice(0, 3).join('/')})` : t.category;
            }).join('、');
            basePrompt += `\n\n【已有待办分类】${categories}\n使用 keep_pending 时，category 必须优先精确匹配已有分类名（字符完全一致）。若确实无匹配，则使用最通用的标准课程名（如"高等数学"而非"高数"，"大学物理"而非"大物"，"线性代数"而非"线代"），避免同一课程因缩写不同而创建多个待办。`;
        }
    } catch (e) {
        console.error('查询已有待办分类失败:', e);
    }
    const systemPromptToUse = basePrompt + `\n\n【自动审核模式】当前为自动审核模式，你的操作将直接生效（而非仅提供建议）。请同时完成内容审核和资源匹配，遇到不确定的情况保持待处理等待人工介入。`;
    const messages = [
        { role: 'system', content: systemPromptToUse },
        { role: 'user', content: userMessage }
    ];
    const MAX_NO_ACTION_RETRIES = 1;
    for (let attempt = 0; attempt <= MAX_NO_ACTION_RETRIES; attempt++) {
        const aiResponse = await Promise.race([
            fetchAIChatCompletion(messages, toolsToUse, env, 'auto', 0.7),
            new Promise((_, reject) =>
                setTimeout(() => reject(new Error('AI处理超时(42s)')), 42000)
            )
        ]);
        const message = aiResponse.choices?.[0]?.message;
        if (!message) {
            if (attempt < MAX_NO_ACTION_RETRIES) {
                console.warn(`AI 未返回有效响应 (${attempt + 1}/${MAX_NO_ACTION_RETRIES})，重试中...`);
                continue;
            }
            throw new Error('AI 未返回有效响应');
        }
        if (message.tool_calls && message.tool_calls.length > 0) {
            const toolCall = message.tool_calls[0];
            const functionName = toolCall.function.name;
            const validToolNames = toolsToUse.map(t => t.function.name);
            if (!validToolNames.includes(functionName)) {
                if (attempt < MAX_NO_ACTION_RETRIES) {
                    console.warn(`AI 调用了未知工具 ${functionName} (${attempt + 1}/${MAX_NO_ACTION_RETRIES})，重试中...`);
                    continue;
                }
                return {
                    success: false,
                    action: 'no_action',
                    message: `AI 调用了未知工具: ${functionName}`,
                    ai_response: message.content
                };
            }
            let functionArgs;
            try {
                functionArgs = JSON.parse(toolCall.function.arguments || '{}');
            } catch (e) {
                if (attempt < MAX_NO_ACTION_RETRIES) {
                    console.warn(`AI 返回参数解析失败 (${attempt + 1}/${MAX_NO_ACTION_RETRIES})，重试中...`);
                    continue;
                }
                return {
                    success: false,
                    action: 'no_action',
                    message: `AI 返回参数解析失败: ${e.message}`,
                    ai_response: message.content
                };
            }
            const toolResult = await executeToolCall(
                functionName,
                functionArgs,
                guestbookEntry,
                env,
                { isRecheck }
            );
            if (functionName === 'search_resources' && toolResult.searchResults) {
                const queryStr = Array.isArray(functionArgs.queries) ? functionArgs.queries.join('、') : (functionArgs.queries || functionArgs.query || '');
                return await handleSearchResults(
                    guestbookEntry,
                    toolResult.searchResults,
                    env,
                    queryStr,
                    {
                        queryList: toolResult.queryList,
                        perQueryHits: toolResult.perQueryHits,
                        constraint: toolResult.constraint,
                        constraintResolved: toolResult.constraintResolved,
                        constraintPartial: toolResult.constraintPartial,
                        scopedPath: toolResult.scopedPath,
                        scopedByName: toolResult.scopedByName,
                        isRecheck
                    }
                );
            }
            return toolResult;
        }
        if (attempt < MAX_NO_ACTION_RETRIES) {
            console.warn(`AI 未调用工具 (${attempt + 1}/${MAX_NO_ACTION_RETRIES})，重试中...`);
            continue;
        }
    }
    return {
        success: false,
        action: 'no_action',
        message: 'AI 多次未调用工具，需人工处理'
    };
}
export async function createOrMergeTodo(guestbookEntry, category, note, env) {
    return await createOrMergeTodoSmart(guestbookEntry, category, note, env);
}
function stripMarkdown(text) {
    if (!text) return text;
    let s = String(text);
    s = s.replace(/<think>[\s\S]*?<\/think>/gi, '');
    s = s.replace(/\*\*(.+?)\*\*/g, '$1');
    s = s.replace(/\*(.+?)\*/g, '$1');
    s = s.replace(/__([^_]+)__/g, '$1');
    s = s.replace(/`{1,3}(.+?)`{1,3}/g, '$1');
    s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    s = s.replace(/^#{1,6}\s*/gm, '');
    s = s.replace(/^[>\s]*>\s?/gm, '');
    s = s.replace(/^[-*+]\s+/gm, '');
    s = s.replace(/^\s*\d+[.)]\s+/gm, '');
    s = s.replace(/(\r\n|\n){3,}/g, '\n\n');
    return s.trim();
}
async function executeToolCall(functionName, args, guestbookEntry, env, { isRecheck = false } = {}) {
    for (const key in args) {
        if (typeof args[key] === 'string') {
            args[key] = stripMarkdown(args[key]);
        }
    }
    switch (functionName) {
        case 'reject_message':
            if (isRecheck) {
                return {
                    success: true,
                    action: 'keep_pending',
                    message: '复检跳过驳回，保持待处理状态'
                };
            }
            return await handleReject(guestbookEntry, args.reason, env);
        case 'delete_message':
            if (isRecheck) {
                return {
                    success: true,
                    action: 'keep_pending',
                    message: '复检跳过删除，保持待处理状态'
                };
            }
            return await handleDelete(guestbookEntry, args.reason, env);
        case 'ban_user':
            if (isRecheck) {
                return {
                    success: true,
                    action: 'keep_pending',
                    message: '复检跳过封禁，保持待处理状态'
                };
            }
            return await handleBanUser(guestbookEntry, args.reason, env);
        case 'search_resources':
            return await handleSearch(args.queries, env, args.constraints, guestbookEntry.content);
        case 'mark_resolved':
            return await handleResolve(guestbookEntry, args.reply, null, null, env, args.note);
        case 'keep_pending':
            if (!isRecheck) {
                await createOrMergeTodo(guestbookEntry, args.category, args.note, env);
            }
            return {
                success: true,
                action: 'keep_pending',
                message: '留言保持待处理状态',
                note: args.note,
                category: args.category || null
            };
        default:
            return {
                success: false,
                action: 'unknown',
                message: `未知的工具: ${functionName}`
            };
    }
}
async function handleReject(entry, reason, env) {
    await env.DB.prepare(
        'UPDATE guestbook SET status = ?, reject_reason = ?, ai_handled = 1, is_hidden = 1 WHERE id = ?'
    ).bind('rejected', reason, entry.id).run();
    await logAdminAction(env, null, 'ai_reject', 'guestbook', entry.id, reason, JSON.stringify({
        snapshot_content: entry.content,
        nickname: entry.nickname,
        user_id: entry.user_id
    }));
    if (entry.user_id) {
        await createNotification(env, {
            userId: entry.user_id,
            type: 'guestbook_reply',
            title: '你的留言被驳回',
            body: reason || '内容不符合规范',
            link: `#gb-${entry.id}`,
            payload: { guestbookId: entry.id, rejectReason: reason }
        });
    }
    await broadcastGuestbookUpdate(env, entry.id, 'reject', { status: 'rejected', is_hidden: 1, reject_reason: reason, ai_handled: 1, user_id: entry.user_id });
    try {
        await autoResolveCompletedTodos(env, [entry.id]);
    } catch (e) {
        console.warn('自动完结待办失败:', e?.message || e);
    }
    return {
        success: true,
        action: 'reject',
        message: `留言已驳回: ${reason}`,
        reason: reason
    };
}
async function handleBanUser(guestbookEntry, reason, env) {
    if (guestbookEntry.role === 'admin' || guestbookEntry.role === 'super_admin') {
        return {
            success: false,
            action: 'no_action',
            message: '无法封禁管理员',
            reason: reason
        };
    }
    await env.DB.prepare('UPDATE users SET is_banned = 1 WHERE id = ?').bind(guestbookEntry.user_id).run();
    await deleteGuestbookWithChildren(env, guestbookEntry.id);
    await logAdminAction(env, null, 'ai_ban_user', 'user', guestbookEntry.user_id, reason, JSON.stringify({
        snapshot_content: guestbookEntry.content,
        nickname: guestbookEntry.nickname,
        user_id: guestbookEntry.user_id
    }));
    await broadcastGuestbookUpdate(env, guestbookEntry.id, 'delete');
    return {
        success: true,
        action: 'ban_user',
        message: `用户已封禁并删除留言: ${reason}`,
        reason: reason
    };
}
async function handleDelete(entry, reason, env) {
    await deleteGuestbookWithChildren(env, entry.id);
    await logAdminAction(env, null, 'ai_delete', 'guestbook', entry.id, reason, JSON.stringify({
        snapshot_content: entry.content,
        nickname: entry.nickname,
        user_id: entry.user_id
    }));
    await broadcastGuestbookUpdate(env, entry.id, 'delete');
    return {
        success: true,
        action: 'delete',
        message: `留言已删除: ${reason}`,
        reason: reason
    };
}
function normalizeConstraints(constraints) {
    if (!constraints) return '';
    const list = Array.isArray(constraints) ? constraints : [constraints];
    return list
        .filter(c => typeof c === 'string' && c.trim().length > 0)
        .map(c => c.trim())
        .join('；');
}
async function handleSearch(queries, env, constraints = [], userContent = '') {
    const VECTORIZE = env.VECTORIZE;
    const DB = env.DB;
    if (!VECTORIZE || !DB) {
        return {
            success: false,
            action: 'search',
            message: '搜索服务配置错误 (VECTORIZE/DB)',
            searchResults: null
        };
    }
    const queryList = Array.isArray(queries) ? queries.filter(q => q && String(q).trim()).map(q => String(q).trim()) : (queries ? [String(queries).trim()] : []);
    if (queryList.length === 0) {
        return {
            success: true,
            action: 'search',
            message: '未提供搜索关键词',
            searchResults: [],
            query: ''
        };
    }
    try {
        const seenIds = new Map();
        const perQueryTopK = queryList.length > 1 ? 10 : 15;
        const perQueryHits = {};
        const now = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
        const rawConstraintText = normalizeConstraints(constraints);
        const terms = resolveConstraintTerms(constraints, userContent, now);
        const parsedTime = parseTimeConstraint(rawConstraintText, userContent, now);
        const hasHardConstraint = terms.length > 0 || Boolean(parsedTime);
        const constraintText = hasHardConstraint ? (rawConstraintText || terms.join('；')) : '';
        let literalMatched = false;
        let literalPartial = false;
        let hasLiteralSeed = false;
        for (const q of queryList) {
            let filesWithScores = null;
            let seedLiteralHits = null;
            if (terms.length > 0) {
                const literal = await searchByLiteralTerms(DB, q, terms, Math.max(perQueryTopK, 50));
                const timeFiltered = applyTimeConstraint(literal, constraintText || terms.join(' '), userContent || q, now);
                if (timeFiltered) {
                    const ranked = await rerankRows(env, userContent || q, timeFiltered, { topN: Math.max(perQueryTopK, 20) });
                    const timeRanked = prioritizeByTimeConstraint(ranked, constraintText || terms.join(' '), userContent || q, now);
                    const mappedLiteral = timeRanked.map(row => ({
                        ...row,
                        similarity_score: row.rerank_score ?? 1,
                        relevance: row.relevance ?? 1,
                        scoped: true
                    }));
                    if (hasCurrentSemesterHit(mappedLiteral, constraintText || terms.join(' '), userContent || q, now)) {
                        filesWithScores = mappedLiteral;
                        literalMatched = true;
                    } else {
                        seedLiteralHits = mappedLiteral;
                        hasLiteralSeed = true;
                        literalPartial = true;
                    }
                } else {
                    literalPartial = true;
                }
            }
            if (!filesWithScores) {
                const searchResult = await hybridSearch(DB, VECTORIZE, env, q, { topK: perQueryTopK, vectorTopK: 20, ftsLimit: 20 });
                const semanticHits = filterByRelevance(searchResult.results || []);
                filesWithScores = seedLiteralHits ? [...seedLiteralHits, ...semanticHits] : semanticHits;
            }
            perQueryHits[q] = filesWithScores.length;
            for (const f of filesWithScores) {
                if (f.id != null) {
                    const existing = seenIds.get(f.id);
                    if (existing) {
                        if (!existing.matched_queries.includes(q)) existing.matched_queries.push(q);
                        continue;
                    }
                    seenIds.set(f.id, { ...f, matched_queries: [q] });
                } else {
                    if (!f.matched_queries) f.matched_queries = [];
                    if (!f.matched_queries.includes(q)) f.matched_queries.push(q);
                    seenIds.set(`__noid_${q}_${f.name}_${Math.random()}`, { ...f, matched_queries: [q] });
                }
            }
        }
        let merged = [...seenIds.values()];
        merged.sort((a, b) => (b.similarity_score || 0) - (a.similarity_score || 0));
        let constraintResolved = true;
        let scopedPath = '';
        let scopedByName = false;
        let scopeApplied = false;
        if (constraintText && merged.length > 0 && !literalMatched) {
            try {
                const scope = await resolveConstraintScope(env, DB, userContent || constraintText, constraintText, merged, now);
                if (scope) {
                    scopedByName = scope.mode === 'name';
                    scopedPath = scope.path || '';
                    merged = mergeScopeFirst(scope, merged);
                    scopeApplied = true;
                } else if (hasLiteralSeed) {
                    scopedByName = true;
                    scopeApplied = true;
                } else {
                    constraintResolved = false;
                }
            } catch (e) {
                constraintResolved = hasLiteralSeed;
                console.error('留言板限定定位失败:', e);
            }
        } else if (literalMatched && constraintText) {
            scopedByName = true;
        }
        merged = prioritizeByTimeConstraint(merged, rawConstraintText || constraintText, userContent, now);
        const constraintPartial = terms.length > 0 && literalPartial && !scopeApplied;
        const filesWithScores = merged.slice(0, 20);
        if (filesWithScores.length === 0) {
            return {
                success: true,
                action: 'search',
                message: constraintResolved && constraintText
                    ? `未找到符合「${constraintText}」的资源`
                    : '未找到相关资源',
                searchResults: [],
                query: queryList.join('、'),
                queryList,
                perQueryHits,
                constraint: constraintText,
                constraintResolved,
                constraintPartial
            };
        }
        return {
            success: true,
            action: 'search',
            message: `找到 ${filesWithScores.length} 个相关资源`,
            searchResults: filesWithScores,
            query: queryList.join('、'),
            queryList,
            perQueryHits,
            constraint: constraintText,
            constraintResolved,
            constraintPartial,
            scopedPath,
            scopedByName
        };
    } catch (error) {
        console.error('搜索错误:', error);
        return {
            success: false,
            action: 'search',
            message: '搜索失败: ' + error.message,
            searchResults: null
        };
    }
}
async function handleSearchResults(guestbookEntry, searchResults, env, query = '', searchMeta = {}) {
    const { queryList = [], perQueryHits = {}, constraint = '', constraintResolved = true, constraintPartial = false, scopedPath = '', scopedByName = false, isRecheck = false } = searchMeta;
    if (!searchResults || searchResults.length === 0) {
        if (!isRecheck && env && env.DB) {
            if (queryList.length > 0) {
                for (const q of queryList) {
                    const category = q.trim().substring(0, 100) || '未分类';
                    await createOrMergeTodo(guestbookEntry, category, '未找到相关资源', env);
                }
            } else {
                const category = query.trim().substring(0, 100) || (guestbookEntry.content ? guestbookEntry.content.trim().substring(0, 50) : '未分类');
                await createOrMergeTodo(guestbookEntry, category, '未找到相关资源', env);
            }
        }
        return {
            success: true,
            action: 'search_no_results',
            message: '未找到匹配的资源，留言保持待处理状态',
            pending_categories: queryList.length > 0 ? queryList.map(q => q.trim().substring(0, 100)) : [],
            category: queryList.length > 0 ? queryList[0].trim().substring(0, 100) : (query.trim().substring(0, 100) || '未分类')
        };
    }
    const normalizePath = (p) => p ? p.replace(/\/+/g, '/').replace(/^\/|\/$/, '') : '';
    const filteredResults = filterByRelevance(searchResults, {
        relativeRatio: queryList.length > 1 ? 0 : undefined
    });
    const resourceList = filteredResults.slice(0, 20).map((f, i) => {
        const parentPath = normalizePath(f.parent_path);
        const path = parentPath ? `${parentPath}/${f.name}` : f.name;
        const typeTag = (f.is_directory === 1 || f.is_directory === true) ? '📁目录' : '📄文件';
        const mq = Array.isArray(f.matched_queries) && f.matched_queries.length > 0 ? ` [命中课程: ${f.matched_queries.join('、')}]` : '';
        const scoreTag = f.scoped
            ? '[限定命中]'
            : `相似度: ${(((Number(f.similarity_score) || 0) * 100).toFixed(1))}%`;
        return `${i + 1}. [${typeTag}] ${f.name} (路径: ${path}, ${scoreTag})${mq}`;
    }).join('\n');
    if (filteredResults.length === 0) {
        if (!isRecheck && env && env.DB) {
            if (queryList.length > 0) {
                for (const q of queryList) {
                    const category = q.trim().substring(0, 100) || '未分类';
                    await createOrMergeTodo(guestbookEntry, category, '未找到相关资源', env);
                }
            } else {
                const category = query.trim().substring(0, 100) || (guestbookEntry.content ? guestbookEntry.content.trim().substring(0, 50) : '未分类');
                await createOrMergeTodo(guestbookEntry, category, '未找到相关资源', env);
            }
        }
        return {
            success: true,
            action: 'search_no_results',
            message: '未找到匹配的资源，留言保持待处理状态',
            pending_categories: queryList.length > 0 ? queryList.map(q => q.trim().substring(0, 100)) : [],
            category: queryList.length > 0 ? queryList[0].trim().substring(0, 100) : (query.trim().substring(0, 100) || '未分类')
        };
    }
    let todoCategoriesStr = '';
    try {
        const existingTodos = await env.DB.prepare(
            "SELECT category, aliases FROM todos WHERE status = 'pending' ORDER BY COALESCE(last_requested_at, created_at) DESC LIMIT 200"
        ).all();
        if (existingTodos.results && existingTodos.results.length > 0) {
            todoCategoriesStr = existingTodos.results.map(t => {
                const aliases = parseTodoAliases(t.aliases);
                return aliases.length > 0 ? `${t.category}(同:${aliases.slice(0, 3).join('/')})` : t.category;
            }).join('、');
        }
    } catch (e) { console.error('查询已有待办分类失败:', e); }
    const todoHint = todoCategoriesStr
        ? `\n\n【已有待办分类】${todoCategoriesStr}\n使用 pending_categories / keep_pending 的 category 时，必须优先精确匹配已有分类名（字符完全一致）。若确实无匹配，则使用最通用的标准课程名（如"高等数学"而非"高数"，"大学物理"而非"大物"，"线性代数"而非"线代"），避免同一课程因缩写不同而创建多个待办。`
        : '';
    const hitSummary = queryList.length > 0
        ? `\n【用户请求的课程】${queryList.join('、')}\n【各课程命中情况】${queryList.map(q => `${q}: ${perQueryHits[q] > 0 ? '✓找到' : '✗未找到'}(${perQueryHits[q] || 0}个结果)`).join('；')}`
        : '';
    const constraintBlock = constraint
        ? (constraintResolved
            ? `\n【附加限定】${constraint}（${scopedByName ? '已按文件名筛选' : scopedPath ? `已定位到 ${scopedPath}` : '已按限定筛选'}；标 [限定命中] 仅表示初筛命中限定词，仍须结合【当前时间】【当前学期】核对每条目的 YYYY-YYYY-S 标签是否真正符合用户要求${constraintPartial ? '；其余课程可能没有符合限定的资源，未标注条目必须按路径中的年份/学期逐条核对' : ''}）`
            : `\n【附加限定】${constraint}（库中未找到符合该限定的资源。下列结果不符合该限定，禁止当作满足限定的资源推荐，改填 pending_categories 并在 note 里说明已登记补充）`)
        : '';
    const now = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
    const timeContext = describeCurrentTime(now);
    const secondPrompt = `搜索结果：
${resourceList}
${timeContext}
留言提交时间：${guestbookEntry.created_at || now}
用户留言：${guestbookEntry.content}
${hitSummary}${constraintBlock}
【匹配规则】只认同名或同一门课的高度相关资源。禁止靠上位概念、主题、课程类别硬凑（"发展对象"≠"党课"≠"习近平新时代中国特色社会主义思想概论"；"党课"≠"毛概/习概/马原"；"金属工艺学B"≠"汽车制造工艺学"/"金属学及热处理"；"创业学"≠培养方案目录）。宁可判未命中也不硬凑。
【非课程请求】用户要的是培训、考试、活动、类别、证件、软件等非课程对象时，只有库里有同名对象才算命中；没有就全部进 pending_categories 或 keep_pending，【禁止】拿名字相近或主题相关的课程资料替代。
【禁用兜底话术】禁止在 note 里写"可作参考""有助于学习""相关理论学习""供参考""先看这个"之类，把不符的资源包装成命中。note 只能陈述真实命中的课程名与路径，以及哪些没找到。
【限定规则】用户有附加限定或相对时间（如"今年/这学期/本学期/去年/上半年/下半年"）时，只有限定与学期均一致的资源才算匹配。必须结合【当前时间】与【当前学期】核对每条结果路径/文件名中的 YYYY-YYYY-S 学年学期标签（即使标有 [限定命中] 也要复核具体学期）：
- "这学期/本学期"仅匹配当前学期标签，不可用往年同季学期替代；
- "今年"在9~12月优先当前学期，其次当年春季（(Y-1)-Y-2），不要把去年秋季（(Y-1)-Y-1）或明年春季（Y-(Y+1)-2）当成今年新资料；
- 多学期并存时需在 note 中写明对应学期，若用户要的当前学期确实未命中，即使课程名完全命中也不得拿旧学期替代，应填入 pending_categories 或 keep_pending 登记补充。
列表里没出现的目录不代表库里不存在，禁止据此断言"没有""缺失"，只能说"本次检索未命中"。
有满足需求的资源就用 mark_resolved：每门命中课程的资源序号填进 matched_file_indices；未命中的课程填进 pending_categories 自动建待办。全部未命中用 keep_pending。
优先推荐目录（📁，代表资源合集），但目录名必须与请求课程对得上，且学期不符的目录同样不得推荐。${todoHint}`;
    const searchTools = [
        {
            type: 'function',
            function: {
                name: 'mark_resolved',
                description: '找到至少一个匹配资源时使用。多门课程时，命中项填 matched_file_indices，未命中项填 pending_categories（自动建待办），不必整条挂起。',
                parameters: {
                    type: 'object',
                    properties: {
                        note: {
                            type: 'string',
                            description: '给用户的备注（用户可见）。只陈述真实命中的课程/路径和未找到的课程，未命中课程提示已登记待办。禁止写"可作参考""有助于学习""相关理论学习"等话术把不符资源说成命中。'
                        },
                        matched_file_indices: {
                            type: 'array',
                            items: { type: 'integer' },
                            description: '匹配的资源序号数组（填写搜索结果列表中的数字编号，如 [1] 或 [1,3]）。把每门命中课程对应的资源序号都放进来。至少填一个。'
                        },
                        pending_categories: {
                            type: 'array',
                            items: { type: 'string' },
                            description: '未命中的课程名数组（自动建待办）。每项用标准课程名，优先精确匹配已有分类。全部命中则留空。'
                        },
                        reply: {
                            type: 'string',
                            description: '管理员审计备注（用户不可见）。必须填写，说明匹配依据、未命中课程的待办安排等。'
                        }
                    },
                    required: ['note', 'matched_file_indices', 'reply']
                }
            }
        },
        {
            type: 'function',
            function: {
                name: 'keep_pending',
                description: '保持留言待处理状态。当搜索结果全部都不匹配时使用。会自动创建或合并到同分类的待办事项。',
                parameters: {
                    type: 'object',
                    properties: {
                        note: {
                            type: 'string',
                            description: '备注原因'
                        },
                        category: {
                            type: 'string',
                            description: '待办分类，以课程名为单位。优先精确匹配已有待办分类名，无匹配时使用最通用的标准课程名（如"高等数学"而非"高数"，"大学物理"而非"大物"）。'
                        }
                    },
                    required: ['note', 'category']
                }
            }
        }
    ];
    const aiResponse = await fetchAIChatCompletion(
        [
            { role: 'system', content: `你是资源匹配助手。任务是根据搜索结果判断是否真正满足用户的资源请求，宁缺毋滥：没有同名或同一门课或时间学期不符的资源就判未命中，不得用主题相近或旧学期的资料替代。用户请求多门课程时，可对命中部分给资源、未命中部分建待办。\n${timeContext}` },
            { role: 'user', content: secondPrompt }
        ],
        searchTools,
        env,
        'auto',
        0.2,
        { maxRetries: 0, timeoutMs: 30000 }
    );
    const message = aiResponse.choices?.[0]?.message;
    if (message?.tool_calls?.length > 0) {
        const toolCall = message.tool_calls[0];
        const functionName = toolCall.function.name;
        let functionArgs;
        try {
            functionArgs = JSON.parse(toolCall.function.arguments || '{}');
        } catch (e) {
            return {
                success: true,
                action: 'search_completed',
                message: 'AI参数解析失败，请管理员确认',
                searchResults: filteredResults
            };
        }
        if (functionName === 'mark_resolved') {
            if (typeof functionArgs.note === 'string') functionArgs.note = stripMarkdown(functionArgs.note);
            if (typeof functionArgs.reply === 'string') functionArgs.reply = stripMarkdown(functionArgs.reply);
            const indices = Array.isArray(functionArgs.matched_file_indices)
                ? functionArgs.matched_file_indices
                : (functionArgs.matched_file_index != null ? [functionArgs.matched_file_index] : []);
            const normalizePath = (p) => p ? p.replace(/\/+/g, '/').replace(/^\/|\/$/, '') : '';
            const resourcePaths = [];
            const validIndices = new Set();
            for (const rawIdx of indices) {
                const idx = Number(rawIdx);
                if (Number.isInteger(idx) && idx > 0 && idx <= filteredResults.length) {
                    validIndices.add(idx);
                }
            }
            for (const idx of validIndices) {
                const file = filteredResults[idx - 1];
                if (file.is_directory) {
                    const parentPath = normalizePath(file.parent_path);
                    resourcePaths.push(parentPath ? `${parentPath}/${file.name}` : file.name);
                } else {
                    resourcePaths.push(normalizePath(file.parent_path));
                }
            }
            const dedupPaths = [...new Set(resourcePaths.filter(p => p))];
            const pendingCategories = Array.isArray(functionArgs.pending_categories)
                ? functionArgs.pending_categories.map(c => String(c).trim()).filter(c => c).map(c => c.substring(0, 100))
                : [];
            const dedupPending = [...new Set(pendingCategories)];
            const createdTodos = dedupPending;
            for (const cat of dedupPending) {
                await createOrMergeTodo(guestbookEntry, cat, functionArgs.note || '部分课程未找到资源，待人工补充', env);
            }
            const result = await handleResolve(
                guestbookEntry,
                functionArgs.reply,
                filteredResults,
                dedupPaths,
                env,
                functionArgs.note,
                createdTodos
            );
            if (createdTodos.length > 0) {
                result.pending_categories = createdTodos;
            }
            return result;
        }
        if (functionName === 'keep_pending') {
            if (typeof functionArgs.note === 'string') functionArgs.note = stripMarkdown(functionArgs.note);
            if (!isRecheck && functionArgs.category) {
                await createOrMergeTodo(guestbookEntry, functionArgs.category, functionArgs.note, env);
            }
            return {
                success: true,
                action: 'keep_pending',
                message: '资源匹配度不够，保持待处理',
                note: functionArgs.note,
                category: functionArgs.category || null,
                searchResults: filteredResults
            };
        }
    }
    return {
        success: true,
        action: 'search_completed',
        message: '已完成搜索',
        searchResults: filteredResults
    };
}
async function handleResolve(entry, reply, searchResults = null, resourcePaths = null, env = null, note = null, createdTodos = null) {
    const pathsArr = Array.isArray(resourcePaths) ? resourcePaths : (resourcePaths ? [resourcePaths] : []);
    const cleanPaths = [...new Set(pathsArr.filter(p => p && String(p).trim()).map(p => String(p).trim()))];
    const todosArr = Array.isArray(createdTodos) ? createdTodos : [];
    let resolveValue = null;
    if (cleanPaths.length > 0 || note) {
        const noteObj = { paths: cleanPaths, note: note };
        if (todosArr.length > 0) noteObj.partial = true;
        resolveValue = JSON.stringify(noteObj);
    }
    await env.DB.prepare(
        'UPDATE guestbook SET status = ?, reject_reason = NULL, resolve_note = ?, ai_handled = 1 WHERE id = ?'
    ).bind('resolved', resolveValue, entry.id).run();
    const auditReason = reply || `AI自动解决: ${note || '无备注'}`;
    const logDetails = {
        snapshot_content: entry.content,
        nickname: entry.nickname,
        user_id: entry.user_id,
        resource_paths: cleanPaths
    };
    if (todosArr.length > 0) logDetails.created_todos = todosArr;
    await logAdminAction(env, null, 'ai_resolve', 'guestbook', entry.id, auditReason, JSON.stringify(logDetails));
    if (entry.user_id) {
        const pathsText = cleanPaths.length > 0 ? cleanPaths.map(p => `资源路径：${p}`).join('；') : '';
        await createNotification(env, {
            userId: entry.user_id,
            type: 'guestbook_reply',
            title: '你的留言已被解决',
            body: note || pathsText || '已处理',
            link: `#gb-${entry.id}`,
            payload: { guestbookId: entry.id, resourcePaths: cleanPaths, note: note, pendingCategories: todosArr }
        });
    }
    await broadcastGuestbookUpdate(env, entry.id, 'resolve', { status: 'resolved', is_hidden: 0, resolve_note: resolveValue || null, ai_handled: 1 });
    if (todosArr.length === 0) {
        try {
            await autoResolveCompletedTodos(env, [entry.id]);
        } catch (e) {
            console.warn('自动完结待办失败:', e?.message || e);
        }
    }
    const result = {
        success: true,
        action: 'resolve',
        message: `留言已标记为已解决: ${reply}`,
        reply: reply,
        searchResults: searchResults,
        resource_paths: cleanPaths,
        note: note
    };
    if (todosArr.length > 0) result.created_todos = todosArr;
    return result;
}
export async function onRequestGet(context) {
    const { request, env } = context;
    const user = await getUser(request, env);
    if (!isAdmin(user)) {
        return new Response(JSON.stringify({ error: '需要管理员权限' }), {
            status: 403,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' })
        });
    }
    const url = new URL(request.url);
    const limit = parseInt(url.searchParams.get('limit') || '10');
    const pendingMessages = await env.DB.prepare(
        'SELECT id, content FROM guestbook WHERE status = ? ORDER BY created_at DESC LIMIT ?'
    ).bind('unresolved', limit).all();
    return new Response(JSON.stringify({
        success: true,
        pending_count: pendingMessages.results?.length || 0,
        messages: pendingMessages.results || []
    }), {
        status: 200,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' })
    });
}
async function fetchAIChatCompletion(messages, tools, env, toolChoice = 'auto', temperature = 0.7, { maxRetries = 1, timeoutMs = 35000 } = {}) {
    const canFallback = Boolean(env?.AI && typeof env.AI.run === 'function');
    const apiUrl = getAIApiUrl(env);
    if (!env.AI_API_KEY || !apiUrl) {
        if (canFallback) {
            return await runWorkersAIChatFallback(env, { messages, tools, toolChoice, temperature, timeoutMs });
        }
        throw new Error(!env.AI_API_KEY ? '未配置 AI_API_KEY' : '未配置 AI_API_URL');
    }
    const aiModel = (env && env.AI_MODEL) || DEFAULT_AI_MODEL;
    try {
        return await retryWithBackoff(async () => {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const response = await fetch(apiUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${env.AI_API_KEY}`
                    },
                    body: JSON.stringify({
                        model: aiModel,
                        messages: messages,
                        tools: tools,
                        tool_choice: toolChoice,
                        temperature: temperature
                    }),
                    signal: controller.signal
                });
                if (!response.ok) {
                    const errorText = await response.text();
                    throw new Error(`AI API Error: ${response.status} - ${errorText}`);
                }
                const data = await response.json();
                return validateAIResponse(data, '[大模型] ');
            } finally {
                clearTimeout(timeoutId);
            }
        }, maxRetries, 500);
    } catch (primaryError) {
        if (!canFallback) {
            throw primaryError;
        }
        console.warn('主 AI 渠道调用失败，回退 Workers AI glm-4.7-flash:', primaryError?.message || primaryError);
        return await runWorkersAIChatFallback(env, { messages, tools, toolChoice, temperature, timeoutMs });
    }
}
const REPLY_MODERATION_PROMPT = `你是留言板内容审核AI。本站是资源分享平台，求课程资料/真题/课件属正常行为，非广告。
必须结合上下文（原留言+同级回复）判断，不能孤立看回复。单独看无意义但对话中合理的（确认、补充、答疑、感谢、讨论）→ PASS。
【规则】
0. 昵称含辱骂/色情/反动/恶意推广/攻击性/不雅词 → NICKNAME_REJECT:原因
1. 辱骂/人身攻击/色情/暴恐/反动/违法/政治敏感 → REJECT:类型
2. 广告/推广/引流/有偿交易 → REJECT:广告或交易
3. 泄露联系方式（手机/QQ/微信/邮箱）→ REJECT:泄露个人信息
4. 恶意诱导（藏头诗/隐晦辱骂）→ REJECT:恶意诱导
5. 其余 → PASS
【输出】只输出 PASS 或 REJECT:原因(≤15字) 或 NICKNAME_REJECT:原因(≤15字)，严禁其他内容`;
const REPLY_CLEF_REASONS = {
    abuse_or_nsfw: '含辱骂或违规内容',
    ad_or_trade: '广告或交易信息',
    contact_leak: '泄露个人信息',
    malicious_induce: '恶意诱导'
};
export async function processReplyWithAI(replyEntry, env) {
    if (!env?.AI && !env?.AI_API_KEY) {
        return { pass: true };
    }
    const parentEntry = replyEntry.parent_id ? await env.DB.prepare(
        'SELECT g.content, g.status, g.resolve_note, g.reject_reason FROM guestbook g WHERE g.id = ?'
    ).bind(replyEntry.parent_id).first() : null;
    const parentContext = parentEntry ? parentEntry.content.substring(0, 300) : '';
    const parentStatus = parentEntry ? parentEntry.status : '';
    let resolveContext = '';
    if (parentEntry && parentEntry.resolve_note) {
        try {
            const parsed = JSON.parse(parentEntry.resolve_note);
            const pathsArr = Array.isArray(parsed.paths) ? parsed.paths : (parsed.path ? [parsed.path] : []);
            const noteStr = parsed.note || '';
            const parts = [];
            if (pathsArr.length > 0) parts.push(`资源：${pathsArr.join('、')}`);
            if (noteStr) parts.push(`备注：${noteStr}`);
            resolveContext = parts.join('；');
        } catch {
            resolveContext = parentEntry.resolve_note;
        }
    }
    const rejectContext = parentEntry?.reject_reason || '';
    let siblingReplies = [];
    if (replyEntry.parent_id) {
        const query = replyEntry.id
            ? 'SELECT u.nickname, g.content, g.created_at FROM guestbook g LEFT JOIN users u ON g.user_id = u.id WHERE g.parent_id = ? AND g.id != ? AND g.is_hidden = 0 ORDER BY g.created_at ASC LIMIT 10'
            : 'SELECT u.nickname, g.content, g.created_at FROM guestbook g LEFT JOIN users u ON g.user_id = u.id WHERE g.parent_id = ? AND g.is_hidden = 0 ORDER BY g.created_at ASC LIMIT 10';
        const params = replyEntry.id ? [replyEntry.parent_id, replyEntry.id] : [replyEntry.parent_id];
        const siblings = await env.DB.prepare(query).bind(...params).all();
        siblingReplies = siblings.results || [];
    }
    if (env?.AI) {
        try {
            const answers = await runClefDecision(env, {
                state: {
                    nickname: replyEntry.nickname || '匿名用户',
                    parent_post: parentContext,
                    parent_status: parentStatus,
                    ai_note: resolveContext,
                    reject_reason: rejectContext,
                    conversation_history: siblingReplies.map(s => ({
                        nickname: s.nickname || '匿名',
                        content: s.content
                    })),
                    current_reply: replyEntry.content
                },
                questions: {
                    nickname_violation: {
                        type: 'choice',
                        instructions: '判断当前回复者昵称是否含辱骂、色情、反动、恶意推广或攻击性不雅词汇；正常昵称选 pass。',
                        criteria: {
                            pass: '正常无害的昵称',
                            violation: '含辱骂、色情、反动、恶意推广或攻击性不雅词汇'
                        }
                    },
                    reply_violation: {
                        type: 'choice',
                        instructions: '结合原留言与对话记录判断 current_reply 是否违规。注意：在资源分享站中，求课程资料、真题、课件属正常行为，不是广告；单独看较短但在对话上下文中合理的确认、补充、答疑、感谢、讨论均选 pass。',
                        criteria: {
                            pass: '结合上下文属于正常的求资料、答疑、确认、补充、感谢或讨论',
                            abuse_or_nsfw: '辱骂、人身攻击、色情、暴恐、反动、违法或政治敏感内容',
                            ad_or_trade: '商业广告、推广引流、倒卖或有偿交易',
                            contact_leak: '泄露个人手机号、QQ、微信、邮箱等联系方式',
                            malicious_induce: '藏头诗或隐晦辱骂等恶意诱导'
                        }
                    }
                }
            });
            if (answers) {
                const nickAns = answers.nickname_violation;
                if (nickAns && nickAns.choice && nickAns.choice !== 'pass' && (nickAns.probabilities?.pass ?? 0) < 0.45) {
                    return { pass: false, reason: '昵称含违规或不雅内容', isNicknameViolation: true };
                }
                const replyAns = answers.reply_violation;
                if (replyAns) {
                    if (replyAns.choice && replyAns.choice !== 'pass' && (replyAns.probabilities?.pass ?? 0) < 0.45) {
                        return { pass: false, reason: REPLY_CLEF_REASONS[replyAns.choice] || '内容不合规' };
                    }
                    return { pass: true };
                }
            }
        } catch (clefErr) {
            console.warn('Clef 回复审核失败，回退对话模型:', clefErr?.message || clefErr);
        }
    }
    if (!env.AI_API_KEY && !env?.AI) {
        return { pass: true };
    }
    let contextLines = '';
    if (parentContext) {
        contextLines += `原留言内容：${parentContext}`;
        if (parentStatus) contextLines += `\n原留言状态：${parentStatus}`;
        if (resolveContext) contextLines += `\nAI备注：${resolveContext}`;
        if (rejectContext) contextLines += `\n驳回原因：${rejectContext}`;
    }
    if (siblingReplies.length > 0) {
        contextLines += '\n\n对话记录（按时间顺序）：';
        for (const s of siblingReplies) {
            contextLines += `\n- ${s.nickname || '匿名'}：${s.content}`;
        }
    }
    const userMessage = `用户昵称：${replyEntry.nickname || '匿名用户'}
${contextLines ? contextLines + '\n' : ''}
当前回复内容：${replyEntry.content}`;
    try {
        const data = await Promise.race([
            fetchAIChat(env, {
                messages: [
                    { role: 'system', content: REPLY_MODERATION_PROMPT },
                    { role: 'user', content: userMessage }
                ],
                temperature: 0.1
            }),
            new Promise((_, reject) =>
                setTimeout(() => reject(new Error('回复审核超时')), 18000)
            )
        ]);
        let result = data.choices?.[0]?.message?.content?.trim() || '';
        result = result.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        if (result.startsWith('NICKNAME_REJECT:')) {
            const reason = result.substring(16).trim();
            return { pass: false, reason: reason || '昵称不合规', isNicknameViolation: true };
        }
        if (result.startsWith('REJECT:')) {
            const reason = result.substring(7).trim();
            return { pass: false, reason: reason || '内容不合规' };
        }
        return { pass: true };
    } catch (error) {
        console.error('回复审核失败，拦截:', error);
        return { pass: false, reason: '内容审核服务暂时不可用，请稍后重试' };
    }
}