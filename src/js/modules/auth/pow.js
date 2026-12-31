const POW_BENCHMARK_MS = 300;
const POW_MIN_BITS = 16;
const POW_MAX_BITS = 21;

const DEVICE_RANKS = [
    { hz: 0, name: '电子垃圾', icon: 'fa-trash-can' },
    { hz: 7500, name: '小霸王', icon: 'fa-gamepad' },
    { hz: 15000, name: '树莓派', icon: 'fa-microchip' },
    { hz: 30000, name: '入门手机', icon: 'fa-mobile-screen' },
    { hz: 60000, name: '旗舰手机', icon: 'fa-mobile' },
    { hz: 105000, name: '办公笔记本', icon: 'fa-laptop' },
    { hz: 180000, name: '游戏电脑', icon: 'fa-laptop-code' },
    { hz: 375000, name: '超频主机', icon: 'fa-fire' },
    { hz: 750000, name: '天河二号', icon: 'fa-building' },
    { hz: Infinity, name: '神威·太湖之光', icon: 'fa-mountain-sun' },
];

function getDeviceRank(hashRate) {
    if (!hashRate || hashRate <= 0) return DEVICE_RANKS[0];
    for (let i = 1; i < DEVICE_RANKS.length; i++) {
        if (hashRate < DEVICE_RANKS[i].hz) {
            return DEVICE_RANKS[i - 1];
        }
    }
    return DEVICE_RANKS[DEVICE_RANKS.length - 1];
}

async function powBindHash(action, fields) {
    const parts = [action || ''];
    for (const f of fields) parts.push(String(f == null ? '' : f));
    const msg = parts.join('|');
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(msg));
    const arr = Array.from(new Uint8Array(buf));
    return arr.map(b => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(str) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function canonicalJson(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    const keys = Object.keys(value).sort();
    return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

const ENV_FONT_CANDIDATES = [
    'Arial', 'Helvetica', 'Helvetica Neue', 'Times New Roman', 'Times',
    'Courier New', 'Courier', 'Georgia', 'Verdana', 'Tahoma', 'Trebuchet MS',
    'Impact', 'Comic Sans MS', 'Segoe UI', 'Calibri', 'Cambria', 'Consolas',
    'Roboto', 'Droid Sans', 'Droid Sans Fallback', 'Ubuntu',
    'Liberation Sans', 'DejaVu Sans', 'WenQuanYi Micro Hei', 'WenQuanYi Zen Hei',
    'Noto Sans', 'Noto Sans SC', 'Noto Sans CJK SC', 'Noto Serif CJK SC', 'Source Han Sans SC',
    'PingFang SC', 'Hiragino Sans GB', 'Heiti SC', 'STHeiti', 'Songti SC', 'Menlo', 'Monaco',
    'Microsoft YaHei', 'Microsoft JhengHei', 'SimSun', 'SimHei', 'KaiTi', 'FangSong',
    'MiSans', 'HarmonyOS Sans', 'HarmonyOS Sans SC', 'OPPO Sans', 'Apple Color Emoji', 'Noto Color Emoji'
];

function envProbeCanvas(nonce) {
    try {
        const canvas = document.createElement('canvas');
        canvas.width = 240;
        canvas.height = 60;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.textBaseline = 'top';
        ctx.font = '16px "Arial"';
        ctx.fillStyle = '#f60';
        ctx.fillRect(0, 0, 100, 30);
        ctx.fillStyle = '#069';
        ctx.fillText('WHUT|' + nonce, 2, 15);
        ctx.fillStyle = 'rgba(102,204,0,0.7)';
        ctx.font = '14px "Microsoft YaHei"';
        ctx.fillText('人机验证|' + nonce, 4, 32);
        ctx.globalCompositeOperation = 'multiply';
        ctx.beginPath();
        ctx.arc(140, 30, 25, 0, Math.PI * 2);
        ctx.fill();
        return canvas.toDataURL();
    } catch (e) {
        return null;
    }
}

function envProbeWebGL() {
    try {
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
        if (!gl) return null;
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
        const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
        const line = gl.getParameter(gl.ALIASED_LINE_WIDTH_RANGE);
        const params = [
            gl.getParameter(gl.VERSION),
            gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
            gl.getParameter(gl.MAX_TEXTURE_SIZE),
            gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
            gl.getParameter(gl.MAX_VERTEX_ATTRIBS),
            gl.getParameter(gl.MAX_VARYING_VECTORS),
            Array.isArray(line) || line ? Array.from(line).join('/') : '',
            Array.isArray(dims) || dims ? Array.from(dims).join('/') : ''
        ].join(',');
        return {
            vendor: String(vendor == null ? '' : vendor),
            renderer: String(renderer == null ? '' : renderer),
            params
        };
    } catch (e) {
        return null;
    }
}

function envProbeAudio(nonce) {
    return new Promise((resolve) => {
        let settled = false;
        const done = (value) => {
            if (settled) return;
            settled = true;
            resolve(Number.isFinite(value) ? value : 0);
        };
        try {
            const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
            if (!OfflineCtx) { done(0); return; }
            const ctx = new OfflineCtx(1, 44100, 44100);
            const osc = ctx.createOscillator();
            osc.type = 'triangle';
            osc.frequency.value = 2000 + (parseInt(nonce.slice(0, 4), 16) % 8000);
            const comp = ctx.createDynamicsCompressor();
            comp.threshold.value = -50;
            comp.knee.value = 40;
            comp.ratio.value = 12;
            comp.attack.value = 0;
            comp.release.value = 0.25;
            osc.connect(comp);
            comp.connect(ctx.destination);
            osc.start(0);
            const finish = (buffer) => {
                try {
                    const data = buffer.getChannelData(0);
                    let sum = 0;
                    const end = Math.min(6000, data.length);
                    for (let i = 4000; i < end; i++) sum += Math.abs(data[i]);
                    done(sum);
                } catch (e) {
                    done(0);
                }
            };
            if (typeof ctx.oncomplete !== 'undefined') {
                ctx.oncomplete = (e) => finish(e.renderedBuffer);
            }
            setTimeout(() => done(0), 2500);
            const pending = ctx.startRendering();
            if (pending && typeof pending.then === 'function') {
                pending.then(finish).catch(() => done(0));
            }
        } catch (e) {
            done(0);
        }
    });
}

function envProbeFonts(nonce) {
    const bases = ['monospace', 'sans-serif', 'serif'];
    const sampleText = 'mmmmmmmmmmlliWHUT' + nonce.slice(0, 6) + '资源';
    let count = 0;
    try {
        const host = document.body || document.documentElement;
        if (host) {
            const span = document.createElement('span');
            span.style.cssText = 'position:absolute;left:-9999px;top:-9999px;font-size:72px;white-space:nowrap;line-height:normal;';
            span.textContent = sampleText;
            host.appendChild(span);
            const baseline = {};
            for (const b of bases) {
                span.style.setProperty('font-family', b, 'important');
                baseline[b] = span.offsetWidth + 'x' + span.offsetHeight;
            }
            for (const font of ENV_FONT_CANDIDATES) {
                let detected = false;
                for (const b of bases) {
                    span.style.setProperty('font-family', `'${font}',${b}`, 'important');
                    if (span.offsetWidth + 'x' + span.offsetHeight !== baseline[b]) {
                        detected = true;
                        break;
                    }
                }
                if (detected) count++;
            }
            span.remove();
        }
    } catch (e) {
    }
    if (count > 0) return count;
    try {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (ctx) {
            const baseline = {};
            for (const b of bases) {
                ctx.font = `72px ${b}`;
                baseline[b] = ctx.measureText(sampleText).width;
            }
            for (const font of ENV_FONT_CANDIDATES) {
                let detected = false;
                for (const b of bases) {
                    ctx.font = `72px "${font}", ${b}`;
                    if (Math.abs(ctx.measureText(sampleText).width - baseline[b]) > 0.01) {
                        detected = true;
                        break;
                    }
                }
                if (detected) count++;
            }
        }
    } catch (e) {
    }
    return count;
}

function envProbeHardware() {
    const nav = navigator || {};
    const cores = Number(nav.hardwareConcurrency);
    const memory = Number(nav.deviceMemory);
    const dpr = Number(window.devicePixelRatio);
    let tzOffset = 0;
    try { tzOffset = -new Date().getTimezoneOffset(); } catch (e) { tzOffset = 0; }
    return {
        cores: Number.isInteger(cores) && cores >= 1 ? cores : 1,
        memory: Number.isInteger(memory) && memory >= 0 ? memory : 0,
        tzOffset: Number.isFinite(tzOffset) ? Math.round(tzOffset) : 0,
        langs: String(nav.language || (nav.languages && nav.languages[0]) || ''),
        dpr: Number.isFinite(dpr) && dpr > 0 ? dpr : 1,
        touch: ('ontouchstart' in window) || Number(nav.maxTouchPoints) > 0
    };
}

function envProbeRaf() {
    return new Promise((resolve) => {
        try {
            const start = performance.now();
            let done = false;
            const fallback = setTimeout(() => {
                if (done) return;
                done = true;
                resolve(16.7);
            }, 300);
            requestAnimationFrame(() => {
                if (done) return;
                done = true;
                clearTimeout(fallback);
                const delta = performance.now() - start;
                resolve(delta > 0 && delta <= 200 ? delta : 16.7);
            });
        } catch (e) {
            resolve(16.7);
        }
    });
}

async function collectEnvSignals(nonce, hashRate) {
    const canvasRaw = envProbeCanvas(nonce);
    if (!canvasRaw) throw new Error('当前环境不支持 Canvas，请使用标准浏览器访问');
    const webgl = envProbeWebGL();
    if (!webgl) throw new Error('当前环境不支持 WebGL，请使用标准浏览器访问');
    const [audio, raf] = await Promise.all([envProbeAudio(nonce), envProbeRaf()]);
    return {
        canvas: await sha256Hex(canvasRaw),
        webgl,
        audio,
        fonts: envProbeFonts(nonce),
        hardware: envProbeHardware(),
        timing: { raf: raf > 0 && raf <= 200 ? raf : 16.7, hashRate: Math.max(1, Math.round(hashRate) || 1) }
    };
}

async function buildEnvProof(nonce, hashRate) {
    const signals = await collectEnvSignals(nonce, hashRate);
    const digest = await sha256Hex(`${nonce}|${canonicalJson(signals)}`);
    return { nonce, digest, signals };
}

const POW_WORKER_CODE = `
var HEX_TABLE = (function() {
    var t = [];
    for (var i = 0; i < 256; i++) t.push(i.toString(16).padStart(2, '0'));
    return t;
})();

function sha256Bytes(data) {
    return crypto.subtle.digest('SHA-256', data);
}

function bytesToHex(buf) {
    var u8 = new Uint8Array(buf);
    var s = '';
    for (var i = 0; i < u8.length; i++) s += HEX_TABLE[u8[i]];
    return s;
}

var enc = new TextEncoder();

function hashHex(str) {
    return sha256Bytes(enc.encode(str)).then(bytesToHex);
}

self.onmessage = async function(e) {
    if (e.data.type === 'benchmark') {
        var durationMs = e.data.durationMs || 300;
        var sample = crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : 'b8c3f7a1e2d4';
        var count = 0;
        var start = performance.now();
        while (performance.now() - start < durationMs) {
            await hashHex(sample + ':' + count);
            count++;
        }
        var elapsed = performance.now() - start;
        var hashRate = Math.round(count / (elapsed / 1000));
        self.postMessage({ type: 'benchmark', hashRate: hashRate });
        return;
    }

    if (e.data.type === 'solve') {
        var challenge = e.data.challenge;
        var steps = e.data.steps;
        var interval = e.data.interval;
        var bindHash = e.data.bindHash || '';
        var x0 = await hashHex(challenge + ':' + bindHash);
        x0 = x0.substring(0, 16);
        var cur = x0;
        var checkpoints = [];
        var solveStart = performance.now();
        for (var step = 1; step <= steps; step++) {
            cur = (await hashHex(cur + ':' + step)).substring(0, 16);
            if (step % interval === 0) {
                checkpoints.push(cur);
                self.postMessage({
                    type: 'progress',
                    step: step,
                    hash: cur.substring(0, 12),
                    elapsed: performance.now() - solveStart
                });
            }
        }
        self.postMessage({ type: 'done', step: steps, checkpoints: checkpoints.join(''), hash: cur.substring(0, 12), elapsed: performance.now() - solveStart });
        return;
    }
};
`;

function createPowWorker() {
    const blob = new Blob([POW_WORKER_CODE], { type: 'application/javascript' });
    return new Worker(URL.createObjectURL(blob));
}

function powBenchmarkInWorker(durationMs) {
    return new Promise((resolve, reject) => {
        let worker;
        try { worker = createPowWorker(); } catch (e) { reject(e); return; }
        worker.onmessage = (e) => {
            if (e.data.type === 'benchmark') {
                worker.terminate();
                resolve(e.data.hashRate);
            }
        };
        worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || 'Worker error')); };
        worker.postMessage({ type: 'benchmark', durationMs });
    });
}

