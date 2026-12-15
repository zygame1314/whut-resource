import { verifyToken, requireJwtSecret, checkRateLimit, getRequestRateLimitKey, checkContentLength } from '../utils.js';
const addCorsHeaders = (headers = {}) => {
    return {
        ...headers,
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    };
};
const RL_MAX = 20;
const MAX_URL_LENGTH = 2000;
const MAX_BODY_BYTES = 2048;
const SafetyStatus = {
    SAFE: 'safe',
    DANGEROUS: 'dangerous',
    UNKNOWN: 'unknown',
};
const ThreatTypeLabels = {
    'MALWARE': '恶意软件',
    'SOCIAL_ENGINEERING': '钓鱼/欺诈网站',
    'UNWANTED_SOFTWARE': '不受欢迎的软件',
    'POTENTIALLY_HARMFUL_APPLICATION': '潜在有害应用',
    'THREAT_TYPE_UNSPECIFIED': '未知威胁',
};
const FAVICON_SERVICES = [
    { url: (origin) => `https://favicon.cccyun.cc/${origin}/`, referer: 'https://www.baidu.com/' },
    { url: (origin) => `https://www.google.com/s2/favicons?sz=64&domain=${origin.replace(/^https?:\/\//, '')}`, referer: null },
    { url: (origin) => `https://favicon.im/${origin}`, referer: null },
    { url: (origin) => `https://api.iowen.cn/favicon/${origin.replace(/^https?:\/\//, '').replace(/\/$/, '')}.png`, referer: 'https://www.baidu.com/' },
];
function domainPattern(domain) {
    const escaped = domain.replace(/\./g, '\\.');
    return new RegExp(`(?:^|\\.)${escaped}$`, 'i');
}

const WHUT_DEFAULT_DESC = '武汉理工大学校内网站或内网系统，可能需要连接校园网、通过 WebVPN 访问或进行统一身份认证。';
const WHUT_FALLBACK_FAVICON = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#1d4ed8"/><path d="M32 12L10 23l22 11 22-11-22-11zm-14 17v12c0 5.5 6.3 10 14 10s14-4.5 14-10V29l-14 7-14-7z" fill="#fff"/></svg>')}`;
let whutFaviconCache = null;

