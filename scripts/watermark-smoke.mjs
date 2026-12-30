import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
    deriveDownloadTraceCode,
    appendPdfDownloadTrace,
    shouldTracePdfDownload
} from '../functions/pdf-trace.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const handlersPath = path.resolve(__dirname, '../src/js/modules/upload/handlers.js');
const source = fs.readFileSync(handlersPath, 'utf8');

class MockPDFDocument {
    constructor() {
        this.meta = {};
        this.pages = [];
    }
    static async create() { return new MockPDFDocument(); }
    setTitle(v) { this.meta.title = v; }
    setAuthor(v) { this.meta.author = v; }
    setSubject(v) { this.meta.subject = v; }
    setKeywords(v) { this.meta.keywords = v; }
    setCreator(v) { this.meta.creator = v; }
    setProducer(v) { this.meta.producer = v; }
    async embedPng() { return { kind: 'png' }; }
    async embedJpg() { return { kind: 'jpg' }; }
    addPage(size) {
        const page = { size, images: [], drawImage(img, opts) { this.images.push({ img, opts }); } };
        this.pages.push(page);
        return page;
    }
    async save() {
        return new TextEncoder().encode(`%PDF-1.4\n%META:${JSON.stringify(this.meta)}\n%%EOF`);
    }
}

const PDFDocument = MockPDFDocument;

let passed = 0;
const failures = [];

async function test(name, fn) {
    try {
        await fn();
        passed += 1;
    } catch (error) {
        failures.push({ name, message: error.stack || error.message });
    }
}

function loadHandlers(overrides = {}) {
    const context = {
        console,
        TextEncoder,
        TextDecoder,
        Uint8Array,
        DataView,
        ArrayBuffer,
        Blob,
        File,
        Date,
        Math,
        Set,
        Map,
        Promise,
        Error,
        String,
        Array,
        Object,
        Number,
        JSON,
        URL,
        performance,
        setTimeout,
        clearTimeout,
        document: {
            createElement: () => { throw new Error('DOM canvas not mocked'); },
            getElementById: () => null
        },
        window: {
            LazyLoader: {
                loadPDFLib: async () => ({ PDFDocument }),
                loadPDFJS: async () => null
            }
        },
        PDFLib: { PDFDocument },
        watermarkToggle: null,
        bakeToggle: null,
        traceToggle: null,
        showNotification: () => {},
        formatBytes: (n) => `${n}B`,
        ...overrides
    };
    vm.createContext(context);
    vm.runInContext(source, context, { filename: handlersPath });
    return context;
}

function buildMinimalWebP({ mode = 'VP8 ', width = 64, height = 48, alpha = false, existingXmp = false } = {}) {
    const chunks = [];
    if (mode === 'VP8X' || existingXmp) {
        const vp8x = new Uint8Array(18);
        vp8x.set([0x56, 0x50, 0x38, 0x58], 0);
        new DataView(vp8x.buffer).setUint32(4, 10, true);
        vp8x[8] = (alpha ? 0x10 : 0x00) | (existingXmp ? 0x04 : 0x00);
        vp8x[12] = (width - 1) & 0xFF;
        vp8x[13] = ((width - 1) >> 8) & 0xFF;
        vp8x[14] = ((width - 1) >> 16) & 0xFF;
        vp8x[15] = (height - 1) & 0xFF;
        vp8x[16] = ((height - 1) >> 8) & 0xFF;
        vp8x[17] = ((height - 1) >> 16) & 0xFF;
        chunks.push(vp8x);
    }
    if (mode === 'VP8L') {
        const payload = new Uint8Array(6);
        payload[0] = 0x2F;
        const bits = ((width - 1) & 0x3FFF) | (((height - 1) & 0x3FFF) << 14) | ((alpha ? 1 : 0) << 28);
        new DataView(payload.buffer).setUint32(1, bits >>> 0, true);
        const chunk = new Uint8Array(8 + payload.byteLength);
        chunk.set([0x56, 0x50, 0x38, 0x4C], 0);
        new DataView(chunk.buffer).setUint32(4, payload.byteLength, true);
        chunk.set(payload, 8);
        chunks.push(chunk);
    } else {
        const payload = new Uint8Array(10);
        payload[3] = 0x9D;
        payload[4] = 0x01;
        payload[5] = 0x2A;
        new DataView(payload.buffer).setUint16(6, width & 0x3FFF, true);
        new DataView(payload.buffer).setUint16(8, height & 0x3FFF, true);
        const chunk = new Uint8Array(8 + payload.byteLength);
        chunk.set([0x56, 0x50, 0x38, 0x20], 0);
        new DataView(chunk.buffer).setUint32(4, payload.byteLength, true);
        chunk.set(payload, 8);
        chunks.push(chunk);
    }
    if (existingXmp) {
        const xmp = new TextEncoder().encode('<x:xmpmeta/>');
        const chunk = new Uint8Array(8 + xmp.byteLength);
        chunk.set([0x58, 0x4D, 0x50, 0x20], 0);
        new DataView(chunk.buffer).setUint32(4, xmp.byteLength, true);
        chunk.set(xmp, 8);
        chunks.push(chunk);
    }
    const bodyLen = chunks.reduce((s, c) => s + c.byteLength, 0);
    const out = new Uint8Array(12 + bodyLen);
    out.set([0x52, 0x49, 0x46, 0x46], 0);
    new DataView(out.buffer).setUint32(4, out.byteLength - 8, true);
    out.set([0x57, 0x45, 0x42, 0x50], 8);
    let offset = 12;
    for (const c of chunks) {
        out.set(c, offset);
        offset += c.byteLength;
    }
    return out;
}