function solveChainInWorker(challenge, steps, interval, bindHash, onProgress) {
    return new Promise((resolve, reject) => {
        let worker;
        try { worker = createPowWorker(); } catch (e) { reject(e); return; }
        worker.onmessage = (e) => {
            if (e.data.type === 'progress') {
                if (onProgress) onProgress({ step: e.data.step, hash: e.data.hash, elapsed: e.data.elapsed });
            } else if (e.data.type === 'done') {
                worker.terminate();
                if (onProgress) onProgress({ step: e.data.step, hash: e.data.hash, phase: 'computed' });
                resolve({ checkpoints: e.data.checkpoints, elapsed: e.data.elapsed });
            }
        };
        worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || 'Worker error')); };
        worker.postMessage({ type: 'solve', challenge, steps, interval, bindHash });
    });
}

function getPowGatewayBase() {
    if (typeof API_ENDPOINTS !== 'undefined' && API_ENDPOINTS.powGateway) {
        return API_ENDPOINTS.powGateway;
    }
    return 'https://xiaoya-get-api.zygame1314.com/_verify';
}

async function fetchPowChallenge(hashRate, escalateBits, action, bindHash, envFallback) {
    const res = await fetch(`${getPowGatewayBase()}/challenge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            site: 'whut-resource',
            action: action || 'login',
            hashRate: Math.max(0, Math.round(hashRate) || 0),
            escalateBits: escalateBits || 0,
            bind: bindHash || '',
            envFallback: !!envFallback
        })
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.error || '获取 PoW 挑战失败');
    return {
        challenge: data.challenge,
        bits: data.bits,
        steps: data.steps,
        interval: data.interval,
        envNonce: data.envNonce || '',
        requiresBrowser: !!data.requiresBrowser,
        envFallback: !!data.envFallback,
        requiresCaptcha: !!data.requiresCaptcha,
        captchaSvg: data.captchaSvg || '',
        expiresIn: data.expiresIn,
        penalty: normalizePowPenalty(data.penalty)
    };
}

async function verifyPowAtGateway(payload) {
    const res = await fetch(`${getPowGatewayBase()}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
        const err = new Error(data.error || '人机验证失败');
        if (Array.isArray(data.envMissing) && data.envMissing.length) {
            err.envMissing = data.envMissing;
        }
        if (data.code) err.code = data.code;
        throw err;
    }
    return data;
}

function triggerCaptchaInvalid(input) {
    if (!input) return;
    input.classList.remove('is-invalid');
    void input.offsetWidth;
    input.classList.add('is-invalid');
    input.focus();
}

function promptGatewayCaptchaModal(svgHtml) {
    return new Promise((resolve, reject) => {
        const mask = document.createElement('div');
        mask.className = 'auth-modal pow-captcha-modal';
        mask.innerHTML = `
            <div class="auth-box pow-captcha-modal-box">
                <button class="close-btn" type="button" aria-label="关闭">&times;</button>
                <div class="pow-captcha-modal-head">
                    <div class="pow-captcha-modal-icon" aria-hidden="true"><i class="fas fa-shield-halved"></i></div>
                    <div>
                        <h3 class="auth-title pow-captcha-modal-title">安全二次校验</h3>
                        <p class="pow-captcha-modal-desc">当前网络触发额外保护，请计算下方算式结果</p>
                    </div>
                </div>
                <div class="pow-svg-captcha-row">
                    <div class="pow-svg-captcha-img">${svgHtml}</div>
                    <input type="text" inputmode="numeric" class="pow-svg-captcha-input" maxlength="6" autocomplete="off" placeholder="结果">
                </div>
                <button type="button" class="primary-btn full-width pow-svg-captcha-submit">
                    <span>确认继续</span>
                    <i class="fas fa-arrow-right"></i>
                </button>
            </div>`;
        document.body.appendChild(mask);
        requestAnimationFrame(() => requestAnimationFrame(() => mask.classList.add('is-open')));
        const input = mask.querySelector('.pow-svg-captcha-input');
        const submitBtn = mask.querySelector('.pow-svg-captcha-submit');
        const closeBtn = mask.querySelector('.close-btn');
        let closed = false;
        const cleanup = () => {
            if (closed) return false;
            closed = true;
            if (window.AccessibleModal) {
                window.AccessibleModal.close(mask);
            }
            mask.classList.remove('is-open');
            setTimeout(() => mask.remove(), 220);
            return true;
        };
        const cancel = () => {
            if (cleanup()) {
                reject(new Error('已取消人机验证'));
            }
        };
        closeBtn.onclick = cancel;
        if (window.AccessibleModal) {
            window.AccessibleModal.open(mask, {
                onClose: cancel,
                initialFocus: input
            });
        }
        const submit = () => {
            const v = (input.value || '').trim();
            if (!v) { triggerCaptchaInvalid(input); return; }
            if (cleanup()) {
                resolve(v);
            }
        };
        input.oninput = () => input.classList.remove('is-invalid');
        submitBtn.onclick = submit;
        input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };
        setTimeout(() => {
            if (!closed && mask.isConnected && (!window.AccessibleModal || window.AccessibleModal.isTop(mask))) {
                input.focus();
            }
        }, 140);
    });
}

