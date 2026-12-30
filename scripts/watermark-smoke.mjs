import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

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

console.log(`watermark-smoke: ${passed} passed, ${failures.length} failed`);
if (failures.length > 0) {
    for (const f of failures) {
        console.error(`\n[FAIL] ${f.name}\n${f.message}`);
    }
    process.exit(1);
}