function parseRiffChunks(buf) {
    assert.equal(String.fromCharCode(...buf.subarray(0, 4)), 'RIFF');
    assert.equal(String.fromCharCode(...buf.subarray(8, 12)), 'WEBP');
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    assert.equal(view.getUint32(4, true), buf.byteLength - 8);
    const list = [];
    let offset = 12;
    while (offset + 8 <= buf.byteLength) {
        const fourCC = String.fromCharCode(...buf.subarray(offset, offset + 4));
        const size = view.getUint32(offset + 4, true);
        const payload = buf.subarray(offset + 8, offset + 8 + size);
        list.push({ fourCC, size, payload });
        offset = offset + 8 + size + (size & 1);
    }
    assert.equal(offset, buf.byteLength);
    return list;
}

await test('getTraceMode 正确分流，二进制/结构化非图片格式不走尾巴追加', () => {
    const ctx = loadHandlers();
    assert.equal(ctx.getTraceMode({ name: 'test.pdf', type: 'application/pdf' }), 'pdf');
    assert.equal(ctx.getTraceMode({ name: 'a.PNG', type: '' }), 'png-lsb');
    assert.equal(ctx.getTraceMode({ name: 'a.webp', type: 'image/webp' }), 'webp-xmp');
    assert.equal(ctx.getTraceMode({ name: 'a.JPG', type: 'image/jpeg' }), 'jpeg-com');
    assert.equal(ctx.getTraceMode({ name: 'note.txt', type: 'text/plain' }), 'text');
    assert.equal(ctx.getTraceMode({ name: 'README.md', type: '' }), 'text');
    for (const f of ['v.mp4', 'a.mp3', 'x.wav', 'd.docx', 'z.zip', 'g.gif', 'c.json', 'i.svg', 'b.exe', 'noext']) {
        assert.equal(ctx.getTraceMode({ name: f, type: '' }), null, `应跳过 ${f}`);
    }
});

await test('preserveRelativePath 保留相对路径属性', () => {
    const ctx = loadHandlers();
    const src = { _webkitRelativePath: 'dir/sub/a.pdf' };
    const dst = {};
    ctx.preserveRelativePath(src, dst);
    assert.equal(dst._webkitRelativePath, 'dir/sub/a.pdf');
    assert.equal(dst.originalRelativePath, 'dir/sub/a.pdf');
});

await test('LSB 编解码完整 8-bit 往返且不破坏 Alpha 通道', () => {
    const ctx = loadHandlers();
    const data = new Uint8Array(400 * 4);
    for (let i = 0; i < 400; i++) {
        data[i * 4] = 120;
        data[i * 4 + 1] = 130;
        data[i * 4 + 2] = 140;
        data[i * 4 + 3] = 200;
    }
    const tag = 'WUT-FREE|m1abc|1z2x|测试中文';
    assert.equal(ctx.encodeLSBIntoRGBA(data, tag), true);
    for (let i = 0; i < 400; i++) {
        assert.equal(data[i * 4 + 3], 200, 'Alpha 通道不应被修改');
    }
    assert.equal(ctx.decodeLSBFromRGBA(data), tag);

    // 容量不足返回 false
    assert.equal(ctx.encodeLSBIntoRGBA(new Uint8Array(10 * 4), tag), false);
    // 无 magic 返回 null
    assert.equal(ctx.decodeLSBFromRGBA(new Uint8Array(100 * 4)), null);
});