function clampPowEscalateBits(bits) {
    const n = Math.floor(Number(bits) || 0);
    if (n <= 0) return 0;
    return Math.min(Math.max(n, POW_MIN_BITS), POW_MAX_BITS);
}

function normalizePowPenalty(penalty) {
    if (!penalty || typeof penalty !== 'object') return null;
    const reasons = Array.isArray(penalty.reasons)
        ? penalty.reasons.filter(r => typeof r === 'string' && r.trim()).slice(0, 4)
        : [];
    if (!reasons.length) return null;
    const appliedBits = Math.max(0, Number(penalty.appliedBits) || 0);
    const totalRaw = Math.max(0, Number(penalty.totalBits) || 0);
    return {
        rawBits: Math.max(0, Number(penalty.rawBits) || 0),
        appliedBits,
        totalBits: totalRaw > 0 ? Math.max(totalRaw, POW_MIN_BITS) : 0,
        bitsKnown: true,
        maxed: !!penalty.maxed,
        level: penalty.level === 'max' || penalty.level === 'severe' ? penalty.level : 'mild',
        reasons
    };
}

async function solvePowChallenge(onProgress, escalateBits, action, bindFields, options = {}) {
    const runOnce = async (useFallback) => {
        if (onProgress) onProgress({ step: 0, hash: '', phase: 'benchmark', challenge: '' });
        const hashRate = await powBenchmarkInWorker(POW_BENCHMARK_MS);
        if (onProgress) onProgress({ step: 0, hash: '', phase: 'benchmark_done', challenge: '', hashRate });
        const bindHash = (bindFields && bindFields.length) ? await powBindHash(action, bindFields) : '';
        if (onProgress) onProgress({ step: 0, hash: '', phase: 'fetching', challenge: '' });
        const { challenge, bits, steps, interval, envNonce, penalty, envFallback, requiresCaptcha, captchaSvg } =
            await fetchPowChallenge(hashRate, escalateBits, action, bindHash, useFallback);
        if (onProgress) onProgress({ step: 0, hash: '', phase: 'solving', challenge, penalty, powBits: bits });
        let lastHash = '';
        let computeDone = false;
        let captchaPending = !!(requiresCaptcha && captchaSvg);
        const solvePromise = solveChainInWorker(challenge, steps, interval, bindHash, (p) => {
            if (p.hash) lastHash = p.hash;
            if (p.phase === 'computed') {
                computeDone = true;
                if (onProgress) {
                    onProgress({
                        step: p.step,
                        hash: lastHash,
                        phase: captchaPending ? 'captcha' : 'verifying',
                        totalSteps: steps
                    });
                }
                return;
            }
            if (onProgress) onProgress({ step: p.step, hash: p.hash, phase: p.phase || 'computing', totalSteps: steps });
        });
        const envPromise = envNonce ? buildEnvProof(envNonce, hashRate) : Promise.resolve(null);
        const rawCaptchaPromise = captchaPending
            ? (typeof options.promptCaptcha === 'function'
                ? options.promptCaptcha(captchaSvg)
                : promptGatewayCaptchaModal(captchaSvg))
            : Promise.resolve('');
        const captchaPromise = rawCaptchaPromise.then((code) => {
            captchaPending = false;
            if (computeDone && onProgress) {
                onProgress({ step: steps, hash: lastHash, phase: 'verifying', totalSteps: steps });
            }
            return code;
        });
        const [{ checkpoints }, powEnv, captchaCode] = await Promise.all([solvePromise, envPromise, captchaPromise]);

        if (onProgress) onProgress({ step: steps, hash: lastHash, phase: 'verifying', totalSteps: steps });
        const verified = await verifyPowAtGateway({
            site: 'whut-resource',
            action: action || 'login',
            challenge,
            checkpoints,
            bind: bindHash,
            envProof: powEnv || undefined,
            captchaCode: captchaCode || undefined
        });
        if (onProgress) onProgress({ step: steps, hash: lastHash, phase: 'done', challenge, totalSteps: steps });
        return {
            powToken: verified.powToken,
            powBits: verified.bits || bits,
            powBind: bindHash,
            envFallback: !!envFallback
        };
    };

    try {
        return await runOnce(!!options.envFallback);
    } catch (e) {
        const allowFallback = action === 'login' || action === 'whut-login';
        if (!options.envFallback && allowFallback && Array.isArray(e?.envMissing) && e.envMissing.length) {
            return await runOnce(true);
        }
        throw e;
    }
}

async function solveLoginPowSilently(envFallback) {
    const result = await solvePowChallenge(() => {}, 0, 'login', null, { envFallback: !!envFallback });
    return {
        powToken: result.powToken,
        powBind: result.powBind
    };
}

async function silentLoginWithPow(email, password) {
    const postLogin = async (envFallback) => {
        const powPayload = await solveLoginPowSilently(envFallback);
        const res = await fetch(AUTH_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'login', email, password, ...powPayload })
        });
        return res.json();
    };
    let data = await postLogin(false);
    if (!data.success && Array.isArray(data.envMissing) && data.envMissing.length) {
        data = await postLogin(true);
    }
    return data;
}

function ensurePowPenaltyBanner(powEl) {
    if (!powEl) return null;
    const existing = powEl.querySelector('.pow-penalty-banner');
    if (existing) return existing;
    const banner = document.createElement('div');
    banner.className = 'pow-penalty-banner';
    banner.innerHTML = '<span class="pow-penalty-tag"><i class="fas fa-triangle-exclamation"></i><span class="pow-penalty-bits"></span></span><span class="pow-penalty-reason"></span>';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    powEl.appendChild(banner);
    return banner;
}

function clearPowPenaltyUI(powEl) {
    if (!powEl) return;
    powEl._powPenalty = null;
    powEl.classList.remove('pow-penalty', 'pow-penalty-severe', 'pow-penalty-max', 'pow-penalty-escalated');
    const banner = powEl.querySelector('.pow-penalty-banner');
    if (banner) banner.remove();
    const iconEl = powEl.querySelector('.pow-icon');
    if (iconEl) {
        iconEl.classList.remove('fa-triangle-exclamation');
        iconEl.classList.add('fa-shield-alt');
    }
}

function renderPowPenalty(powEl, penalty) {
    const banner = ensurePowPenaltyBanner(powEl);
    if (!banner || !penalty) return;
    const tagText = banner.querySelector('.pow-penalty-bits');
    const reasonText = banner.querySelector('.pow-penalty-reason');
    let tag;
    if (penalty.appliedBits > 0) tag = `难度惩罚 +${penalty.appliedBits} bits`;
    else if (penalty.totalBits > 0) tag = penalty.bitsKnown ? `本局难度 ${penalty.totalBits} bits` : `难度 ≥ ${penalty.totalBits} bits`;
    else tag = '难度提升';
    if (tagText) tagText.textContent = tag;
    if (reasonText) {
        const shown = penalty.reasons.slice(0, 2);
        const extra = penalty.reasons.length - shown.length;
        reasonText.textContent = shown.join(' · ') + (extra > 0 ? ` · 等 ${extra + shown.length} 项` : '');
    }
    banner.title = penalty.reasons.join('\n') + (penalty.totalBits > 0 ? `\n${penalty.bitsKnown ? '本局难度' : '最低难度'}：${penalty.totalBits} bits` : '');
    powEl.classList.add('pow-penalty');
    powEl.classList.toggle('pow-penalty-severe', penalty.level === 'severe');
    powEl.classList.toggle('pow-penalty-max', penalty.maxed || penalty.level === 'max');
    powEl.classList.toggle('pow-penalty-escalated', !penalty.appliedBits);
    const iconEl = powEl.querySelector('.pow-icon');
    if (iconEl) {
        iconEl.classList.remove('fa-shield-alt');
        iconEl.classList.add('fa-triangle-exclamation');
    }
    banner.classList.remove('pow-penalty-in');
    void banner.offsetWidth;
    banner.classList.add('pow-penalty-in');
}

function markPowPenaltyKnown(powEl, bits) {
    const penalty = powEl && powEl._powPenalty;
    const total = Number(bits);
    if (!penalty || !Number.isFinite(total) || total <= 0) return;
    if (penalty.bitsKnown && penalty.totalBits === total) return;
    penalty.totalBits = total;
    penalty.bitsKnown = true;
    renderPowPenalty(powEl, penalty);
}

function applyPowPenalty(powEl, penalty) {
    if (!powEl) return;
    if (!penalty) {
        clearPowPenaltyUI(powEl);
        return;
    }
    const prev = powEl._powPenalty;
    const reasons = [];
    const pushReason = (r) => { if (r && !reasons.includes(r)) reasons.push(r); };
    if (prev) prev.reasons.forEach(pushReason);
    penalty.reasons.forEach(pushReason);
    const merged = {
        rawBits: Math.max(prev ? prev.rawBits : 0, penalty.rawBits),
        appliedBits: Math.max(prev ? prev.appliedBits : 0, penalty.appliedBits),
        totalBits: penalty.bitsKnown ? penalty.totalBits : (prev && prev.bitsKnown ? prev.totalBits : (penalty.totalBits || (prev ? prev.totalBits : 0))),
        bitsKnown: !!(penalty.bitsKnown || (prev && prev.bitsKnown)),
        maxed: !!(penalty.maxed || (prev && prev.maxed)),
        level: penalty.level === 'max' || (prev && prev.level === 'max') ? 'max'
            : (penalty.level === 'severe' || (prev && prev.level === 'severe') ? 'severe' : 'mild'),
        reasons
    };
    powEl._powPenalty = merged;
    renderPowPenalty(powEl, merged);
}

