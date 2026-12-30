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
                if (onProgress) onProgress({ step: e.data.step, hash: e.data.hash, phase: 'done' });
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
        captchaAudioPath: data.captchaAudioPath || '',
        captchaAudioToken: data.captchaAudioToken || '',
        expiresIn: data.expiresIn,
        penalty: normalizePowPenalty(data.penalty)
    };
}

async function fetchGatewayCaptchaAudio(audioPath) {
    if (!audioPath) throw new Error('当前验证暂不支持语音验证码');
    const url = /^https?:\/\//i.test(audioPath) ? audioPath : `${getPowGatewayBase()}${audioPath}`;
    const res = await fetch(url, { method: 'GET', cache: 'no-store' });
    if (!res.ok) {
        let msg = '语音验证码加载失败';
        try {
            const errData = await res.json();
            if (errData && errData.error) msg = errData.error;
        } catch (e) { }
        throw new Error(msg);
    }
    return await res.blob();
}

async function refreshGatewayCaptcha(challenge, token) {
    if (!challenge || !token) throw new Error('当前验证暂不支持刷新');
    const res = await fetch(`${getPowGatewayBase()}/captcha/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challenge, token })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
        throw new Error(data.error || '刷新验证码失败');
    }
    return {
        challenge: data.challenge || challenge,
        captchaSvg: data.captchaSvg || '',
        captchaAudioPath: data.captchaAudioPath || '',
        captchaAudioToken: data.captchaAudioToken || token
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

let _powCaptchaUidSeq = 0;

function normalizeCaptchaInfo(captchaInfo) {
    if (typeof captchaInfo === 'string') {
        return { challenge: '', captchaSvg: captchaInfo, captchaAudioPath: '', captchaAudioToken: '' };
    }
    const info = captchaInfo && typeof captchaInfo === 'object' ? captchaInfo : {};
    return {
        challenge: String(info.challenge || ''),
        captchaSvg: String(info.captchaSvg || ''),
        captchaAudioPath: String(info.captchaAudioPath || ''),
        captchaAudioToken: String(info.captchaAudioToken || '')
    };
}

function createAccessibleCaptchaWidget(captchaInfo, options = {}) {
    const mode = options.mode === 'inline' ? 'inline' : 'modal';
    const uid = ++_powCaptchaUidSeq;
    const inputId = `pow-captcha-input-${uid}`;
    const helpId = `pow-captcha-help-${uid}`;
    const statusId = `pow-captcha-status-${uid}`;

    const state = normalizeCaptchaInfo(captchaInfo);
    let audioBlobUrl = '';
    let loadingAudio = false;
    let refreshing = false;

    const container = document.createElement('div');
    container.className = `pow-captcha-widget pow-captcha-widget--${mode}`;
    container.innerHTML = `
        <p id="${helpId}" class="pow-captcha-help">请输入下方图形算式的计算结果，或点击“播放语音”按钮收听语音验证码。</p>
        <div class="pow-captcha-visual-bar">
            <div class="pow-svg-captcha-img">${state.captchaSvg}</div>
            <div class="pow-captcha-actions">
                <button type="button" class="pow-captcha-action-btn pow-captcha-audio-btn" aria-label="播放语音验证码" title="播放或重播语音验证码">
                    <i class="fas fa-volume-up" aria-hidden="true"></i>
                    <span>播放语音</span>
                </button>
                <button type="button" class="pow-captcha-action-btn pow-captcha-refresh-btn" aria-label="刷新验证码" title="更换新的图形与语音验证码">
                    <i class="fas fa-rotate-right" aria-hidden="true"></i>
                    <span>换一张</span>
                </button>
            </div>
        </div>
        <audio class="pow-captcha-audio-player" controls preload="none" aria-label="语音验证码播放器" hidden></audio>
        <div class="pow-captcha-field">
            <label for="${inputId}" class="pow-captcha-label">验证码计算结果</label>
            <div class="pow-svg-captcha-row">
                <input type="text" id="${inputId}" inputmode="numeric" class="pow-svg-captcha-input" maxlength="6" autocomplete="off" placeholder="请输入数字结果" aria-describedby="${helpId} ${statusId}" aria-required="true">
                ${mode === 'inline' ? '<button type="button" class="pow-svg-captcha-btn">确认</button>' : ''}
            </div>
        </div>
        <div id="${statusId}" class="pow-captcha-status" role="status" aria-live="polite" aria-atomic="true"></div>
        ${mode === 'modal' ? '<button type="button" class="primary-btn full-width pow-svg-captcha-submit">确认继续</button>' : ''}
    `;

    const imgWrap = container.querySelector('.pow-svg-captcha-img');
    const audioBtn = container.querySelector('.pow-captcha-audio-btn');
    const refreshBtn = container.querySelector('.pow-captcha-refresh-btn');
    const audioEl = container.querySelector('.pow-captcha-audio-player');
    const input = container.querySelector(`#${inputId}`);
    const statusEl = container.querySelector(`#${statusId}`);
    const submitBtn = container.querySelector(mode === 'inline' ? '.pow-svg-captcha-btn' : '.pow-svg-captcha-submit');

    const announce = (msg, isError = false) => {
        if (!statusEl) return;
        statusEl.textContent = msg || '';
        statusEl.classList.toggle('is-error', !!isError);
    };

    const revokeAudio = () => {
        if (audioBlobUrl) {
            try { URL.revokeObjectURL(audioBlobUrl); } catch (e) { }
            audioBlobUrl = '';
        }
        if (audioEl) {
            try { audioEl.pause(); } catch (e) { }
            audioEl.removeAttribute('src');
            audioEl.hidden = true;
        }
    };

    const syncControlsAvailability = () => {
        if (audioBtn) {
            const hasAudio = !!state.captchaAudioPath;
            audioBtn.disabled = !hasAudio || loadingAudio || refreshing;
            if (!hasAudio) audioBtn.title = '当前验证未提供语音验证码';
        }
        if (refreshBtn) {
            const canRefresh = !!(state.challenge && state.captchaAudioToken);
            refreshBtn.disabled = !canRefresh || refreshing;
            if (!canRefresh) refreshBtn.title = '当前验证不支持单独刷新';
        }
    };
    syncControlsAvailability();

    if (audioBtn) {
        audioBtn.onclick = async (e) => {
            e.stopPropagation();
            if (loadingAudio || refreshing || !state.captchaAudioPath) return;
            if (audioBlobUrl && audioEl) {
                try {
                    audioEl.hidden = false;
                    audioEl.currentTime = 0;
                    await audioEl.play();
                    announce('正在重播语音验证码');
                } catch (err) {
                    announce('语音验证码已就绪，请使用下方播放器播放', false);
                }
                return;
            }
            loadingAudio = true;
            audioBtn.setAttribute('aria-busy', 'true');
            syncControlsAvailability();
            announce('正在加载语音验证码...');
            try {
                const blob = await fetchGatewayCaptchaAudio(state.captchaAudioPath);
                revokeAudio();
                audioBlobUrl = URL.createObjectURL(blob);
                audioEl.src = audioBlobUrl;
                audioEl.hidden = false;
                try {
                    await audioEl.play();
                    announce('正在播放语音验证码，可再次点击“播放语音”重播');
                } catch (playErr) {
                    announce('语音验证码已加载，请使用下方播放器点击播放');
                }
            } catch (err) {
                announce((err && err.message) ? err.message : '语音验证码加载失败，请重试或刷新验证码', true);
            } finally {
                loadingAudio = false;
                audioBtn.removeAttribute('aria-busy');
                syncControlsAvailability();
            }
        };
    }

    if (refreshBtn) {
        refreshBtn.onclick = async (e) => {
            e.stopPropagation();
            if (refreshing || !state.challenge || !state.captchaAudioToken) return;
            refreshing = true;
            refreshBtn.setAttribute('aria-busy', 'true');
            syncControlsAvailability();
            announce('正在刷新验证码...');
            try {
                const next = await refreshGatewayCaptcha(state.challenge, state.captchaAudioToken);
                state.captchaSvg = next.captchaSvg;
                state.captchaAudioPath = next.captchaAudioPath;
                state.captchaAudioToken = next.captchaAudioToken;
                if (imgWrap) imgWrap.innerHTML = state.captchaSvg;
                revokeAudio();
                if (input) {
                    input.value = '';
                    input.removeAttribute('aria-invalid');
                }
                announce('验证码已刷新，请输入新的计算结果或点击播放语音');
                if (input) input.focus();
            } catch (err) {
                announce((err && err.message) ? err.message : '刷新验证码失败，请重试', true);
            } finally {
                refreshing = false;
                refreshBtn.removeAttribute('aria-busy');
                syncControlsAvailability();
            }
        };
    }

    const submit = () => {
        const v = (input.value || '').trim();
        if (!v) {
            input.setAttribute('aria-invalid', 'true');
            announce('请输入算式计算结果', true);
            input.focus();
            return;
        }
        input.removeAttribute('aria-invalid');
        announce('');
        if (typeof options.onSubmit === 'function') {
            options.onSubmit(v);
        }
    };

    if (submitBtn) {
        submitBtn.onclick = (e) => {
            e.stopPropagation();
            submit();
        };
    }
    if (input) {
        input.oninput = () => {
            input.removeAttribute('aria-invalid');
        };
        input.onkeydown = (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                submit();
            }
        };
    }

    return {
        element: container,
        input,
        submitBtn,
        helpId,
        statusId,
        announce,
        destroy: revokeAudio
    };
}