await test('WebP VP8 / VP8L(透明) / VP8X / 已有XMP 均合规写入且保留标记', () => {
    const ctx = loadHandlers();
    const tag = 'WUT-FREE|abc123|def456';

    // VP8 有损
    const vp8Out = ctx.embedWebPTraceChunk(buildMinimalWebP({ mode: 'VP8 ', width: 800, height: 600 }), tag);
    const vp8Chunks = parseRiffChunks(vp8Out);
    assert.equal(vp8Chunks[0].fourCC, 'VP8X');
    assert.equal(vp8Chunks[0].payload[0] & 0x04, 0x04);
    const vp8Xmp = new TextDecoder().decode(vp8Chunks.find(c => c.fourCC === 'XMP ').payload);
    assert.ok(vp8Xmp.includes(tag));

    // VP8L 无损带透明 -> VP8X 同时置位 XMP(0x04) 和 Alpha(0x10)
    const vp8lOut = ctx.embedWebPTraceChunk(buildMinimalWebP({ mode: 'VP8L', width: 320, height: 240, alpha: true }), tag);
    const vp8lChunks = parseRiffChunks(vp8lOut);
    assert.equal(vp8lChunks[0].fourCC, 'VP8X');
    assert.equal(vp8lChunks[0].payload[0] & 0x14, 0x14);
    assert.ok(new TextDecoder().decode(vp8lChunks.find(c => c.fourCC === 'XMP ').payload).includes(tag));

    // 已有 VP8X（无 XMP）-> 原地置位 0x04 并追加 XMP
    const vp8xOut = ctx.embedWebPTraceChunk(buildMinimalWebP({ mode: 'VP8X', width: 500, height: 400, alpha: true }), tag);
    const vp8xChunks = parseRiffChunks(vp8xOut);
    assert.equal(vp8xChunks[0].payload[0] & 0x14, 0x14);
    assert.equal(vp8xChunks.filter(c => c.fourCC === 'XMP ').length, 1);

    // 已有 XMP -> 返回 null 不重复注入
    assert.equal(ctx.embedWebPTraceChunk(buildMinimalWebP({ existingXmp: true }), tag), null);
    // 非 WebP -> 返回 null
    assert.equal(ctx.embedWebPTraceChunk(new Uint8Array(32), tag), null);
});

await test('JPEG COM marker 合法插入 SOI 之后且包含追踪码', () => {
    const ctx = loadHandlers();
    const fakeJpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x02, 0xFF, 0xD9]);
    const out = ctx.embedJpegComment(fakeJpeg, 'WUT-FREE|t1|s1');
    assert.equal(out[0], 0xFF);
    assert.equal(out[1], 0xD8);
    assert.equal(out[2], 0xFF);
    assert.equal(out[3], 0xFE);
    const segLen = (out[4] << 8) | out[5];
    const comment = new TextDecoder().decode(out.subarray(6, 4 + segLen));
    assert.equal(comment, 'WUT-FREE-SHARE-TRACE:WUT-FREE|t1|s1');
    assert.equal(out[4 + segLen], 0xFF);
    assert.equal(out[5 + segLen], 0xE0);
});

await test('PDF 元数据与注释插入（含无前导换行 EOF）均合法可重读', async () => {
    const ctx = loadHandlers();
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);
    ctx.applyAntiResellMetadata(doc, '【高数】复习资料.pdf');
    const saved = await doc.save();

    const withTrace = ctx.insertPDFTraceComment(saved, 'WUT-FREE|test|123');
    const text = new TextDecoder().decode(withTrace);
    assert.ok(text.includes('%WUT-FREE-SHARE-TRACE:WUT-FREE|test|123\n%%EOF'));

    // 验证去掉 %%EOF 前换行也能自动补换行
    const compact = new TextEncoder().encode('%PDF-1.4\n1 0 obj<<>>endobj%%EOF');
    const compactOut = new TextDecoder().decode(ctx.insertPDFTraceComment(compact, 'WUT-FREE|c|1'));
    assert.ok(compactOut.includes('endobj\n%WUT-FREE-SHARE-TRACE:WUT-FREE|c|1\n%%EOF'));

    assert.equal(doc.meta.title, '【高数】复习资料');
    assert.equal(doc.meta.author, 'WHUT-Resource-Share');
    assert.equal(doc.meta.creator, 'WUT-Resource-Uploader');
    assert.equal(doc.meta.producer, 'wut-share-platform-hidden-trace');
    assert.ok(doc.meta.subject.includes('花钱购买'));
});