const POW_COLLIDER_PAIRS = [
    ['∫', 'dx', 'F(x)'],
    ['∑', '1/n²', 'π²/6'],
    ['eⁱπ', '1', '0'],
    ['lim', '∞', 'e'],
    ['Δy', 'Δx', "f'"],
    ['∂', 'f', '∇f'],
    ['√', '-1', 'i'],
    ['sin²', 'cos²', '1'],
    ['∬', 'dS', '∮'],
    ['λ', 'v', 'Av'],
    ['Γ', 'n', 'n!'],
    ['π', 'r²', 'S']
];

const POW_AMBIENT_SYMBOLS = ['∫', '∑', '∂', '∇', '∞', 'π', 'e', 'Δ', 'λ', 'θ', 'φ', 'ω', '√', '∮', 'σ'];

const POW_MATH_FONT_AMBIENT_SM = 'italic 600 10px "Cambria Math", "STIX Two Math", Georgia, serif';
const POW_MATH_FONT_AMBIENT_MD = 'italic 600 12px "Cambria Math", "STIX Two Math", Georgia, serif';
const POW_MATH_FONT_AMBIENT_LG = 'italic 600 14px "Cambria Math", "STIX Two Math", Georgia, serif';
const POW_MATH_FONT_COLLIDER = 'italic 700 13px "Cambria Math", "STIX Two Math", Georgia, serif';
const POW_MATH_FONT_SPARK = 'italic 600 10px "Cambria Math", "STIX Two Math", Georgia, serif';
const POW_MATH_FONT_POP = 'italic 700 12px "Cambria Math", "STIX Two Math", Georgia, serif';

function detectLowPerfDevice() {
    if (typeof window === 'undefined') return true;
    const nav = navigator || {};
    const cores = Number(nav.hardwareConcurrency) || 0;
    const mem = Number(nav.deviceMemory) || 0;
    const isCoarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(nav.userAgent || '');
    if (mem > 0 && mem <= 4) return true;
    if (cores > 0 && cores <= 4) return true;
    if (isCoarse || isMobileUA) return true;
    return false;
}

function parseRgbString(str, fallback) {
    if (!str || typeof str !== 'string') return fallback;
    const nums = str.match(/\d+/g);
    if (!nums || nums.length < 3) return fallback;
    return [
        Math.min(255, parseInt(nums[0], 10) || 0),
        Math.min(255, parseInt(nums[1], 10) || 0),
        Math.min(255, parseInt(nums[2], 10) || 0)
    ];
}