const WHUT_PRESETS = [
    { pattern: domainPattern('i.whut.edu.cn'), title: '武汉理工大学校园信息网', description: '武汉理工大学校内信息发布平台，发布学校各部门、学院通知公告及校内新闻动态（通常需校园网或 VPN/WebVPN 访问）。', isWhut: true },
    { pattern: domainPattern('zhlgd.whut.edu.cn'), title: '智慧理工大（统一身份认证）', description: '武汉理工大学统一身份认证与一站式网上服务门户，支持单点登录校内各业务系统。', isWhut: true },
    { pattern: domainPattern('webvpn.whut.edu.cn'), title: '武汉理工大学 WebVPN', description: '武汉理工大学校外安全访问入口，校外免客户端登录即可访问校内内网系统与学术资源。', isWhut: true },
    { pattern: domainPattern('vpn.whut.edu.cn'), title: '武汉理工大学校园 VPN', description: '武汉理工大学校外 VPN 接入服务（aTrust），用于校外访问校内专网资源。', isWhut: true },
    { pattern: domainPattern('jwxt.whut.edu.cn'), title: '武汉理工大学本科生教务系统', description: '武汉理工大学教务管理信息系统（课表、成绩、学籍与考务查询），通常需校园网或 WebVPN 访问。', isWhut: true },
    { pattern: domainPattern('jwxk.whut.edu.cn'), title: '武汉理工大学本科生选课系统', description: '武汉理工大学本科生网上选课系统，通常仅在选课期间或校园网/WebVPN 环境下开放。', isWhut: true },
    { pattern: domainPattern('jwc.whut.edu.cn'), title: '武汉理工大学本科生院（教务处）', description: '武汉理工大学本科生院官方网站，发布教学通知、培养方案、考试安排与教务系统入口。', isWhut: true },
    { pattern: domainPattern('yjsgl.whut.edu.cn'), title: '武汉理工大学研究生教育管理信息系统', description: '武汉理工大学研究生教务与培养管理系统，提供选课、成绩、培养方案及学位申请等服务。', isWhut: true },
    { pattern: domainPattern('gd.whut.edu.cn'), title: '武汉理工大学研究生院', description: '武汉理工大学研究生院官方网站，发布招生、培养、学位管理与各类研究生通知。', isWhut: true },
    { pattern: domainPattern('jxpt.whut.edu.cn'), title: '武汉理工大学在线教育综合平台', description: '武汉理工大学网络教学平台，提供课程资料下载、作业提交与在线学习互动。', isWhut: true },
    { pattern: domainPattern('lib.whut.edu.cn'), title: '武汉理工大学图书馆', description: '武汉理工大学图书馆，提供馆藏检索、座位与空间预约、学位论文及中外文学术数据库访问。', isWhut: true },
    { pattern: domainPattern('yktapp.whut.edu.cn'), title: '武汉理工大学校园一卡通', description: '武汉理工大学校园一卡通服务平台，用于校园卡充值、消费查询及统一认证服务。', isWhut: true },
    { pattern: domainPattern('mail.whut.edu.cn'), title: '武汉理工大学校园邮箱', description: '武汉理工大学师生官方电子邮箱（@whut.edu.cn）登录入口。', isWhut: true },
    { pattern: domainPattern('nic.whut.edu.cn'), title: '武汉理工大学网络信息中心', description: '武汉理工大学网络信息中心，提供校园网指南、一卡通、统一身份认证与信息化服务支持。', isWhut: true },
    { pattern: domainPattern('jcc.whut.edu.cn'), title: '武汉理工大学计划财务处', description: '武汉理工大学计划财务处及财务综合服务入口，提供财务公告与报销查询。', isWhut: true },
    { pattern: domainPattern('pay.whut.edu.cn'), title: '武汉理工大学校园统一缴费平台', description: '武汉理工大学校园统一支付与学杂费网上缴费平台。', isWhut: true },
    { pattern: domainPattern('cwsf.whut.edu.cn'), title: '武汉理工大学财务缴费平台', description: '武汉理工大学校园学杂费网上缴费与查询平台。', isWhut: true },
    { pattern: domainPattern('xuegong.whut.edu.cn'), title: '武汉理工大学智慧学工平台', description: '武汉理工大学学生工作综合管理与服务平台。', isWhut: true },
    { pattern: domainPattern('xgb.whut.edu.cn'), title: '武汉理工大学学生工作部', description: '武汉理工大学学生工作部官方网站，发布学生管理、资助与日常通知。', isWhut: true },
    { pattern: domainPattern('stuplaza.whut.edu.cn'), title: '武汉理工大学学工在线', description: '武汉理工大学学工在线平台，提供思想政治教育、奖惩资助与学生日常服务。', isWhut: true },
    { pattern: domainPattern('scc.whut.edu.cn'), title: '武汉理工大学就业信息网', description: '武汉理工大学学生就业指导中心，提供招聘信息、宣讲会日程与就业手续服务。', isWhut: true },
    { pattern: domainPattern('welcome.whut.edu.cn'), title: '武汉理工大学迎新网', description: '武汉理工大学新生线上报到、入学指南与信息填报入口。', isWhut: true },
    { pattern: domainPattern('aqjc.whut.edu.cn'), title: '武汉理工大学智慧实验室安全管理平台', description: '武汉理工大学实验室安全准入考试、隐患排查与安全管理平台。', isWhut: true },
    { pattern: domainPattern('kfy.whut.edu.cn'), title: '武汉理工大学科学技术发展院', description: '武汉理工大学科学技术发展院官网，发布科研项目申报与科技管理信息。', isWhut: true },
    { pattern: domainPattern('cgyztb.whut.edu.cn'), title: '武汉理工大学采购与招标管理办公室', description: '武汉理工大学招标公告与采购业务管理平台。', isWhut: true },
    { pattern: /^(?:www\.)?whut\.edu\.cn$/i, title: '武汉理工大学官网', description: '武汉理工大学（WHUT）官方门户网站。', isWhut: true },
];