await test('bakeWatermarkIntoPages 保留元数据且 toBlob 失败时干净抛错', async () => {
    const srcDoc = await PDFDocument.create();
    srcDoc.addPage([300, 200]);
    const srcBytes = await srcDoc.save();

    const onePxPng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64'
    );
    let cleaned = 0;
    let destroyed = 0;
    const mockPdfjs = {
        getDocument: () => ({
            promise: Promise.resolve({
                numPages: 1,
                getPage: async () => ({
                    getViewport: ({ scale }) => ({ width: 300 * scale, height: 200 * scale }),
                    render: () => ({ promise: Promise.resolve() }),
                    cleanup: () => { cleaned += 1; }
                }),
                destroy: async () => { destroyed += 1; }
            })
        })
    };
    const makeCtx = (blobFactory) => loadHandlers({
        document: {
            createElement: () => ({
                width: 0,
                height: 0,
                getContext: () => ({ fillStyle: '', fillRect: () => {} }),
                toBlob: (cb, type) => cb(blobFactory(type))
            }),
            getElementById: () => null
        },
        window: {
            LazyLoader: {
                loadPDFLib: async () => ({ PDFDocument }),
                loadPDFJS: async () => mockPdfjs
            }
        }
    });

    const okCtx = makeCtx((type) => (type === 'image/png' ? new Blob([onePxPng], { type: 'image/png' }) : null));
    const baked = await okCtx.bakeWatermarkIntoPages(srcBytes, null, '测试烘焙.pdf');
    const bakedText = new TextDecoder().decode(baked);
    const metaMatch = bakedText.match(/%META:(.+)\n/);
    assert.ok(metaMatch);
    const meta = JSON.parse(metaMatch[1]);
    assert.equal(meta.title, '测试烘焙');
    assert.equal(meta.author, 'WHUT-Resource-Share');
    assert.equal(meta.producer, 'wut-share-platform-hidden-trace');
    assert.equal(cleaned, 1);
    assert.equal(destroyed, 1);

    const failCtx = makeCtx(() => null);
    await assert.rejects(() => failCtx.bakeWatermarkIntoPages(srcBytes, null, '测试失败.pdf'), /图像编码失败/);
    assert.equal(cleaned, 2);
    assert.equal(destroyed, 2);
});

await test('injectTraceCode 端到端跳过 mp4/zip，处理 txt 与 webp', async () => {
    const ctx = loadHandlers();
    const mp4 = new File([new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])], 'video.mp4', { type: 'video/mp4' });
    const mp4Out = await ctx.injectTraceCode(mp4);
    assert.equal(mp4Out, mp4);

    const txt = new File(['hello world'], 'readme.txt', { type: 'text/plain' });
    const txtOut = await ctx.injectTraceCode(txt);
    assert.ok((await txtOut.text()).includes('WUT-FREE-SHARE DO NOT SELL'));

    const webpBytes = buildMinimalWebP({ mode: 'VP8 ', width: 100, height: 100 });
    const webp = new File([webpBytes], 'img.webp', { type: 'image/webp' });
    webp._webkitRelativePath = 'pics/img.webp';
    const webpOut = await ctx.injectTraceCode(webp);
    assert.equal(webpOut._webkitRelativePath, 'pics/img.webp');
    const chunks = parseRiffChunks(new Uint8Array(await webpOut.arrayBuffer()));
    assert.ok(chunks.some(c => c.fourCC === 'XMP '));
});

await test('PDF XMP 元数据构造含 XML 转义与防倒卖字段', () => {
    const ctx = loadHandlers();
    const xmp = ctx.buildPdfAntiResellXmp('A&B<测试>.pdf', 'U-abc-123');
    assert.ok(xmp.includes('dc:title="A&amp;B&lt;测试&gt;"'));
    assert.ok(xmp.includes('wut:uploadTrace="U-abc-123"'));
    assert.ok(xmp.includes('pdf:Producer="wut-share-platform-hidden-trace"'));
});