function rgba(rgb, a) {
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`;
}

function createPowColliderFX(powEl) {
    const noop = { setState() {}, pulse() {}, burstDone() {}, reset() {} };
    if (!powEl || typeof window === 'undefined') return noop;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return noop;
    }
    let canvas = powEl.querySelector('.pow-fx-canvas');
    if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.className = 'pow-fx-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        powEl.insertBefore(canvas, powEl.firstChild);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return noop;

    let lowPerf = detectLowPerfDevice();
    let slowFrames = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let lastTime = 0;
    let lastDrawTime = 0;
    let phase = 'idle';
    let hovered = false;
    let mouseX = 0;
    let mouseY = 0;
    let spawnTimer = 0;
    let lastPulseAt = 0;
    let doneElapsed = 0;
    let pairCursor = 0;
    let visualCenter = { x: 38, y: 36 };

    let accentRgb = [59, 130, 246];
    let secondRgb = [139, 92, 246];
    const successRgb = [39, 174, 96];
    const penaltyRgb = [255, 152, 0];
    const penaltyHotRgb = [255, 102, 51];
    let isDark = false;

    const ambients = [];
    const colliders = [];
    const sparks = [];
    const rings = [];
    const pops = [];

    function refreshPalette() {
        const cs = getComputedStyle(powEl);
        const primary = parseRgbString(cs.getPropertyValue('--pow-accent-rgb'), [46, 139, 87]);
        const themeAttr = document.documentElement.getAttribute('data-theme') || '';
        isDark = themeAttr === 'dark' || themeAttr === 'cyberpunk' || themeAttr === 'terminal' || themeAttr === 'volcano';
        if (powEl.classList.contains('pow-penalty') && phase !== 'done') {
            accentRgb = penaltyRgb;
            secondRgb = penaltyHotRgb;
        } else if (phase === 'done') {
            accentRgb = successRgb;
            secondRgb = [52, 211, 153];
        } else {
            accentRgb = primary;
            secondRgb = [
                Math.min(255, primary[0] + 45),
                Math.min(255, primary[1] + 25),
                Math.min(255, Math.max(80, primary[2] + 65))
            ];
        }
    }

    function updateVisualCenter() {
        const visual = powEl.querySelector('.pow-visual');
        if (visual && width > 0) {
            const pr = powEl.getBoundingClientRect();
            const vr = visual.getBoundingClientRect();
            if (pr.width > 0 && vr.width > 0) {
                visualCenter = {
                    x: vr.left - pr.left + vr.width * 0.5,
                    y: vr.top - pr.top + vr.height * 0.5
                };
                return;
            }
        }
        visualCenter = { x: 38, y: Math.min(height * 0.5, 36) };
    }

    function resize(forceDpr) {
        const rect = powEl.getBoundingClientRect();
        const w = Math.max(1, Math.round(rect.width));
        const h = Math.max(1, Math.round(rect.height));
        const maxDpr = lowPerf ? 1 : 2;
        const nextDpr = Math.min(window.devicePixelRatio || 1, maxDpr);
        if (!forceDpr && w === width && h === height && nextDpr === dpr) {
            updateVisualCenter();
            return;
        }
        width = w;
        height = h;
        dpr = nextDpr;
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        updateVisualCenter();
        if (ambients.length === 0) initAmbients();
    }

    function initAmbients() {
        ambients.length = 0;
        const count = lowPerf ? 6 : (width < 280 ? 7 : 10);
        const fontPool = [POW_MATH_FONT_AMBIENT_SM, POW_MATH_FONT_AMBIENT_MD, POW_MATH_FONT_AMBIENT_LG];
        for (let i = 0; i < count; i++) {
            ambients.push({
                x: Math.random() * width,
                y: Math.random() * height,
                vx: (Math.random() - 0.5) * 18,
                vy: (Math.random() - 0.5) * 12,
                sym: POW_AMBIENT_SYMBOLS[i % POW_AMBIENT_SYMBOLS.length],
                font: fontPool[i % fontPool.length],
                alpha: 0.14 + Math.random() * 0.14,
                phase: Math.random() * Math.PI * 2,
                orbitAngle: (i / count) * Math.PI * 2,
                orbitRadiusX: 34 + (i % 3) * 18,
                orbitRadiusY: 16 + (i % 2) * 10
            });
        }
    }

    function spawnColliderPair(customTarget) {
        if (width < 40 || height < 20) return;
        const pair = POW_COLLIDER_PAIRS[pairCursor % POW_COLLIDER_PAIRS.length];
        pairCursor++;
        const vc = visualCenter;
        const tx = customTarget ? customTarget.x : width * (0.58 + Math.random() * 0.28);
        const topArea = powEl.classList.contains('pow-penalty') ? Math.min(height, 68) : height;
        const ty = customTarget ? customTarget.y : Math.max(18, Math.min(topArea - 16, topArea * (0.3 + Math.random() * 0.42)));
        const arc = (Math.random() > 0.5 ? 1 : -1) * (10 + Math.random() * 14);
        const duration = 0.56 + Math.random() * 0.22;
        const startLeftX = Math.max(-10, vc.x + 12);
        const startRightX = width + 10;
        colliders.push({
            t: 0,
            duration,
            tx,
            ty,
            arc,
            leftSym: pair[0],
            rightSym: pair[1],
            product: pair[2],
            sxL: startLeftX,
            syL: ty + (Math.random() - 0.5) * 20,
            sxR: startRightX,
            syR: ty + (Math.random() - 0.5) * 20,
            trailL: [],
            trailR: [],
            colorL: accentRgb,
            colorR: secondRgb,
            collided: false
        });
    }

    function triggerImpact(x, y, product, intensity = 1) {
        const baseCount = lowPerf ? 5 : (8 + Math.random() * 4);
        const sparkCount = Math.round(baseCount * intensity);
        const mainColor = phase === 'done' ? successRgb : accentRgb;
        const altColor = phase === 'done' ? [110, 231, 183] : secondRgb;
        rings.push({
            x,
            y,
            r: 2,
            maxR: 22 + 16 * intensity,
            life: 0,
            duration: 0.45 + 0.12 * intensity,
            width: 1.8 * intensity,
            color: mainColor
        });
        if (!lowPerf && intensity >= 1.15) {
            rings.push({
                x,
                y,
                r: 0,
                maxR: 34 * intensity,
                life: 0,
                duration: 0.65,
                width: 1.1,
                color: altColor
            });
        }
        for (let i = 0; i < sparkCount; i++) {
            const angle = (Math.PI * 2 * i) / sparkCount + (Math.random() - 0.5) * 0.45;
            const speed = (42 + Math.random() * 68) * intensity;
            const isSym = i % 3 === 0;
            sparks.push({
                x,
                y,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed,
                life: 0,
                duration: 0.36 + Math.random() * 0.32,
                size: isSym ? 9 + Math.random() * 3 : 1.5 + Math.random() * 1.6,
                sym: isSym ? POW_AMBIENT_SYMBOLS[(Math.floor(Math.random() * POW_AMBIENT_SYMBOLS.length))] : '',
                rot: Math.random() * Math.PI * 2,
                vRot: (Math.random() - 0.5) * 6,
                color: i % 2 === 0 ? mainColor : altColor
            });
        }
        if (product) {
            pops.push({
                x,
                y,
                text: product,
                life: 0,
                duration: 0.85,
                color: isDark ? [255, 255, 255] : mainColor
            });
        }
    }

    function triggerDoneBurst() {
        resize();
        refreshPalette();
        const vc = visualCenter;
        rings.push(
            { x: vc.x, y: vc.y, r: 10, maxR: 54, life: 0, duration: 0.68, width: 2.2, color: successRgb },
            { x: vc.x, y: vc.y, r: 6, maxR: 92, life: 0, duration: 0.92, width: 1.3, color: [52, 211, 153] }
        );
        if (!lowPerf) {
            rings.push({ x: vc.x, y: vc.y, r: 4, maxR: 138, life: 0, duration: 1.12, width: 0.9, color: [167, 243, 208] });
        }
        const burstCount = lowPerf ? 12 : 22;
        for (let i = 0; i < burstCount; i++) {
            const angle = (Math.PI * 2 * i) / burstCount + (Math.random() - 0.5) * 0.3;
            const speed = 55 + Math.random() * 115;
            const isSym = i % 2 === 0;
            sparks.push({
                x: vc.x,
                y: vc.y,
                vx: Math.cos(angle) * speed,
                vy: Math.sin(angle) * speed,
                life: 0,
                duration: 0.55 + Math.random() * 0.45,
                size: isSym ? 11 + Math.random() * 4 : 1.8 + Math.random() * 1.8,
                sym: isSym ? POW_AMBIENT_SYMBOLS[i % POW_AMBIENT_SYMBOLS.length] : '',
                rot: (Math.random() - 0.5) * 0.8,
                vRot: (Math.random() - 0.5) * 4.5,
                color: i % 3 === 0 ? [110, 231, 183] : successRgb
            });
        }
        pops.push({
            x: vc.x + 56,
            y: Math.max(20, vc.y - 4),
            text: 'Q.E.D.',
            life: 0,
            duration: 1.15,
            color: isDark ? [127, 216, 162] : [27, 122, 67]
        });
        doneElapsed = 0;
        startLoop();
    }

    function easeInCubic(t) {
        return t * t * t;
    }

    function step(dt) {
        const isWorking = phase === 'working';
        const isVerifying = phase === 'verifying';
        const isCaptcha = phase === 'captcha';
        const isDone = phase === 'done';

        if (isWorking) {
            const penalty = powEl.classList.contains('pow-penalty');
            const interval = lowPerf ? (penalty ? 0.52 : 0.7) : (penalty ? 0.34 : 0.48);
            const maxPairs = lowPerf ? 2 : 4;
            spawnTimer += dt;
            if (spawnTimer >= interval && colliders.length < maxPairs) {
                spawnTimer = 0;
                spawnColliderPair();
            }
        } else if (isDone) {
            doneElapsed += dt;
        }

        const vc = visualCenter;

        // Ambient math particles
        for (let i = 0; i < ambients.length; i++) {
            const p = ambients[i];
            p.phase += dt * (isWorking ? 2.4 : 1.2);
            if (isVerifying) {
                const dx = vc.x - p.x;
                const dy = vc.y - p.y;
                const dist = Math.hypot(dx, dy) || 1;
                // Spiral inward toward shield ring
                p.vx += ((dx / dist) * 260 - (dy / dist) * 140) * dt;
                p.vy += ((dy / dist) * 260 + (dx / dist) * 140) * dt;
                p.vx *= 0.92;
                p.vy *= 0.92;
                p.x += p.vx * dt;
                p.y += p.vy * dt;
                if (dist < 16) {
                    const ang = Math.random() * Math.PI * 2;
                    p.x = vc.x + Math.cos(ang) * (width * 0.65);
                    p.y = vc.y + Math.sin(ang) * Math.min(height * 0.8, 48);
                    p.vx = 0;
                    p.vy = 0;
                    rings.push({ x: vc.x, y: vc.y, r: 16, maxR: 28, life: 0, duration: 0.28, width: 1.2, color: accentRgb });
                }
            } else if (isCaptcha) {
                p.orbitAngle += dt * (0.42 + (i % 3) * 0.1);
                const cx = width * 0.72;
                const cy = height * 0.5;
                const tx = cx + Math.cos(p.orbitAngle) * p.orbitRadiusX;
                const ty = cy + Math.sin(p.orbitAngle) * p.orbitRadiusY;
                p.x += (tx - p.x) * Math.min(1, dt * 4);
                p.y += (ty - p.y) * Math.min(1, dt * 4);
            } else {
                const speedMult = isWorking ? 1.55 : (hovered ? 1.35 : 0.75);
                if (hovered && phase === 'idle') {
                    const dx = mouseX - p.x;
                    const dy = mouseY - p.y;
                    const d = Math.hypot(dx, dy);
                    if (d > 8 && d < 120) {
                        p.vx += (dx / d) * 24 * dt;
                        p.vy += (dy / d) * 24 * dt;
                    }
                }
                p.x += p.vx * dt * speedMult;
                p.y += p.vy * dt * speedMult;
                if (p.x < -16) p.x = width + 14;
                if (p.x > width + 16) p.x = -14;
                if (p.y < -12) p.y = height + 10;
                if (p.y > height + 12) p.y = -10;
                p.vx *= 0.996;
                p.vy *= 0.996;
                if (Math.hypot(p.vx, p.vy) < 8) {
                    p.vx += (Math.random() - 0.5) * 6;
                    p.vy += (Math.random() - 0.5) * 4;
                }
            }
        }

        // Collider pairs
        for (let i = colliders.length - 1; i >= 0; i--) {
            const c = colliders[i];
            c.t += dt / c.duration;
            const p = Math.min(1, c.t);
            const ep = easeInCubic(p * 0.6) + (p * 0.4);
            const eased = Math.min(1, ep * 0.85 + p * 0.15);
            const curve = Math.sin(p * Math.PI) * c.arc;
            const lx = c.sxL + (c.tx - c.sxL) * eased;
            const ly = c.syL + (c.ty - c.syL) * eased + curve;
            const rx = c.sxR + (c.tx - c.sxR) * eased;
            const ry = c.syR + (c.ty - c.syR) * eased - curve;
            c.trailL.push({ x: lx, y: ly });
            c.trailR.push({ x: rx, y: ry });
            const maxTrail = lowPerf ? 5 : 8;
            if (c.trailL.length > maxTrail) c.trailL.shift();
            if (c.trailR.length > maxTrail) c.trailR.shift();
            if (c.t >= 1) {
                if (!c.collided) {
                    c.collided = true;
                    const energy = powEl.classList.contains('pow-penalty') ? 1.25 : 1;
                    triggerImpact(c.tx, c.ty, c.product, energy);
                }
                colliders.splice(i, 1);
            }
        }

        // Rings
        for (let i = rings.length - 1; i >= 0; i--) {
            const r = rings[i];
            r.life += dt;
            const k = Math.min(1, r.life / r.duration);
            r.r = r.maxR * (1 - Math.pow(1 - k, 3));
            if (r.life >= r.duration) rings.splice(i, 1);
        }

        // Sparks
        for (let i = sparks.length - 1; i >= 0; i--) {
            const s = sparks[i];
            s.life += dt;
            s.x += s.vx * dt;
            s.y += s.vy * dt;
            s.vx *= Math.pow(0.2, dt);
            s.vy *= Math.pow(0.2, dt);
            s.rot += s.vRot * dt;
            if (s.life >= s.duration) sparks.splice(i, 1);
        }

        // Formula pops
        for (let i = pops.length - 1; i >= 0; i--) {
            const f = pops[i];
            f.life += dt;
            f.y -= 18 * dt;
            if (f.life >= f.duration) pops.splice(i, 1);
        }
    }

    function draw() {
        ctx.clearRect(0, 0, width, height);
        const alphaBase = isDark ? 1.12 : 0.92;

        // Ambient field lines (skip squared dist > maxDistSq to avoid Math.hypot)
        const maxDist = lowPerf ? 58 : 72;
        const maxDistSq = maxDist * maxDist;
        ctx.lineWidth = 0.7;
        for (let i = 0; i < ambients.length; i++) {
            const a = ambients[i];
            for (let j = i + 1; j < ambients.length; j++) {
                const b = ambients[j];
                const dx = a.x - b.x;
                const dy = a.y - b.y;
                const dSq = dx * dx + dy * dy;
                if (dSq < maxDistSq) {
                    const ratio = 1 - Math.sqrt(dSq) / maxDist;
                    const lineA = ratio * (phase === 'working' ? 0.14 : (hovered ? 0.16 : 0.08)) * alphaBase;
                    ctx.strokeStyle = rgba(accentRgb, Math.min(0.26, lineA));
                    ctx.beginPath();
                    ctx.moveTo(a.x, a.y);
                    ctx.lineTo(b.x, b.y);
                    ctx.stroke();
                }
            }
        }

        // Ambient math symbols
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        let lastFont = '';
        for (let i = 0; i < ambients.length; i++) {
            const p = ambients[i];
            const twinkle = 0.72 + 0.28 * Math.sin(p.phase);
            const boost = phase === 'working' ? 1.25 : (phase === 'verifying' ? 1.55 : (hovered ? 1.35 : 0.9));
            const a = Math.min(0.55, p.alpha * twinkle * boost * alphaBase);
            if (p.font !== lastFont) {
                ctx.font = p.font;
                lastFont = p.font;
            }
            ctx.fillStyle = rgba(i % 3 === 0 ? secondRgb : accentRgb, a);
            ctx.fillText(p.sym, p.x, p.y);
        }

        // Collider trails + symbols
        if (colliders.length > 0) {
            ctx.lineCap = 'round';
            for (let i = 0; i < colliders.length; i++) {
                const c = colliders[i];
                const drawTrail = (trail, col) => {
                    for (let k = 1; k < trail.length; k++) {
                        const ratio = k / trail.length;
                        ctx.strokeStyle = rgba(col, ratio * 0.58 * alphaBase);
                        ctx.lineWidth = ratio * 2.2;
                        ctx.beginPath();
                        ctx.moveTo(trail[k - 1].x, trail[k - 1].y);
                        ctx.lineTo(trail[k].x, trail[k].y);
                        ctx.stroke();
                    }
                };
                drawTrail(c.trailL, c.colorL);
                drawTrail(c.trailR, c.colorR);
                const lPos = c.trailL[c.trailL.length - 1];
                const rPos = c.trailR[c.trailR.length - 1];
                ctx.font = POW_MATH_FONT_COLLIDER;
                if (!lowPerf) {
                    ctx.shadowBlur = 5;
                }
                if (lPos) {
                    if (!lowPerf) ctx.shadowColor = rgba(c.colorL, 0.55);
                    else {
                        ctx.fillStyle = rgba(c.colorL, 0.2);
                        ctx.beginPath();
                        ctx.arc(lPos.x, lPos.y, 9, 0, Math.PI * 2);
                        ctx.fill();
                    }
                    ctx.fillStyle = rgba(c.colorL, Math.min(0.95, 0.85 * alphaBase));
                    ctx.fillText(c.leftSym, lPos.x, lPos.y);
                }
                if (rPos) {
                    if (!lowPerf) ctx.shadowColor = rgba(c.colorR, 0.55);
                    else {
                        ctx.fillStyle = rgba(c.colorR, 0.2);
                        ctx.beginPath();
                        ctx.arc(rPos.x, rPos.y, 9, 0, Math.PI * 2);
                        ctx.fill();
                    }
                    ctx.fillStyle = rgba(c.colorR, Math.min(0.95, 0.85 * alphaBase));
                    ctx.fillText(c.rightSym, rPos.x, rPos.y);
                }
                if (!lowPerf) ctx.shadowBlur = 0;
            }
        }

        // Shockwave rings
        for (let i = 0; i < rings.length; i++) {
            const r = rings[i];
            const k = r.life / r.duration;
            ctx.strokeStyle = rgba(r.color, (1 - k) * 0.65);
            ctx.lineWidth = Math.max(0.5, r.width * (1 - k * 0.6));
            ctx.beginPath();
            ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
            ctx.stroke();
        }

        // Sparks
        if (sparks.length > 0) {
            ctx.font = POW_MATH_FONT_SPARK;
            for (let i = 0; i < sparks.length; i++) {
                const s = sparks[i];
                const k = s.life / s.duration;
                const a = Math.max(0, (1 - k) * (isDark ? 0.92 : 0.78));
                if (s.sym) {
                    if (lowPerf) {
                        ctx.fillStyle = rgba(s.color, a);
                        ctx.fillText(s.sym, s.x, s.y);
                    } else {
                        ctx.save();
                        ctx.translate(s.x, s.y);
                        ctx.rotate(s.rot);
                        ctx.fillStyle = rgba(s.color, a);
                        ctx.fillText(s.sym, 0, 0);
                        ctx.restore();
                    }
                } else {
                    ctx.fillStyle = rgba(s.color, a);
                    ctx.beginPath();
                    ctx.arc(s.x, s.y, s.size * (1 - k * 0.5), 0, Math.PI * 2);
                    ctx.fill();
                }
            }
        }

        // Formula impact pops
        if (pops.length > 0) {
            ctx.font = POW_MATH_FONT_POP;
            if (!lowPerf) ctx.shadowBlur = 6;
            for (let i = 0; i < pops.length; i++) {
                const f = pops[i];
                const k = f.life / f.duration;
                const a = k < 0.2 ? k / 0.2 : Math.max(0, 1 - (k - 0.2) / 0.8);
                const scale = k < 0.2 ? 0.75 + (k / 0.2) * 0.35 : 1.1;
                if (!lowPerf) ctx.shadowColor = rgba(accentRgb, 0.45 * a);
                ctx.save();
                ctx.translate(f.x, f.y);
                ctx.scale(scale, scale);
                ctx.fillStyle = rgba(f.color, a * (isDark ? 0.9 : 0.78));
                ctx.fillText(f.text, 0, 0);
                ctx.restore();
            }
            if (!lowPerf) ctx.shadowBlur = 0;
        }
    }

    function shouldKeepRunning() {
        if (!powEl.isConnected || document.hidden) return false;
        if (phase === 'working' || phase === 'verifying' || phase === 'captcha') return true;
        if (colliders.length || rings.length || sparks.length || pops.length) return true;
        if (phase === 'done') return doneElapsed < 1.35;
        return hovered;
    }

    function loop(ts) {
        rafId = 0;
        if (!powEl.isConnected || document.hidden) return;
        const rawDelta = lastTime ? ts - lastTime : 16;
        if (!lowPerf && lastTime && rawDelta > 42) {
            slowFrames++;
            if (slowFrames >= 6) {
                lowPerf = true;
                resize(true);
            }
        } else if (rawDelta < 28) {
            slowFrames = Math.max(0, slowFrames - 1);
        }
        // Soft ~30fps cap on weak/mobile devices to save CPU & battery
        if (lowPerf && lastDrawTime && ts - lastDrawTime < 30) {
            if (shouldKeepRunning()) {
                rafId = requestAnimationFrame(loop);
            }
            return;
        }
        lastDrawTime = ts;
        const dt = lastTime ? Math.min(0.05, Math.max(0.001, rawDelta / 1000)) : 0.016;
        lastTime = ts;
        step(dt);
        draw();
        if (shouldKeepRunning()) {
            rafId = requestAnimationFrame(loop);
        } else {
            lastTime = 0;
            lastDrawTime = 0;
            if (phase === 'idle') draw();
        }
    }

    function startLoop() {
        if (rafId || !powEl.isConnected || document.hidden) return;
        if (!shouldKeepRunning()) return;
        lastTime = 0;
        rafId = requestAnimationFrame(loop);
    }

    powEl.addEventListener('pointerenter', () => {
        if (phase !== 'idle') return;
        hovered = true;
        resize();
        refreshPalette();
        startLoop();
    });
    powEl.addEventListener('pointermove', (e) => {
        const r = powEl.getBoundingClientRect();
        mouseX = e.clientX - r.left;
        mouseY = e.clientY - r.top;
    });
    powEl.addEventListener('pointerleave', () => {
        hovered = false;
    });

    if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(() => {
            if (!powEl.isConnected) { ro.disconnect(); return; }
            resize();
            draw();
        });
        ro.observe(powEl);
    }

    const onVisibilityChange = () => {
        if (!powEl.isConnected) {
            document.removeEventListener('visibilitychange', onVisibilityChange);
            return;
        }
        if (!document.hidden && shouldKeepRunning()) {
            startLoop();
        }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    resize();
    refreshPalette();
    draw();

    return {
        setState(nextPhase) {
            const mapped = (nextPhase === 'benchmark' || nextPhase === 'benchmark_done' || nextPhase === 'fetching' || nextPhase === 'solving' || nextPhase === 'computing')
                ? 'working'
                : nextPhase;
            const changed = mapped !== phase;
            phase = mapped;
            resize();
            refreshPalette();
            if (changed && phase === 'working') {
                spawnTimer = 0;
                spawnColliderPair();
            }
            if (phase === 'working' || phase === 'verifying' || phase === 'captcha') {
                startLoop();
            } else if (phase === 'done') {
                hovered = false;
            } else if (phase === 'idle') {
                draw();
            }
        },
        pulse() {
            const now = performance.now();
            const minGap = lowPerf ? 260 : 110;
            const maxPairs = lowPerf ? 2 : 5;
            if (phase !== 'working' || now - lastPulseAt < minGap) return;
            lastPulseAt = now;
            if (colliders.length < maxPairs) {
                spawnColliderPair();
            }
            startLoop();
        },
        burstDone() {
            phase = 'done';
            triggerDoneBurst();
        },
        reset() {
            phase = 'idle';
            spawnTimer = 0;
            doneElapsed = 0;
            colliders.length = 0;
            rings.length = 0;
            sparks.length = 0;
            pops.length = 0;
            refreshPalette();
            initAmbients();
            draw();
        }
    };
}

const POW_SIG_SCRAMBLE_CHARS = ['∫', '∑', '∂', 'π', '∞', 'Δ', '∇', 'λ', '0', '1', 'x', 'f', '≠', 'e'];

function createPowSignature(powEl) {
    const noop = { sync() {}, playDone() {}, reset() {} };
    if (!powEl) return noop;
    const reduced = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let sig = powEl.querySelector('.pow-signature');
    if (!sig) {
        sig = document.createElement('div');
        sig.className = 'pow-signature';
        sig.setAttribute('aria-hidden', 'true');
        sig.innerHTML =
            '<div class="pow-sig-prefix">powered by</div>' +
            '<div class="pow-sig-brand"></div>' +
            '<svg class="pow-sig-underline" viewBox="0 0 120 12" preserveAspectRatio="none"><path d="M2 8 Q 36 1, 74 7 T 118 4"/></svg>';
        powEl.appendChild(sig);
    }
    const prefixEl = sig.querySelector('.pow-sig-prefix');
    const brandEl = sig.querySelector('.pow-sig-brand');
    const underlineEl = sig.querySelector('.pow-sig-underline');

    let currentText = '';
    let decodeTimer = 0;
    let lineTimer = 0;

    function stopTimers() {
        if (decodeTimer) {
            clearInterval(decodeTimer);
            decodeTimer = 0;
        }
        if (lineTimer) {
            clearTimeout(lineTimer);
            lineTimer = 0;
        }
    }

    function renderChars(text, lockAll) {
        currentText = text;
        brandEl.innerHTML = '';
        for (let i = 0; i < text.length; i++) {
            const span = document.createElement('span');
            span.className = lockAll ? 'pow-sig-char is-locked' : 'pow-sig-char';
            span.style.setProperty('--i', String(i));
            span.textContent = text[i];
            brandEl.appendChild(span);
        }
    }

    function sync(phase, isPenalty) {
        const showPenalty = !!isPenalty && phase !== 'done';
        const targetPrefix = showPenalty ? 'difficulty penalty' : 'powered by';
        const targetBrand = showPenalty ? 'PENALTY' : 'zygame1314';
        if (prefixEl.textContent !== targetPrefix) {
            prefixEl.textContent = targetPrefix;
        }
        sig.classList.toggle('is-penalty', showPenalty);
        sig.classList.toggle('is-done', phase === 'done');
        sig.classList.toggle('is-working', phase === 'working' || phase === 'verifying');
        if (targetBrand !== currentText) {
            stopTimers();
            underlineEl.classList.remove('is-drawn');
            renderChars(targetBrand, false);
            if (showPenalty && !reduced) {
                sig.classList.remove('is-penalty-pop');
                void sig.offsetWidth;
                sig.classList.add('is-penalty-pop');
            }
        }
        if (!showPenalty) {
            sig.classList.remove('is-penalty-pop');
        }
    }

    function playDone() {
        stopTimers();
        const target = 'zygame1314';
        prefixEl.textContent = 'powered by';
        sig.classList.remove('is-penalty', 'is-penalty-pop', 'is-working', 'is-decoding');
        sig.classList.add('is-done');
        underlineEl.classList.remove('is-drawn');
        renderChars(target, false);
        if (reduced) {
            const chars = brandEl.querySelectorAll('.pow-sig-char');
            chars.forEach(c => c.classList.add('is-locked'));
            underlineEl.classList.add('is-drawn');
            return;
        }
        const chars = Array.from(brandEl.querySelectorAll('.pow-sig-char'));
        sig.classList.add('is-decoding');
        const start = performance.now();
        const stepMs = 58;
        const leadMs = 120;
        const totalMs = leadMs + target.length * stepMs + 80;
        const locked = new Array(target.length).fill(false);

        const tick = () => {
            if (!powEl.isConnected) {
                stopTimers();
                return;
            }
            const elapsed = performance.now() - start;
            let allDone = true;
            for (let i = 0; i < chars.length; i++) {
                if (locked[i]) continue;
                const lockAt = leadMs + i * stepMs;
                if (elapsed >= lockAt) {
                    locked[i] = true;
                    chars[i].textContent = target[i];
                    chars[i].classList.remove('is-scrambling');
                    chars[i].classList.add('is-locked');
                } else {
                    allDone = false;
                    const rnd = POW_SIG_SCRAMBLE_CHARS[Math.floor(Math.random() * POW_SIG_SCRAMBLE_CHARS.length)];
                    chars[i].textContent = rnd;
                    chars[i].classList.add('is-scrambling');
                }
            }
            if (allDone || elapsed >= totalMs) {
                stopTimers();
                sig.classList.remove('is-decoding');
                for (let i = 0; i < chars.length; i++) {
                    chars[i].textContent = target[i];
                    chars[i].classList.remove('is-scrambling');
                    chars[i].classList.add('is-locked');
                }
                lineTimer = setTimeout(() => {
                    if (powEl.isConnected && sig.classList.contains('is-done')) {
                        underlineEl.classList.add('is-drawn');
                    }
                }, 40);
            }
        };

        tick();
        decodeTimer = setInterval(tick, detectLowPerfDevice() ? 70 : 42);
    }

    function reset(isPenalty) {
        stopTimers();
        sig.classList.remove('is-done', 'is-working', 'is-decoding', 'is-penalty-pop');
        underlineEl.classList.remove('is-drawn');
        const showPenalty = !!isPenalty;
        prefixEl.textContent = showPenalty ? 'difficulty penalty' : 'powered by';
        sig.classList.toggle('is-penalty', showPenalty);
        renderChars(showPenalty ? 'PENALTY' : 'zygame1314', false);
    }

    renderChars('zygame1314', false);
    return { sync, playDone, reset };
}

function ensurePowDecorations(powEl) {
    if (!powEl) return;
    if (!powEl._powFX) {
        powEl._powFX = createPowColliderFX(powEl);
    }
    if (!powEl._powSig) {
        powEl._powSig = createPowSignature(powEl);
    }
    if (!powEl.querySelector('.pow-sheen')) {
        const sheen = document.createElement('span');
        sheen.className = 'pow-sheen';
        sheen.setAttribute('aria-hidden', 'true');
        powEl.appendChild(sheen);
    }
    if (!powEl.querySelector('.pow-card-bar')) {
        const bar = document.createElement('span');
        bar.className = 'pow-card-bar';
        bar.setAttribute('aria-hidden', 'true');
        bar.innerHTML = '<i></i>';
        powEl.appendChild(bar);
    }
    const visual = powEl.querySelector('.pow-visual');
    if (visual) {
        if (!visual.querySelector('.pow-orbit')) {
            const orbit = document.createElement('span');
            orbit.className = 'pow-orbit';
            orbit.setAttribute('aria-hidden', 'true');
            visual.insertBefore(orbit, visual.firstChild);
        }
        if (!visual.querySelector('.pow-ripple')) {
            const ripple = document.createElement('span');
            ripple.className = 'pow-ripple';
            ripple.setAttribute('aria-hidden', 'true');
            visual.insertBefore(ripple, visual.firstChild);
        }
    }
}

function updatePowUI(powEl, progress) {
    if (!powEl) return;
    ensurePowDecorations(powEl);
    const ring = powEl.querySelector('.pow-ring-progress');
    const nonceEl = powEl.querySelector('.pow-nonce');
    const hashEl = powEl.querySelector('.pow-hash-value') || powEl.querySelector('.pow-hash');
    const labelEl = powEl.querySelector('.pow-label');
    const iconEl = powEl.querySelector('.pow-icon');
    const checkEl = powEl.querySelector('.pow-check');
    const rankEl = powEl.querySelector('.pow-rank');

    const phase = progress.phase || 'computing';
    const step = progress.step || 0;
    const hash = progress.hash || '';
    const wasDone = powEl.classList.contains('pow-done');

    if (progress.penalty) applyPowPenalty(powEl, progress.penalty);
    if (progress.powBits) markPowPenaltyKnown(powEl, progress.powBits);

    powEl.classList.toggle('pow-idle', phase === 'idle');
    powEl.classList.toggle('pow-done', phase === 'done');
    powEl.classList.toggle('pow-captcha', phase === 'captcha');
    powEl.classList.toggle('pow-verifying', phase === 'verifying');
    powEl.classList.toggle('pow-working', phase === 'benchmark' || phase === 'benchmark_done' || phase === 'fetching' || phase === 'solving' || phase === 'computing');

    if (phase === 'done' && !wasDone) {
        const ripple = powEl.querySelector('.pow-ripple');
        if (ripple) {
            ripple.classList.remove('is-active');
            void ripple.offsetWidth;
            ripple.classList.add('is-active');
        }
        const sheen = powEl.querySelector('.pow-sheen');
        if (sheen) {
            sheen.classList.remove('is-done-sweep');
            void sheen.offsetWidth;
            sheen.classList.add('is-done-sweep');
        }
    } else if (phase === 'idle') {
        const ripple = powEl.querySelector('.pow-ripple');
        if (ripple) ripple.classList.remove('is-active');
        const sheen = powEl.querySelector('.pow-sheen');
        if (sheen) sheen.classList.remove('is-done-sweep');
    }

    if (rankEl && progress.hashRate) {
        const rank = getDeviceRank(progress.hashRate);
        rankEl.innerHTML = `<i class="fas ${rank.icon}"></i> ${rank.name} <span class="pow-rank-hs">${progress.hashRate.toLocaleString()} H/s</span>`;
        rankEl.style.display = '';
    }

    let pct = 0;
    if (phase === 'benchmark' || phase === 'benchmark_done') pct = 6;
    else if (phase === 'fetching') pct = 12;
    else if (phase === 'solving') pct = 25;
    else if (phase === 'computing' && progress.totalSteps) pct = 25 + Math.min(step / progress.totalSteps, 1) * 70;
    else if (phase === 'captcha') pct = 95;
    else if (phase === 'verifying') pct = 96;
    else if (phase === 'done') pct = 100;
    powEl.style.setProperty('--pow-pct', `${pct}%`);

    if (powEl._powFX) {
        powEl._powFX.setState(phase);
        if (phase === 'computing') {
            powEl._powFX.pulse();
        } else if (phase === 'done' && !wasDone) {
            powEl._powFX.burstDone();
        } else if (phase === 'idle') {
            powEl._powFX.reset();
        }
    }
    if (powEl._powSig) {
        const isPenalty = powEl.classList.contains('pow-penalty');
        if (phase === 'done' && !wasDone) {
            powEl._powSig.playDone();
        } else if (phase === 'idle') {
            powEl._powSig.reset(isPenalty);
        } else {
            powEl._powSig.sync(
                (phase === 'benchmark' || phase === 'benchmark_done' || phase === 'fetching' || phase === 'solving' || phase === 'computing')
                    ? 'working'
                    : phase,
                isPenalty
            );
        }
    }

    if (ring) {
        const circumference = 2 * Math.PI * 18;
        if (phase === 'idle') {
            ring.style.transition = 'none';
            ring.style.strokeDasharray = String(circumference);
            ring.style.strokeDashoffset = String(circumference);
            void ring.offsetWidth;
            ring.style.transition = '';
            ring.classList.remove('pow-ring-done');
        } else {
            ring.style.strokeDashoffset = String(circumference * (1 - pct / 100));
            ring.classList.toggle('pow-ring-done', phase === 'done');
        }
    }
    if (nonceEl) nonceEl.textContent = step.toLocaleString();
    if (hashEl) hashEl.textContent = hash || '--------';
    if (labelEl) {
        const labels = { idle: '点击完成人机验证', benchmark: '正在评估设备性能...', benchmark_done: '正在评估设备性能...', fetching: '正在获取挑战...', solving: '正在计算人机验证...', computing: '正在计算...', captcha: '请计算算式结果', verifying: '正在完成校验...', done: '验证完成' };
        let label = labels[phase] || '正在计算...';
        if (phase === 'idle' && powEl.classList.contains('pow-penalty')) label = '难度已提升，点击继续验证';
        labelEl.textContent = label;
    }
    if (iconEl) iconEl.style.display = phase === 'done' ? 'none' : '';
    if (checkEl) checkEl.style.display = phase === 'done' ? '' : 'none';
}

function initPowCard(powEl, onSolved, riskAction, getBindFields) {
    if (!powEl) return;
    let solved = false;
    let solving = false;
    let result = null;
    let escalateBits = 0;
    let envFallback = false;
    let action = riskAction || '';
    ensurePowDecorations(powEl);
    powEl.classList.add('pow-idle');
    powEl.style.cursor = 'pointer';

    const syncEscalatePenalty = () => {
        if (escalateBits > 0) {
            applyPowPenalty(powEl, {
                rawBits: 0,
                appliedBits: 0,
                totalBits: escalateBits,
                bitsKnown: false,
                maxed: false,
                level: 'mild',
                reasons: ['连续失败次数过多']
            });
        } else {
            clearPowPenaltyUI(powEl);
        }
        if (!solving && !solved) updatePowUI(powEl, { phase: 'idle', step: 0, hash: '' });
    };

    const clearInlineCaptcha = () => {
        const old = powEl.parentElement && powEl.parentElement.querySelector('.pow-svg-captcha-box');
        if (old) old.remove();
    };

    const promptInlineCaptcha = (svgHtml) => new Promise((resolve, reject) => {
        clearInlineCaptcha();
        const parent = powEl.parentElement;
        if (!parent) {
            promptGatewayCaptchaModal(svgHtml).then(resolve, reject);
            return;
        }
        const box = document.createElement('div');
        box.className = 'pow-svg-captcha-box';
        box.innerHTML = `
            <div class="pow-svg-captcha-tip">
                <span class="pow-svg-captcha-badge"><i class="fas fa-shield-halved"></i> 二次校验</span>
                <span>请计算下方算式结果以继续</span>
            </div>
            <div class="pow-svg-captcha-row">
                <div class="pow-svg-captcha-img">${svgHtml}</div>
                <input type="text" inputmode="numeric" class="pow-svg-captcha-input" maxlength="6" autocomplete="off" placeholder="结果">
                <button type="button" class="pow-svg-captcha-btn">
                    <span>确认</span>
                    <i class="fas fa-arrow-right"></i>
                </button>
            </div>`;
        powEl.insertAdjacentElement('afterend', box);
        requestAnimationFrame(() => requestAnimationFrame(() => box.classList.add('is-open')));
        const input = box.querySelector('.pow-svg-captcha-input');
        const btn = box.querySelector('.pow-svg-captcha-btn');
        const submit = () => {
            const v = (input.value || '').trim();
            if (!v) { triggerCaptchaInvalid(input); return; }
            box.classList.remove('is-open');
            setTimeout(() => box.remove(), 220);
            resolve(v);
        };
        input.oninput = () => input.classList.remove('is-invalid');
        btn.onclick = (e) => { e.stopPropagation(); submit(); };
        input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit(); } };
        setTimeout(() => input.focus(), 140);
    });

    powEl.onclick = async () => {
        if (solved || solving) return;
        solving = true;
        powEl.style.cursor = 'default';
        clearInlineCaptcha();
        try {
            const bindFields = typeof getBindFields === 'function' ? getBindFields() : [];
            result = await solvePowChallenge(
                (p) => updatePowUI(powEl, p),
                escalateBits,
                action,
                bindFields,
                { envFallback, promptCaptcha: promptInlineCaptcha }
            );
            solved = true;
            if (onSolved) onSolved(result);
        } catch (e) {
            clearInlineCaptcha();
            solving = false;
            powEl.style.cursor = 'pointer';
            powEl.classList.remove('pow-working');
            powEl.classList.add('pow-idle');
            updatePowUI(powEl, { phase: 'idle', step: 0, hash: '' });
            if (typeof showNotification === 'function') {
                showNotification(e && e.message ? e.message : '人机验证失败，请重试', 'error');
            }
            if (onSolved) onSolved(null, e);
        }
    };

    return {
        getResult: () => result,
        isSolved: () => solved,
        isSolving: () => solving,
        setEscalateBits: (b) => { escalateBits = clampPowEscalateBits(b); syncEscalatePenalty(); },
        setMinBits: (b) => { escalateBits = Math.max(escalateBits, clampPowEscalateBits(b)); syncEscalatePenalty(); },
        setEnvFallback: (v) => { envFallback = !!v; },
        reset: () => { clearInlineCaptcha(); solved = false; solving = false; result = null; clearPowPenaltyUI(powEl); powEl.classList.add('pow-idle'); powEl.classList.remove('pow-done', 'pow-working', 'pow-captcha', 'pow-verifying'); powEl.style.cursor = 'pointer'; updatePowUI(powEl, { phase: 'idle', step: 0, hash: '' }); const rankEl = powEl.querySelector('.pow-rank'); if (rankEl) { rankEl.style.display = 'none'; rankEl.innerHTML = ''; } },
        meetsRequired: () => solved && !!result && result.powBits >= escalateBits,
        requiredBits: () => escalateBits,
        el: powEl
    };
}