const MATRIX_FRIEND_PRESETS = [
    { pattern: domainPattern('resource.haolishare.com'), title: '武理资源共享平台', description: '一个无偿分享武理学习资源的小站。人会各奔东西，但知识永恒传承。', domain: 'resource.haolishare.com' },
    { pattern: domainPattern('exam.haoli.space'), title: '武理 · 题栈 —— CWA', description: '在线组题练习', domain: 'exam.haoli.space' },
    { pattern: domainPattern('resource.law100.xyz'), title: 'Resource —— law100', description: '高速下载资源站大文件', domain: 'resource.law100.xyz' },
    { pattern: domainPattern('zongce.haolishare.com'), title: '综测计算器 —— 毫厘', description: '综合素质测评核算', domain: 'zongce.haolishare.com' },
    { pattern: domainPattern('pe.melichem.cn'), title: '体育在线考试题库 —— MeLi', description: '体育理论考试题目查询', domain: 'pe.melichem.cn' },
    { pattern: domainPattern('home.haolishare.com'), title: '毫厘 — 站长主页', description: '武理资源共享平台站长主页', domain: 'home.haolishare.com' },
    { pattern: domainPattern('blog.zygame1314.com'), title: 'zygame1314 — 开发者主页', description: '武理资源共享平台开发者主页与博客', domain: 'blog.zygame1314.com' },
    { pattern: domainPattern('github.com'), pathPattern: /^\/zygame1314\/whut-resource(?:\/.*)?$/i, title: 'whut-resource — GitHub 仓库', description: '武理资源共享平台开源仓库，源码、反馈与共建', domain: 'github.com' },
    { pattern: domainPattern('xiaoya-get.zygame1314.com'), title: '便捷服务', description: '小雅、清华社等快速方案', domain: 'xiaoya-get.zygame1314.com' },
];

const SPA_PRESETS = [
    ...WHUT_PRESETS,
    ...MATRIX_FRIEND_PRESETS,
    { pattern: domainPattern('bilibili.com'), title: '哔哩哔哩', description: '哔哩哔哩是国内知名的视频弹幕网站，这里有及时的动漫新番，活跃的ACG氛围，有创意的Up主。', domain: 'bilibili.com' },
    { pattern: domainPattern('123pan.com'), title: '123云盘', description: '123云盘为您提供高速、安全、稳定的网盘存储服务。', domain: '123pan.com' },
    { pattern: domainPattern('douyin.com'), title: '抖音', description: '抖音 - 记录美好生活', domain: 'douyin.com' },
    { pattern: domainPattern('kdocs.cn'), title: '金山文档', description: '金山文档是一款可多人实时协作编辑的在线文档，修改后自动保存，无需转换格式，支持多人在线协作编辑文档和表格。', domain: 'kdocs.cn' },
    { pattern: domainPattern('docs.qq.com'), title: '腾讯文档', description: '腾讯文档是一款可多人协作的在线文档，支持Word、Excel和PPT类型，支持多人实时编辑、批注和修订。', domain: 'docs.qq.com' },
    { pattern: domainPattern('shimo.im'), title: '石墨文档', description: '石墨文档，全新一代云端 Office，支持多人在线协作编辑文档和表格。', domain: 'shimo.im' },
    { pattern: domainPattern('yuque.com'), title: '语雀', description: '语雀，专业的云端知识库，面向个人和团队，提供构建知识体系的全新方式。', domain: 'yuque.com' },
    { pattern: domainPattern('pan.baidu.com'), title: '百度网盘', description: '百度网盘为您提供文件的网络备份、同步和分享服务。空间大、速度快、安全稳固。', domain: 'pan.baidu.com' },
    { pattern: domainPattern('pan.quark.cn'), title: '夸克网盘', description: '夸克网盘是夸克推出的云端存储服务，覆盖手机、PC、iPad三端，致力于为用户提供高效、智能、安全的数据存储与处理服务。', domain: 'pan.quark.cn' },
    { pattern: /^(?:[^.]+\.)*lanzou.\.com$/i, title: '蓝奏云', description: '蓝奏云网盘，不限速，支持云存储、云分享。', domain: 'lanzou.com' },
    { pattern: domainPattern('feishu.cn'), title: '飞书', description: '飞书是字节跳动旗下先进企业协作与管理平台，一站式整合即时沟通、日历、音视频会议、云文档、云盘、工作台等功能。', domain: 'feishu.cn' },
    { pattern: domainPattern('alipan.com'), title: '阿里云盘', description: '阿里云盘是一款速度快、不打扰、够安全、易于分享的网盘。', domain: 'alipan.com' },
    { pattern: domainPattern('xiaohongshu.com'), title: '小红书', description: '小红书 - 你的生活兴趣社区。', domain: 'xiaohongshu.com' }
];
function parseIpv4(host) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (!m) return null;
    const parts = m.slice(1).map(Number);
    if (parts.some(p => p > 255)) return null;
    return parts;
}