function getFocusableElements(root) {
    if (!root) return [];
    const selector = [
        'a[href]',
        'button:not([disabled])',
        'input:not([disabled]):not([type="hidden"])',
        'select:not([disabled])',
        'textarea:not([disabled])',
        'audio[controls]:not([hidden])',
        '[tabindex]:not([tabindex="-1"])'
    ].join(', ');
    return Array.from(root.querySelectorAll(selector)).filter((el) => {
        if (el.hidden) return false;
        const style = window.getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden';
    });
}

function promptGatewayCaptchaModal(captchaInfo) {
    return new Promise((resolve, reject) => {
        const previousActive = document.activeElement;
        const titleId = `pow-captcha-modal-title-${++_powCaptchaUidSeq}`;
        const mask = document.createElement('div');
        mask.className = 'auth-modal pow-captcha-modal';
        mask.innerHTML = `
            <div class="auth-box pow-captcha-dialog" role="dialog" aria-modal="true" aria-labelledby="${titleId}" style="max-width:400px;">
                <button class="close-btn" type="button" aria-label="关闭安全验证窗口">&times;</button>
                <h3 id="${titleId}" class="auth-title" style="font-size:1.05rem;margin-bottom:10px;"><i class="fas fa-shield-alt" aria-hidden="true"></i> 安全验证</h3>
                <div class="pow-captcha-modal-body"></div>
            </div>`;
        const dialog = mask.querySelector('.pow-captcha-dialog');
        const bodySlot = mask.querySelector('.pow-captcha-modal-body');
        const closeBtn = mask.querySelector('.close-btn');

        let settled = false;
        const cleanup = () => {
            document.removeEventListener('keydown', onKeyDown, true);
            widget.destroy();
            mask.classList.remove('is-open');
            setTimeout(() => {
                mask.remove();
                if (previousActive && typeof previousActive.focus === 'function' && document.contains(previousActive)) {
                    previousActive.focus();
                }
            }, 220);
        };

        const cancel = () => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new Error('已取消人机验证'));
        };

        const widget = createAccessibleCaptchaWidget(captchaInfo, {
            mode: 'modal',
            onSubmit: (value) => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve(value);
            }
        });
        dialog.setAttribute('aria-describedby', widget.helpId);
        bodySlot.appendChild(widget.element);

        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                cancel();
                return;
            }
            if (e.key === 'Tab') {
                const focusables = getFocusableElements(dialog);
                if (!focusables.length) return;
                const first = focusables[0];
                const last = focusables[focusables.length - 1];
                if (e.shiftKey) {
                    if (document.activeElement === first || !dialog.contains(document.activeElement)) {
                        e.preventDefault();
                        last.focus();
                    }
                } else if (document.activeElement === last || !dialog.contains(document.activeElement)) {
                    e.preventDefault();
                    first.focus();
                }
            }
        };

        document.addEventListener('keydown', onKeyDown, true);
        closeBtn.onclick = cancel;
        document.body.appendChild(mask);
        requestAnimationFrame(() => requestAnimationFrame(() => mask.classList.add('is-open')));
        setTimeout(() => {
            if (!settled && widget.input) widget.input.focus();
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
        const { challenge, bits, steps, interval, envNonce, penalty, envFallback, requiresCaptcha, captchaSvg, captchaAudioPath, captchaAudioToken } =
            await fetchPowChallenge(hashRate, escalateBits, action, bindHash, useFallback);
        if (onProgress) onProgress({ step: 0, hash: '', phase: 'solving', challenge, penalty, powBits: bits });
        const solvePromise = solveChainInWorker(challenge, steps, interval, bindHash, (p) => {
            if (onProgress) onProgress({ step: p.step, hash: p.hash, phase: p.phase || 'computing', totalSteps: steps });
        });
        const envPromise = envNonce ? buildEnvProof(envNonce, hashRate) : Promise.resolve(null);
        const captchaPayload = { challenge, captchaSvg, captchaAudioPath, captchaAudioToken };
        const captchaPromise = (requiresCaptcha && captchaSvg)
            ? (typeof options.promptCaptcha === 'function'
                ? options.promptCaptcha(captchaPayload)
                : promptGatewayCaptchaModal(captchaPayload))
            : Promise.resolve('');
        const [{ checkpoints }, powEnv, captchaCode] = await Promise.all([solvePromise, envPromise, captchaPromise]);

        const verified = await verifyPowAtGateway({
            site: 'whut-resource',
            action: action || 'login',
            challenge,
            checkpoints,
            bind: bindHash,
            envProof: powEnv || undefined,
            captchaCode: captchaCode || undefined
        });
        if (onProgress) onProgress({ step: steps, hash: '', phase: 'done', challenge, totalSteps: steps });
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

function updatePowUI(powEl, progress) {
    if (!powEl) return;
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

    if (progress.penalty) applyPowPenalty(powEl, progress.penalty);
    if (progress.powBits) markPowPenaltyKnown(powEl, progress.powBits);

    powEl.classList.toggle('pow-idle', phase === 'idle');
    powEl.classList.toggle('pow-done', phase === 'done');
    powEl.classList.toggle('pow-working', phase === 'benchmark' || phase === 'benchmark_done' || phase === 'fetching' || phase === 'solving' || phase === 'computing');

    if (rankEl && progress.hashRate) {
        const rank = getDeviceRank(progress.hashRate);
        rankEl.innerHTML = `<i class="fas ${rank.icon}"></i> ${rank.name} <span class="pow-rank-hs">${progress.hashRate.toLocaleString()} H/s</span>`;
        rankEl.style.display = '';
    }

    if (ring) {
        const circumference = 2 * Math.PI * 18;
        let pct = 0;
        if (phase === 'benchmark' || phase === 'benchmark_done') pct = 5;
        else if (phase === 'fetching') pct = 10;
        else if (phase === 'solving') pct = 25;
        else if (phase === 'computing' && progress.totalSteps) pct = 25 + Math.min(step / progress.totalSteps, 1) * 70;
        else if (phase === 'captcha') pct = 95;
        else if (phase === 'done') pct = 100;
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
        const labels = { idle: '点击完成人机验证', benchmark: '正在评估设备性能...', benchmark_done: '正在评估设备性能...', fetching: '正在获取挑战...', solving: '正在计算人机验证...', computing: '正在计算...', captcha: '请计算算式结果', done: '验证完成' };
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

    let activeInlineWidget = null;
    const clearInlineCaptcha = () => {
        if (activeInlineWidget) {
            activeInlineWidget.destroy();
            activeInlineWidget = null;
        }
        const old = powEl.parentElement && powEl.parentElement.querySelector('.pow-svg-captcha-box');
        if (old) old.remove();
    };

    const promptInlineCaptcha = (captchaInfo) => new Promise((resolve, reject) => {
        clearInlineCaptcha();
        const parent = powEl.parentElement;
        if (!parent) {
            promptGatewayCaptchaModal(captchaInfo).then(resolve, reject);
            return;
        }
        const box = document.createElement('div');
        box.className = 'pow-svg-captcha-box';
        box.innerHTML = `<div class="pow-svg-captcha-tip"><i class="fas fa-shield-alt" aria-hidden="true"></i><span>当前环境需二次校验 · 支持图形与语音验证</span></div>`;
        const widget = createAccessibleCaptchaWidget(captchaInfo, {
            mode: 'inline',
            onSubmit: (value) => {
                widget.destroy();
                if (activeInlineWidget === widget) activeInlineWidget = null;
                box.classList.remove('is-open');
                setTimeout(() => box.remove(), 220);
                resolve(value);
            }
        });
        activeInlineWidget = widget;
        box.appendChild(widget.element);
        powEl.insertAdjacentElement('afterend', box);
        requestAnimationFrame(() => requestAnimationFrame(() => box.classList.add('is-open')));
        setTimeout(() => {
            if (widget.input) widget.input.focus();
        }, 140);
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
            setTimeout(() => { if (onSolved) onSolved(result); }, 600);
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
        reset: () => { clearInlineCaptcha(); solved = false; solving = false; result = null; clearPowPenaltyUI(powEl); powEl.classList.add('pow-idle'); powEl.classList.remove('pow-done', 'pow-working'); powEl.style.cursor = 'pointer'; updatePowUI(powEl, { phase: 'idle', step: 0, hash: '' }); const rankEl = powEl.querySelector('.pow-rank'); if (rankEl) { rankEl.style.display = 'none'; rankEl.innerHTML = ''; } },
        meetsRequired: () => solved && !!result && result.powBits >= escalateBits,
        requiredBits: () => escalateBits,
        el: powEl
    };
}