await test('烘焙边角视觉暗水印在模拟 JPEG 压缩噪声(±4)下仍 100% 精确解码', () => {
    const ctx = loadHandlers();
    const width = 480;
    const height = 120;
    const rgba = new Uint8Array(width * height * 4);
    rgba.fill(255);
    const payload = ctx.computeUploadFingerprintBytes('数分真题.pdf', 123456, 1735555200000);
    assert.equal(ctx.encodeVisualDotMatrix(rgba, width, height, payload), true);

    // 模拟有损压缩/截图扰动：每个 RGB 分量叠加 [-4, +4] 噪声
    for (let i = 0; i < rgba.length; i += 4) {
        const noise = ((i * 7) % 9) - 4;
        for (let c = 0; c < 3; c++) {
            rgba[i + c] = Math.max(0, Math.min(255, rgba[i + c] + noise));
        }
    }
    const decoded = ctx.decodeVisualDotMatrix(rgba, width, height);
    assert.ok(decoded, '应能稳定解码视觉暗水印');
    assert.deepEqual(Array.from(decoded), Array.from(payload));

    // 宽度不足时安全返回 false / null
    assert.equal(ctx.encodeVisualDotMatrix(new Uint8Array(100 * 20 * 4), 100, 20, payload), false);
    assert.equal(ctx.decodeVisualDotMatrix(new Uint8Array(100 * 20 * 4), 100, 20), null);
});