function isBlockedIpv4([a, b, c]) {
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    return a >= 224;
}

function hexPairToIpv4(hi, lo) {
    const h = Number.parseInt(hi, 16);
    const l = Number.parseInt(lo, 16);
    return `${h >> 8}.${h & 255}.${l >> 8}.${l & 255}`;
}

function isBlockedIpv6(ip) {
    if (ip === '::' || ip === '::1') return true;
    if (/^f[cd][0-9a-f]{0,2}:/.test(ip)) return true;
    if (/^fe[89ab][0-9a-f]?:/.test(ip)) return true;
    if (/^ff[0-9a-f]{0,2}:/.test(ip)) return true;
    if (/^64:ff9b::/.test(ip)) return true;
    return false;
}

function isBlockedHostname(hostname) {
    const h = String(hostname || '').toLowerCase().replace(/\.+$/, '');
    if (!h) return true;
    if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') ||
        h === 'metadata' || h === 'metadata.google.internal' || h === 'instance-data' ||
        h.endsWith('.internal')) {
        return true;
    }
    let ip = h;
    if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
    if (mappedHex) ip = hexPairToIpv4(mappedHex[1], mappedHex[2]);
    const compatibleHex = /^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
    if (compatibleHex) ip = hexPairToIpv4(compatibleHex[1], compatibleHex[2]);
    const mappedDotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
    if (mappedDotted) ip = mappedDotted[1];
    const compatibleDotted = /^::(\d{1,3}(?:\.\d{1,3}){3})$/.exec(ip);
    if (compatibleDotted) ip = compatibleDotted[1];
    const nat64 = /^64:ff9b::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
    if (nat64) ip = hexPairToIpv4(nat64[1], nat64[2]);
    const v4 = parseIpv4(ip);
    if (v4) return isBlockedIpv4(v4);
    if (ip.includes(':')) return isBlockedIpv6(ip);
    return false;
}
async function safeFetchWithFinalUrl(url, options = {}, maxRedirects = 3) {
    let current = url;
    for (let i = 0; i <= maxRedirects; i++) {
        const target = new URL(current);
        if (target.protocol !== 'http:' && target.protocol !== 'https:') {
            throw new Error(`不支持的协议: ${target.protocol}`);
        }
        if (isBlockedHostname(target.hostname)) {
            throw new Error('目标地址指向内网或本地地址');
        }
        const response = await fetch(current, { ...options, redirect: 'manual' });
        if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get('location');
            if (!location) return { response, finalUrl: current };
            current = new URL(location, current).toString();
            continue;
        }
        return { response, finalUrl: current };
    }
    throw new Error('重定向次数过多');
}
async function safeFetch(url, options = {}, maxRedirects = 3) {
    const { response } = await safeFetchWithFinalUrl(url, options, maxRedirects);
    return response;
}
async function fetchFaviconAsDataUrl(faviconUrl, externalSignal = null) {
    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        if (externalSignal) {
            externalSignal.addEventListener('abort', () => controller.abort());
        }
        const headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Referer': 'https://www.baidu.com/'
        };
        const response = await safeFetch(faviconUrl, {
            headers,
            signal: controller.signal,
        });
        clearTimeout(timeoutId);
        if (!response.ok) return null;
        const contentType = (response.headers.get('content-type') || 'image/x-icon').split(';')[0];
        if (!contentType.startsWith('image/')) return null;
        const buf = await response.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        return `data:${contentType};base64,${btoa(binary)}`;
    } catch (e) {
        console.warn('抓取 favicon 失败:', e.message);
        return null;
    }
}
async function fetchFaviconFromServices(origin, externalSignal = null) {
    const promises = FAVICON_SERVICES.map(async (svc) => {
        const target = svc.url(origin);
        const headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        };
        if (svc.referer) headers['Referer'] = svc.referer;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4000);
        if (externalSignal) {
            externalSignal.addEventListener('abort', () => controller.abort());
        }
        try {
            const response = await safeFetch(target, {
                headers,
                signal: controller.signal,
            });
            clearTimeout(timeoutId);
            if (!response.ok) throw new Error(`status ${response.status}`);
            const contentType = (response.headers.get('content-type') || '').split(';')[0];
            if (!contentType.startsWith('image/')) throw new Error(`bad content-type ${contentType}`);
            const buf = await response.arrayBuffer();
            if (buf.byteLength === 0) throw new Error('empty body');
            const bytes = new Uint8Array(buf);
            let binary = '';
            for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
            return `data:${contentType};base64,${btoa(binary)}`;
        } catch (e) {
            clearTimeout(timeoutId);
            throw e;
        }
    });
    try {
        return await Promise.any(promises);
    } catch (e) {
        return null;
    }
}
function isWhutHostname(hostname) {
    const h = String(hostname || '').toLowerCase().replace(/\.+$/, '');
    return h === 'whut.edu.cn' || h.endsWith('.whut.edu.cn');
}