await test('下载端 HMAC 动态短码唯一稳定，且增量更新保留原有 Info 并写入 XMP', async () => {
    const secret = 'test-preview-secret-at-least-16';
    const c1 = await deriveDownloadTraceCode(secret, 1001, 'a/test.pdf');
    const c1Again = await deriveDownloadTraceCode(secret, 1001, 'a/test.pdf');
    const c2 = await deriveDownloadTraceCode(secret, 1002, 'a/test.pdf');
    const c3 = await deriveDownloadTraceCode(secret, 1001, 'b/test.pdf');
    assert.match(c1, /^WUT-[0-9A-F]{12}$/);
    assert.equal(c1, c1Again);
    assert.notEqual(c1, c2);
    assert.notEqual(c1, c3);

    // 构造最小合规传统 xref PDF（含现有 /Info）
    const obj1 = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
    const obj2 = '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
    const obj3 = '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj\n';
    const obj4 = '4 0 obj\n<< /Title (OrigTitle) /Author (WHUT-Resource-Share) /Keywords (FREE-SHARE) >>\nendobj\n';
    const head = '%PDF-1.4\n';
    const off1 = head.length;
    const off2 = off1 + obj1.length;
    const off3 = off2 + obj2.length;
    const off4 = off3 + obj3.length;
    const xrefOff = off4 + obj4.length;
    const pad10 = (n) => String(n).padStart(10, '0');
    const classicPdf = new TextEncoder().encode(
        head + obj1 + obj2 + obj3 + obj4 +
        'xref\n0 5\n0000000000 65535 f \n' +
        `${pad10(off1)} 00000 n \n${pad10(off2)} 00000 n \n${pad10(off3)} 00000 n \n${pad10(off4)} 00000 n \n` +
        `trailer\n<< /Size 5 /Root 1 0 R /Info 4 0 R >>\nstartxref\n${xrefOff}\n%%EOF\n`
    );

    const traced = appendPdfDownloadTrace(classicPdf, c1);
    const outText = new TextDecoder('latin1').decode(traced);
    assert.ok(outText.includes('/Title (OrigTitle)'), '应保留原 Info 字典字段');
    assert.ok(outText.includes(`/Keywords (FREE-SHARE ${c1})`), '应将短码追加进 Keywords');
    assert.ok(outText.includes(`/WUTTrace (${c1})`));
    assert.ok(outText.includes(`wut:trace="${c1}"`));
    assert.ok(outText.includes(`/Prev ${xrefOff}`));
    assert.ok(outText.includes(`%WUT-DL-TRACE:${c1}\n`));

    // 非传统 xref (如 XRef Stream) 安全回退为注释追加
    const fakeStreamPdf = new TextEncoder().encode('%PDF-1.5\n1 0 obj<< /Type /XRef >>endobj\nstartxref\n9\n%%EOF\n');
    const fallbackOut = new TextDecoder('latin1').decode(appendPdfDownloadTrace(fakeStreamPdf, c2));
    assert.ok(fallbackOut.includes(`%WUT-DL-TRACE:${c2}\n%%EOF`));
    assert.ok(!fallbackOut.includes('/Prev '));

    // UTF-16BE 中文 Keywords 也能追加短码
    const utf16Obj4 = '4 0 obj\n<< /Title (T) /Keywords <FEFF005700550054> >>\nendobj\n';
    const utf16XrefOff = head.length + obj1.length + obj2.length + obj3.length + utf16Obj4.length;
    const utf16Pdf = new TextEncoder().encode(
        head + obj1 + obj2 + obj3 + utf16Obj4 +
        'xref\n0 5\n0000000000 65535 f \n' +
        `${pad10(off1)} 00000 n \n${pad10(off2)} 00000 n \n${pad10(off3)} 00000 n \n${pad10(off4)} 00000 n \n` +
        `trailer\n<< /Size 5 /Root 1 0 R /Info 4 0 R >>\nstartxref\n${utf16XrefOff}\n%%EOF\n`
    );
    const utf16Out = new TextDecoder('latin1').decode(appendPdfDownloadTrace(utf16Pdf, c1));
    const expectedCodeHex = Array.from(` ${c1}`, (ch) => ch.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')).join('');
    assert.ok(utf16Out.includes(`<FEFF005700550054${expectedCodeHex}>`));

    // shouldTracePdfDownload 边界控制
    assert.equal(shouldTracePdfDownload({ key: 'x.pdf', isHeadRequest: false, isInline: false, rangeHeader: null, isOfficeSignedPath: false, userId: 1, contentLength: 1024 }), true);
    assert.equal(shouldTracePdfDownload({ key: 'x.pdf', isHeadRequest: false, isInline: true, rangeHeader: null, isOfficeSignedPath: false, userId: 1, contentLength: 1024 }), true);
    assert.equal(shouldTracePdfDownload({ key: 'x.pdf', isHeadRequest: true, isInline: false, rangeHeader: null, isOfficeSignedPath: false, userId: 1, contentLength: 1024 }), false);
    assert.equal(shouldTracePdfDownload({ key: 'x.pdf', isHeadRequest: false, isInline: false, rangeHeader: 'bytes=0-99', isOfficeSignedPath: false, userId: 1, contentLength: 1024 }), false);
    assert.equal(shouldTracePdfDownload({ key: 'x.pdf', isHeadRequest: false, isInline: false, rangeHeader: null, isOfficeSignedPath: true, userId: 1, contentLength: 1024 }), false);
    assert.equal(shouldTracePdfDownload({ key: 'x.pdf', isHeadRequest: false, isInline: false, rangeHeader: null, isOfficeSignedPath: false, userId: 1, contentLength: 20 * 1024 * 1024 }), false);
    assert.equal(shouldTracePdfDownload({ key: 'x.zip', isHeadRequest: false, isInline: false, rangeHeader: null, isOfficeSignedPath: false, userId: 1, contentLength: 1024 }), false);
});

await test('drawTiledWatermarkOnPage 平铺水印覆盖全页且透明度克制', () => {
    const ctx = loadHandlers({
        PDFLib: { PDFDocument, degrees: (d) => ({ type: 'degrees', angle: d }) }
    });
    const drawn = [];
    const mockPage = {
        getSize: () => ({ width: 595, height: 842 }),
        drawImage: (img, opts) => drawn.push({ img, opts })
    };
    ctx.drawTiledWatermarkOnPage(mockPage, { id: 'tile' }, 140, 24, 0);
    assert.ok(drawn.length >= 12, `应铺满多行多列，实际 ${drawn.length}`);
    for (const d of drawn) {
        assert.equal(d.opts.opacity, 0.07);
        assert.deepEqual(d.opts.rotate, { type: 'degrees', angle: 28 });
    }
    const drawnPage2 = [];
    ctx.drawTiledWatermarkOnPage({
        getSize: () => ({ width: 595, height: 842 }),
        drawImage: (img, opts) => drawnPage2.push({ img, opts })
    }, { id: 'tile' }, 140, 24, 1);
    assert.notEqual(drawn[0].opts.x, drawnPage2[0].opts.x, '不同页应有偏移避免位置完全重合');
});

console.log(`watermark-smoke: ${passed} passed, ${failures.length} failed`);
if (failures.length > 0) {
    for (const f of failures) {
        console.error(`\n[FAIL] ${f.name}\n${f.message}`);
    }
    process.exit(1);
}