function isWhutSsoLoginUrl(url) {
    return /zhlgd\.whut\.edu\.cn\/tpass/i.test(url) || /\/cas\/login/i.test(url);
}

async function getWhutFavicon(externalSignal = null) {
    if (whutFaviconCache) return whutFaviconCache;
    const fetched = await fetchFaviconFromServices('https://www.whut.edu.cn/', externalSignal);
    if (fetched) {
        whutFaviconCache = fetched;
        return fetched;
    }
    return WHUT_FALLBACK_FAVICON;
}

async function buildWhutFallbackInfo(hostname, externalSignal = null) {
    return {
        title: `武汉理工大学校内系统 (${hostname})`,
        description: WHUT_DEFAULT_DESC,
        favicon: await getWhutFavicon(externalSignal),
    };
}

async function fetchPageInfo(url, externalSignal = null) {
    let urlObj;
    try {
        urlObj = new URL(url);
    } catch (e) {
        return null;
    }
    const hostname = urlObj.hostname.toLowerCase();
    const isWhut = isWhutHostname(hostname);

    try {
        const preset = SPA_PRESETS.find(
            p => p.pattern.test(hostname) && (!p.pathPattern || p.pathPattern.test(urlObj.pathname))
        );
        if (preset) {
            if (preset.favicon) {
                return {
                    title: preset.title,
                    description: preset.description,
                    favicon: preset.favicon
                };
            }
            const favicon = preset.isWhut
                ? await getWhutFavicon(externalSignal)
                : await fetchFaviconFromServices(`https://${preset.domain}/`, externalSignal);
            return {
                title: preset.title,
                description: preset.description,
                favicon
            };
        }
    } catch (e) {
        console.warn('预置列表匹配出错:', e);
    }

    try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);
        if (externalSignal) {
            externalSignal.addEventListener('abort', () => controller.abort());
        }
        const { response, finalUrl } = await safeFetchWithFinalUrl(url, {
            method: 'GET',
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
                'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8,en-GB;q=0.7,en-US;q=0.6',
                'Accept-Encoding': 'gzip, deflate, br',
                'Cache-Control': 'no-cache',
                'Pragma': 'no-cache',
                'Sec-Fetch-Dest': 'document',
                'Sec-Fetch-Mode': 'navigate',
                'Sec-Fetch-Site': 'none',
                'Sec-Fetch-User': '?1',
                'Upgrade-Insecure-Requests': '1',
                'sec-ch-ua': '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
                'sec-ch-ua-mobile': '?0',
                'sec-ch-ua-platform': '"Windows"'
            },
            signal: controller.signal,
        });
        clearTimeout(timeoutId);
        if (!response.ok || (isWhut && isWhutSsoLoginUrl(finalUrl))) {
            return isWhut ? await buildWhutFallbackInfo(hostname, externalSignal) : null;
        }
        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('text/html')) {
            return { title: null, description: null, favicon: null, contentType: contentType.split(';')[0] };
        }
        const info = {
            title: null,
            description: null,
            iconHref: null,
            ogTitle: null,
            ogDesc: null
        };
        const rewriter = new HTMLRewriter()
            .on('title', {
                text(text) {
                    if (!info.title) info.title = '';
                    info.title += text.text;
                }
            })
            .on('meta[property="og:title"]', {
                element(element) {
                    const content = element.getAttribute('content');
                    if (content) info.ogTitle = content;
                }
            })
            .on('meta[name="description"]', {
                element(element) {
                    const content = element.getAttribute('content');
                    if (content) info.description = content;
                }
            })
            .on('meta[property="og:description"]', {
                element(element) {
                    const content = element.getAttribute('content');
                    if (content) info.ogDesc = content;
                }
            })
            .on('link[rel="icon"], link[rel="shortcut icon"]', {
                element(element) {
                    const href = element.getAttribute('href');
                    if (href && !info.iconHref) info.iconHref = href;
                }
            });
        await rewriter.transform(response).text();
        let title = info.title || info.ogTitle;
        if (title) {
            title = title.trim();
            if (title.length > 100) title = title.substring(0, 100) + '...';
        }
        let description = info.description || info.ogDesc;
        if (description) {
            description = description.trim();
            if (description.length > 200) description = description.substring(0, 200) + '...';
        }
        if (isWhut && !title && !description) {
            return await buildWhutFallbackInfo(hostname, externalSignal);
        }
        let favicon = null;
        if (info.iconHref) {
            try {
                const iconUrl = new URL(info.iconHref, urlObj.href).href;
                favicon = await fetchFaviconAsDataUrl(iconUrl, externalSignal);
            } catch (e) {
            }
        }
        if (!favicon) {
            favicon = isWhut
                ? await getWhutFavicon(externalSignal)
                : await fetchFaviconFromServices(urlObj.origin, externalSignal);
        }
        return {
            title,
            description: description || (isWhut ? WHUT_DEFAULT_DESC : null),
            favicon
        };
    } catch (e) {
        console.warn('抓取页面信息失败:', e.message);
        return isWhut ? await buildWhutFallbackInfo(hostname, externalSignal) : null;
    }
}
export async function onRequest(context) {
    const { request, env } = context;
    if (request.method === 'OPTIONS') {
        return new Response(null, {
            status: 204,
            headers: addCorsHeaders(),
        });
    }
    if (request.method !== 'POST') {
        return new Response(JSON.stringify({
            success: false,
            error: '方法不允许，请使用 POST'
        }), {
            status: 405,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const ipKey = getRequestRateLimitKey(request, 'url-safety', env);
    if (!checkRateLimit(ipKey, RL_MAX)) {
        return new Response(JSON.stringify({
            success: false,
            error: '请求过于频繁，请稍后再试'
        }), {
            status: 429,
            headers: { ...addCorsHeaders({ 'Content-Type': 'application/json' }), 'Retry-After': '60' },
        });
    }
    if (!checkContentLength(request, MAX_BODY_BYTES)) {
        return new Response(JSON.stringify({
            success: false,
            error: '请求体过大'
        }), {
            status: 413,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const authHeader = request.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return new Response(JSON.stringify({
            success: false,
            error: '未授权'
        }), {
            status: 401,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const token = authHeader.substring(7);
    const payload = await verifyToken(token, requireJwtSecret(env));
    if (!payload) {
        return new Response(JSON.stringify({
            success: false,
            error: '令牌无效'
        }), {
            status: 401,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    let body;
    try {
        body = await request.json();
    } catch (e) {
        return new Response(JSON.stringify({
            success: false,
            error: '请求体格式错误'
        }), {
            status: 400,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const { url } = body;
    if (!url || typeof url !== 'string') {
        return new Response(JSON.stringify({
            success: false,
            error: '缺少 url 参数'
        }), {
            status: 400,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    if (url.length > MAX_URL_LENGTH) {
        return new Response(JSON.stringify({
            success: false,
            error: 'URL 过长'
        }), {
            status: 400,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    let parsedUrl;
    try {
        parsedUrl = new URL(url);
    } catch (e) {
        return new Response(JSON.stringify({
            success: false,
            error: '无效的 URL 格式'
        }), {
            status: 400,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        return new Response(JSON.stringify({
            success: false,
            error: '仅支持 http/https 协议'
        }), {
            status: 400,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const hostname = parsedUrl.hostname.toLowerCase();
    if (hostname === 'localhost' || hostname === '0.0.0.0' || hostname.endsWith('.local') ||
        /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(hostname) ||
        /^\[?(::1|fe80:|fc00:|fd00:)/i.test(hostname)) {
        return new Response(JSON.stringify({
            success: true,
            status: 'dangerous',
            message: '检测到内网或本地地址，已拒绝抓取',
            threats: [{ type: 'SSRF', label: '内网地址' }],
            pageInfo: null,
        }), {
            status: 200,
            headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
        });
    }
    const abortController = new AbortController();
    const safetyPromise = checkUrlSafety(url, env);
    const pageInfoPromise = fetchPageInfo(url, abortController.signal);
    safetyPromise.then(result => {
        if (result.status === 'dangerous') {
            abortController.abort();
        }
    });
    const [safetyResult, pageInfo] = await Promise.all([
        safetyPromise,
        pageInfoPromise.catch(() => null)
    ]);
    return new Response(JSON.stringify({
        success: true,
        ...safetyResult,
        pageInfo: safetyResult.status === 'dangerous' ? null : pageInfo,
    }), {
        status: 200,
        headers: addCorsHeaders({ 'Content-Type': 'application/json' }),
    });
}
async function checkUrlSafety(url, env) {
    const apiKey = env.GOOGLE_SAFE_BROWSING_API_KEY;
    if (!apiKey) {
        return {
            status: SafetyStatus.UNKNOWN,
            message: '安全检测服务未启用',
            threats: [],
        };
    }
    try {
        const safeBrowsingUrl = `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${apiKey}`;
        const requestBody = {
            client: {
                clientId: 'whut-resource',
                clientVersion: '1.0.0'
            },
            threatInfo: {
                threatTypes: [
                    'MALWARE',
                    'SOCIAL_ENGINEERING',
                    'UNWANTED_SOFTWARE',
                    'POTENTIALLY_HARMFUL_APPLICATION'
                ],
                platformTypes: ['ANY_PLATFORM'],
                threatEntryTypes: ['URL'],
                threatEntries: [{ url: url }]
            }
        };
        const response = await fetch(safeBrowsingUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestBody),
        });
        if (!response.ok) {
            return {
                status: SafetyStatus.UNKNOWN,
                message: '安全检测服务暂时不可用',
                threats: [],
            };
        }
        const result = await response.json();
        if (result.matches && result.matches.length > 0) {
            const threats = result.matches.map(match => ({
                type: match.threatType,
                label: ThreatTypeLabels[match.threatType] || match.threatType,
            }));
            const uniqueThreats = Array.from(
                new Map(threats.map(t => [t.type, t])).values()
            );
            return {
                status: SafetyStatus.DANGEROUS,
                message: '该链接可能存在安全风险',
                threats: uniqueThreats,
            };
        }
        return {
            status: SafetyStatus.SAFE,
            message: '未检测到已知威胁',
            threats: [],
        };
    } catch (error) {
        console.error('URL 安全检测出错:', error);
        return {
            status: SafetyStatus.UNKNOWN,
            message: '检测过程中发生错误',
            threats: [],
        };
    }
}
export async function onRequestOptions() {
    return new Response(null, { status: 204, headers: addCorsHeaders() });
}
