function preserveRelativePath(source, target) {
    const originalPath = source._webkitRelativePath || source.webkitRelativePath || source.originalRelativePath;
    if (originalPath) {
        target._webkitRelativePath = originalPath;
        target.originalRelativePath = originalPath;
    }
    return target;
}

const TRACE_TEXT_EXTS = new Set(['txt', 'md', 'log', 'csv', 'srt', 'lrc']);
const TRACE_LSB_MAGIC = [0x57, 0x55, 0x54, 0x31]; // "WUT1"
const DOT_MATRIX_MAGIC = [0x57, 0x32]; // "W2"
const DOT_MATRIX_PAYLOAD_LEN = 8;
const DOT_MATRIX_BLOCK_SIZE = 4;
const DOT_MATRIX_DARK = 244;
const DOT_MATRIX_LIGHT = 255;
const DOT_MATRIX_THRESHOLD = 249.5;
const ANTI_RESELL_FOOTER_TEXT = '武理资源共享平台无偿分享 · 付费购买即为被骗';
const WATERMARK_TILE_OPACITY = 0.07;
const WATERMARK_CENTER_OPACITY = 0.18;

function getFileExt(fileName) {
    const dotIdx = (fileName || '').lastIndexOf('.');
    return dotIdx >= 0 ? fileName.slice(dotIdx + 1).toLowerCase() : '';
}

function getTraceMode(file) {
    const ext = getFileExt(file.name);
    if (ext === 'pdf' || file.type === 'application/pdf') return 'pdf';
    if (ext === 'png' || file.type === 'image/png') return 'png-lsb';
    if (ext === 'webp' || file.type === 'image/webp') return 'webp-xmp';
    if (ext === 'jpg' || ext === 'jpeg' || file.type === 'image/jpeg') return 'jpeg-com';
    if (TRACE_TEXT_EXTS.has(ext)) return 'text';
    return null;
}

function buildPdfAntiResellXmp(fileName, traceId) {
    const title = escapeXml((fileName || '').replace(/\.[^/.]+$/, ''));
    const traceAttr = traceId ? ` wut:uploadTrace="${escapeXml(traceId)}"` : '';
    return (
        '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
        '<x:xmpmeta xmlns:x="adobe:ns:meta/">' +
        '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
        '<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
        'xmlns:pdf="http://ns.adobe.com/pdf/1.3/" ' +
        'xmlns:wut="https://resource.haolishare.com/ns/trace/1.0/" ' +
        `dc:creator="WHUT-Resource-Share" dc:title="${title}" ` +
        `dc:description="本资料为武理无偿分享，如果你是花钱购买的，说明你已被骗，请立刻退款并反手举报！" ` +
        `pdf:Keywords="WUT,资源共享,无偿,严禁倒卖,FREE-SHARE" ` +
        `pdf:Producer="wut-share-platform-hidden-trace"${traceAttr}/>` +
        '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>'
    );
}

function applyAntiResellMetadata(pdfDoc, fileName, traceId) {
    try {
        pdfDoc.setTitle((fileName || '').replace(/\.[^/.]+$/, ''));
        pdfDoc.setAuthor('WHUT-Resource-Share');
        pdfDoc.setSubject('本资料为武理无偿分享，如果你是花钱购买的，说明你已被骗，请立刻退款并反手举报！');
        pdfDoc.setKeywords(['WUT', '资源共享', '无偿', '严禁倒卖', 'FREE-SHARE']);
        pdfDoc.setCreator('WUT-Resource-Uploader');
        pdfDoc.setProducer('wut-share-platform-hidden-trace');
    } catch (e) {
        console.warn('写入元数据警告信息异常', e);
    }
    try {
        if (pdfDoc.context && pdfDoc.catalog && typeof PDFLib !== 'undefined' && PDFLib.PDFName) {
            const xmpBytes = new TextEncoder().encode(buildPdfAntiResellXmp(fileName, traceId));
            const xmpStream = pdfDoc.context.stream(xmpBytes, {
                Type: PDFLib.PDFName.of('Metadata'),
                Subtype: PDFLib.PDFName.of('XML')
            });
            const xmpRef = pdfDoc.context.register(xmpStream);
            pdfDoc.catalog.set(PDFLib.PDFName.of('Metadata'), xmpRef);
        }
    } catch (e) {
        console.warn('写入 XMP 元数据流异常', e);
    }
}

function computeUploadFingerprintBytes(fileName, fileSize, timestampMs) {
    const input = `${fileName || ''}|${fileSize || 0}|${Math.floor((timestampMs || Date.now()) / 1000)}`;
    const bytes = new TextEncoder().encode(input);
    // 简单轻量的双 32-bit FNV-1a，输出稳定 8 字节用于边角视觉暗水印
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < bytes.length; i++) {
        h1 ^= bytes[i];
        h1 = Math.imul(h1, 0x01000193) >>> 0;
        h2 ^= bytes[bytes.length - 1 - i];
        h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    const out = new Uint8Array(DOT_MATRIX_PAYLOAD_LEN);
    const view = new DataView(out.buffer);
    view.setUint32(0, h1 >>> 0, false);
    view.setUint32(4, h2 >>> 0, false);
    return out;
}

function encodeVisualDotMatrix(rgba, width, height, payloadBytes) {
    if (!payloadBytes || payloadBytes.byteLength !== DOT_MATRIX_PAYLOAD_LEN) return false;
    const frameLen = DOT_MATRIX_MAGIC.length + DOT_MATRIX_PAYLOAD_LEN;
    const frame = new Uint8Array(frameLen);
    frame.set(DOT_MATRIX_MAGIC, 0);
    frame.set(payloadBytes, DOT_MATRIX_MAGIC.length);
    const totalBits = frameLen * 8;
    const b = DOT_MATRIX_BLOCK_SIZE;
    const stripWidth = totalBits * b;
    const startX = Math.floor((width - stripWidth) / 2);
    const startY = height - b - 2;
    if (startX < 4 || startY < 0 || startX + stripWidth > width) return false;

    for (let dy = -2; dy < b + 2; dy++) {
        const y = startY + dy;
        if (y < 0 || y >= height) continue;
        const rowStart = (y * width + Math.max(0, startX - 2)) * 4;
        const rowEnd = (y * width + Math.min(width, startX + stripWidth + 2)) * 4;
        for (let p = rowStart; p < rowEnd; p += 4) {
            rgba[p] = DOT_MATRIX_LIGHT;
            rgba[p + 1] = DOT_MATRIX_LIGHT;
            rgba[p + 2] = DOT_MATRIX_LIGHT;
        }
    }
    for (let i = 0; i < frameLen; i++) {
        for (let bitPos = 7; bitPos >= 0; bitPos--) {
            const bit = (frame[i] >> bitPos) & 1;
            const val = bit ? DOT_MATRIX_DARK : DOT_MATRIX_LIGHT;
            const bitIdx = i * 8 + (7 - bitPos);
            const bx = startX + bitIdx * b;
            for (let dy = 0; dy < b; dy++) {
                const rowOffset = ((startY + dy) * width + bx) * 4;
                for (let dx = 0; dx < b; dx++) {
                    const p = rowOffset + dx * 4;
                    rgba[p] = val;
                    rgba[p + 1] = val;
                    rgba[p + 2] = val;
                }
            }
        }
    }
    return true;
}

function decodeVisualDotMatrix(rgba, width, height) {
    const frameLen = DOT_MATRIX_MAGIC.length + DOT_MATRIX_PAYLOAD_LEN;
    const totalBits = frameLen * 8;
    const b = DOT_MATRIX_BLOCK_SIZE;
    const stripWidth = totalBits * b;
    const startX = Math.floor((width - stripWidth) / 2);
    const startY = height - b - 2;
    if (startX < 4 || startY < 0 || startX + stripWidth > width) return null;

    const frame = new Uint8Array(frameLen);
    for (let i = 0; i < frameLen; i++) {
        let value = 0;
        for (let bitPos = 0; bitPos < 8; bitPos++) {
            const bitIdx = i * 8 + bitPos;
            const bx = startX + bitIdx * b;
            let sum = 0;
            let count = 0;
            for (let dy = 0; dy < b; dy++) {
                const rowOffset = ((startY + dy) * width + bx) * 4;
                for (let dx = 0; dx < b; dx++) {
                    const p = rowOffset + dx * 4;
                    sum += (rgba[p] + rgba[p + 1] + rgba[p + 2]) / 3;
                    count++;
                }
            }
            const bit = (sum / count) < DOT_MATRIX_THRESHOLD ? 1 : 0;
            value = (value << 1) | bit;
        }
        frame[i] = value;
    }
    for (let i = 0; i < DOT_MATRIX_MAGIC.length; i++) {
        if (frame[i] !== DOT_MATRIX_MAGIC[i]) return null;
    }
    return frame.subarray(DOT_MATRIX_MAGIC.length);
}

function compressImage(file, quality = 0.8) {
    return new Promise((resolve) => {
        if (!['image/jpeg', 'image/png', 'image/gif'].includes(file.type)) {
            resolve(file);
            return;
        }
        const img = new Image();
        img.src = URL.createObjectURL(file);
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            canvas.toBlob((blob) => {
                URL.revokeObjectURL(img.src);
                if (!blob) {
                    console.warn(`图片 ${file.name} 转换为 Blob 失败。`);
                    resolve(file);
                    return;
                }
                const newFileName = file.name.replace(/\.[^/.]+$/, "") + ".webp";
                const compressedFile = new File([blob], newFileName, {
                    type: 'image/webp',
                    lastModified: Date.now(),
                });
                const originalPath = file.webkitRelativePath || file._webkitRelativePath || file.originalRelativePath;
                if (originalPath) {
                    const pathOnly = originalPath.includes('/') ? originalPath.substring(0, originalPath.lastIndexOf('/') + 1) : '';
                    compressedFile._webkitRelativePath = pathOnly + newFileName;
                    compressedFile.originalRelativePath = pathOnly + newFileName;
                }
                resolve(compressedFile);
            }, 'image/webp', quality);
        };
        img.onerror = (err) => {
            URL.revokeObjectURL(img.src);
            console.error(`Error loading image ${file.name}:`, err);
            resolve(file);
        };
    });
}
function validateFile(file) {
    const maxSize = 100 * 1024 * 1024;
    const allowedTypes = [
        'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'text/plain', 'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'video/mp4', 'video/avi',
        'video/quicktime', 'audio/mpeg', 'audio/wav', 'application/zip', 'application/x-rar-compressed'
    ];
    if (file.size > maxSize) {
        return { valid: false, error: `文件大小超过限制（最大 ${formatBytes(maxSize)}）` };
    }
    if (!allowedTypes.includes(file.type) && file.type !== '') {
        console.warn(`文件类型 ${file.type} 可能不被完全支持`);
    }
    return { valid: true };
}
function canvasToPngBytes(canvas, errMsg) {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (!blob) {
                reject(new Error(errMsg));
                return;
            }
            blob.arrayBuffer().then(resolve, reject);
        }, 'image/png');
    });
}

function buildTiledWatermarkCanvas(text, fontStack, scale) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const fontSize = 13 * scale;
    ctx.font = `normal ${fontSize}px ${fontStack}`;
    const textW = Math.ceil(ctx.measureText(text).width);
    const padX = 12 * scale;
    const padY = 8 * scale;
    canvas.width = textW + padX * 2;
    canvas.height = Math.ceil(fontSize * 1.4) + padY * 2;
    ctx.font = `normal ${fontSize}px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#444444';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);
    return canvas;
}

function buildFooterHintCanvas(text, fontStack, scale) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const fontSize = 8 * scale;
    ctx.font = `normal ${fontSize}px ${fontStack}`;
    const textW = Math.ceil(ctx.measureText(text).width);
    const padX = 10 * scale;
    const padY = 4 * scale;
    canvas.width = textW + padX * 2;
    canvas.height = Math.ceil(fontSize * 1.4) + padY * 2;
    ctx.font = `normal ${fontSize}px ${fontStack}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#999999';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);
    return canvas;
}

function drawTiledWatermarkOnPage(page, tileImage, tileW, tileH, pageIndex) {
    const { width, height } = page.getSize();
    const stepX = Math.max(tileW * 1.55, 190);
    const stepY = Math.max(tileH * 4.2, 170);
    const shiftX = ((pageIndex * 37) % 60) - 30;
    const shiftY = ((pageIndex * 29) % 50) - 25;
    const degrees = PDFLib && typeof PDFLib.degrees === 'function' ? PDFLib.degrees : null;
    const rotate = degrees ? degrees(28) : undefined;
    for (let y = -stepY * 0.5 + shiftY; y < height + stepY * 0.5; y += stepY) {
        const rowOffset = Math.floor(y / stepY) % 2 === 0 ? 0 : stepX * 0.5;
        for (let x = -stepX * 0.5 + shiftX + rowOffset; x < width + stepX * 0.5; x += stepX) {
            const opts = {
                x,
                y,
                width: tileW,
                height: tileH,
                opacity: WATERMARK_TILE_OPACITY
            };
            if (rotate) opts.rotate = rotate;
            page.drawImage(tileImage, opts);
        }
    }
}

async function addWatermarkToPDF(file, onProgress) {
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
        return file;
    }
    const notify = (msg) => { if (onProgress) { try { onProgress(msg); } catch (e) { } } };
    notify({ stage: 'watermark', file: file.name, step: 'loading' });
    const match = file.name.match(/【(.+?)】/);
    const bracketText = match ? match[1] : '';
    const subText = bracketText ? (bracketText + "无偿") : "无偿分享";
    const mainText = "武理资源共享平台";
    const uploadTs = Date.now();
    const uploadTraceId = `U-${uploadTs.toString(36)}-${(file.size || 0).toString(36)}`;
    const dotPayload = computeUploadFingerprintBytes(file.name, file.size, uploadTs);
    let logoBitmap = null;
    try {
        await window.LazyLoader.loadPDFLib();
        showNotification(`正在为 "${file.name}" 添加水印...`, 'info');
        const arrayBuffer = await file.arrayBuffer();
        const { PDFDocument } = PDFLib;
        const pdfDoc = await PDFDocument.load(arrayBuffer);
        applyAntiResellMetadata(pdfDoc, file.name, uploadTraceId);
        const pages = pdfDoc.getPages();
        try {
            const logoRes = await fetch('/favicon.webp');
            if (logoRes.ok) {
                const blob = await logoRes.blob();
                logoBitmap = await createImageBitmap(blob);
            }
        } catch (e) {
            console.warn('Logo 加载失败：', e);
        }
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        const scale = 4;
        const fontStack = '"PingFang SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';
        const logoTargetSize = 48 * scale;
        const separatorHeight = 40 * scale;
        const separatorWidth = 2 * scale;
        const gap = 15 * scale;
        const mainFontSize = 18 * scale;
        const subFontSize = 16 * scale;
        let logoW = 0, logoH = 0;
        if (logoBitmap) {
            const ratio = logoBitmap.height / logoBitmap.width;
            logoW = logoTargetSize;
            logoH = logoTargetSize * ratio;
        }
        ctx.font = `bold ${mainFontSize}px ${fontStack}`;
        const mainTextWidth = ctx.measureText(mainText).width;
        ctx.font = `normal ${subFontSize}px ${fontStack}`;
        const subTextWidth = ctx.measureText(subText).width;
        const maxTextWidth = Math.max(mainTextWidth, subTextWidth);
        const totalWidth = (logoBitmap ? (logoW + gap) : 0) + separatorWidth + gap + maxTextWidth;
        const totalHeight = Math.max(logoH, separatorHeight, mainFontSize + (4 * scale) + subFontSize);
        const padding = 20 * scale;
        canvas.width = totalWidth + padding * 2;
        canvas.height = totalHeight + padding * 2;
        const startX = padding;
        const centerY = canvas.height / 2;
        let currentX = startX;
        if (logoBitmap) {
            const logoY = centerY - logoH / 2;
            ctx.drawImage(logoBitmap, currentX, logoY, logoW, logoH);
            currentX += logoW + gap;
        }
        ctx.beginPath();
        const lineX = Math.floor(currentX) + (0.5 * scale);
        ctx.moveTo(lineX, centerY - separatorHeight / 2);
        ctx.lineTo(lineX, centerY + separatorHeight / 2);
        ctx.strokeStyle = '#aaaaaa';
        ctx.lineWidth = separatorWidth;
        ctx.stroke();
        currentX += separatorWidth + gap;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.font = `bold ${mainFontSize}px ${fontStack}`;
        ctx.fillStyle = '#333333';
        ctx.fillText(mainText, currentX, centerY - (2 * scale));
        ctx.textBaseline = 'top';
        ctx.font = `normal ${subFontSize}px ${fontStack}`;
        ctx.fillStyle = '#666666';
        ctx.fillText(subText, currentX, centerY + (2 * scale));

        const imageBytes = await canvasToPngBytes(canvas, '水印图片生成失败');
        const watermarkImage = await pdfDoc.embedPng(imageBytes);
        const watermarkDims = watermarkImage.scale(1 / scale);
        const centerW = watermarkDims.width;
        const centerH = watermarkDims.height;

        const tileCanvas = buildTiledWatermarkCanvas(`${mainText} · ${subText}`, fontStack, 2);
        const tileImage = await pdfDoc.embedPng(await canvasToPngBytes(tileCanvas, '平铺水印生成失败'));
        const tileDims = tileImage.scale(0.5);

        const footerCanvas = buildFooterHintCanvas(ANTI_RESELL_FOOTER_TEXT, fontStack, 2);
        const footerImage = await pdfDoc.embedPng(await canvasToPngBytes(footerCanvas, '页脚水印生成失败'));
        const footerDims = footerImage.scale(0.5);

        pages.forEach((page, pageIndex) => {
            const { width, height } = page.getSize();
            drawTiledWatermarkOnPage(page, tileImage, tileDims.width, tileDims.height, pageIndex);
            page.drawImage(watermarkImage, {
                x: (width - centerW) / 2,
                y: (height - centerH) / 2,
                width: centerW,
                height: centerH,
                opacity: WATERMARK_CENTER_OPACITY,
            });
            const maxFooterW = Math.max(width - 24, 40);
            const footerScale = footerDims.width > maxFooterW ? (maxFooterW / footerDims.width) : 1;
            const fw = footerDims.width * footerScale;
            const fh = footerDims.height * footerScale;
            page.drawImage(footerImage, {
                x: (width - fw) / 2,
                y: 12,
                width: fw,
                height: fh,
                opacity: 0.72,
            });
        });
        let pdfBytes = await pdfDoc.save();
        if (bakeToggle ? bakeToggle.checked : true) {
            try {
                notify({ stage: 'bake', file: file.name, page: 0, totalPages: null });
                const bakedBytes = await bakeWatermarkIntoPages(pdfBytes, (page, totalPages) => {
                    notify({ stage: 'bake', file: file.name, page, totalPages });
                }, file.name, uploadTraceId, dotPayload);
                if (bakedBytes) pdfBytes = bakedBytes;
            } catch (e) {
                console.warn('像素烘焙水印跳过（不影响常规水印）:', e);
            }
        }
        const newFile = new File([pdfBytes], file.name, {
            type: 'application/pdf',
            lastModified: Date.now()
        });
        return preserveRelativePath(file, newFile);
    } catch (error) {
        console.error('添加水印失败:', error);
        showNotification(`添加水印失败: ${error.message}，将上传原文件`, 'error');
        return file;
    } finally {
        if (logoBitmap && typeof logoBitmap.close === 'function') logoBitmap.close();
    }
}
async function bakeWatermarkIntoPages(pdfBytes, onProgress, fileName, traceId, dotPayload) {
    const pdfjsLib = await window.LazyLoader.loadPDFJS();
    if (!pdfjsLib) return null;
    const srcData = new Uint8Array(pdfBytes);
    const loadingTask = pdfjsLib.getDocument({ data: srcData.slice(0) });
    const pdfjsDoc = await loadingTask.promise;
    const { PDFDocument } = PDFLib;
    const outDoc = await PDFDocument.create();
    applyAntiResellMetadata(outDoc, fileName, traceId);
    const toBytes = (canvas, type, q) => new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (!blob) {
                reject(new Error(`页面渲染编码失败 (${type})`));
                return;
            }
            blob.arrayBuffer().then(resolve, reject);
        }, type, q);
    });
    const totalPages = pdfjsDoc.numPages;
    try {
        for (let i = 1; i <= totalPages; i++) {
            if (onProgress) {
                try { onProgress(i, totalPages); } catch (e) { }
            }
            const page = await pdfjsDoc.getPage(i);
            try {
                const baseViewport = page.getViewport({ scale: 1 });
                const longSide = Math.max(baseViewport.width, baseViewport.height);
                let scale;
                if (longSide <= 600) scale = 2;
                else if (longSide <= 900) scale = 1.6;
                else scale = 1.4;
                const viewport = page.getViewport({ scale });
                const canvas = document.createElement('canvas');
                canvas.width = Math.ceil(viewport.width);
                canvas.height = Math.ceil(viewport.height);
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                await page.render({ canvasContext: ctx, viewport }).promise;
                if (dotPayload && typeof ctx.getImageData === 'function' && typeof ctx.putImageData === 'function') {
                    try {
                        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                        if (encodeVisualDotMatrix(imgData.data, canvas.width, canvas.height, dotPayload)) {
                            ctx.putImageData(imgData, 0, 0);
                        }
                    } catch (e) { }
                }
                const candidates = [
                    { type: 'image/png', q: undefined },
                    { type: 'image/jpeg', q: 0.72 },
                    { type: 'image/jpeg', q: 0.6 }
                ];
                let best = null;
                for (const c of candidates) {
                    try {
                        const bytes = await toBytes(canvas, c.type, c.q);
                        if (!best || bytes.byteLength < best.bytes.byteLength) {
                            best = { bytes, type: c.type, q: c.q };
                        }
                    } catch (e) { }
                }
                if (!best) {
                    throw new Error(`第 ${i} 页图像编码失败`);
                }
                let img;
                if (best.type === 'image/png') img = await outDoc.embedPng(best.bytes);
                else img = await outDoc.embedJpg(best.bytes);
                const ptW = viewport.width / scale;
                const ptH = viewport.height / scale;
                const newPage = outDoc.addPage([ptW, ptH]);
                newPage.drawImage(img, { x: 0, y: 0, width: ptW, height: ptH });
            } finally {
                page.cleanup();
            }
        }
    } finally {
        await pdfjsDoc.destroy();
    }
    return outDoc.save();
}
function insertPDFTraceComment(buf, traceTag) {
    let eofPos = -1;
    for (let i = buf.length - 5; i >= 0; i--) {
        if (buf[i] === 0x25 && buf[i + 1] === 0x25 && buf[i + 2] === 0x45 && buf[i + 3] === 0x4F && buf[i + 4] === 0x46) {
            eofPos = i;
            break;
        }
    }
    if (eofPos < 0) eofPos = buf.length;
    const prevByte = eofPos > 0 ? buf[eofPos - 1] : 0x0A;
    const prefix = (prevByte === 0x0A || prevByte === 0x0D) ? '' : '\n';
    const commentBytes = new TextEncoder().encode(`${prefix}%WUT-FREE-SHARE-TRACE:${traceTag}\n`);
    const merged = new Uint8Array(buf.byteLength + commentBytes.byteLength);
    merged.set(buf.subarray(0, eofPos), 0);
    merged.set(commentBytes, eofPos);
    merged.set(buf.subarray(eofPos), eofPos + commentBytes.byteLength);
    return merged;
}

function escapeXml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function buildXmpPayload(traceTag) {
    const escaped = escapeXml(traceTag);
    const xml = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" dc:description="${escaped}"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
    return new TextEncoder().encode(xml);
}

function readFourCC(bytes, offset) {
    return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
}

function writeUint24LE(view, offset, value) {
    view[offset] = value & 0xFF;
    view[offset + 1] = (value >> 8) & 0xFF;
    view[offset + 2] = (value >> 16) & 0xFF;
}

function embedWebPTraceChunk(buf, traceTag) {
    if (buf.byteLength < 20) return null;
    if (readFourCC(buf, 0) !== 'RIFF' || readFourCC(buf, 8) !== 'WEBP') return null;

    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    let offset = 12;
    let vp8xFlagOffset = -1;
    let firstFrame = null;
    let hasXmp = false;
    let hasAlph = false;

    while (offset + 8 <= buf.byteLength) {
        const fourCC = readFourCC(buf, offset);
        const chunkSize = view.getUint32(offset + 4, true);
        const payloadStart = offset + 8;
        const payloadEnd = payloadStart + chunkSize;
        if (payloadEnd > buf.byteLength) return null;

        if (fourCC === 'VP8X' && chunkSize >= 10) {
            vp8xFlagOffset = payloadStart;
        } else if (fourCC === 'XMP ') {
            hasXmp = true;
        } else if (fourCC === 'ALPH') {
            hasAlph = true;
        } else if (!firstFrame && (fourCC === 'VP8 ' || fourCC === 'VP8L')) {
            firstFrame = { fourCC, payloadStart, chunkSize };
        }
        offset = payloadEnd + (chunkSize & 1);
    }
    if (hasXmp) return null;
    if (vp8xFlagOffset < 0 && hasAlph) return null;

    let vp8xChunk = null;
    if (vp8xFlagOffset < 0) {
        if (!firstFrame) return null;
        let width = 0;
        let height = 0;
        let hasAlpha = false;
        if (firstFrame.fourCC === 'VP8 ' && firstFrame.chunkSize >= 10) {
            const p = firstFrame.payloadStart;
            if (buf[p + 3] !== 0x9D || buf[p + 4] !== 0x01 || buf[p + 5] !== 0x2A) return null;
            width = view.getUint16(p + 6, true) & 0x3FFF;
            height = view.getUint16(p + 8, true) & 0x3FFF;
        } else if (firstFrame.fourCC === 'VP8L' && firstFrame.chunkSize >= 5) {
            const p = firstFrame.payloadStart;
            if (buf[p] !== 0x2F) return null;
            const bits = view.getUint32(p + 1, true);
            width = (bits & 0x3FFF) + 1;
            height = ((bits >> 14) & 0x3FFF) + 1;
            hasAlpha = ((bits >> 28) & 1) === 1;
        } else {
            return null;
        }
        if (width <= 0 || height <= 0 || width > 16777216 || height > 16777216) return null;

        vp8xChunk = new Uint8Array(18);
        vp8xChunk.set([0x56, 0x50, 0x38, 0x58], 0); // "VP8X"
        new DataView(vp8xChunk.buffer).setUint32(4, 10, true);
        vp8xChunk[8] = 0x04 | (hasAlpha ? 0x10 : 0x00); // XMP (+ alpha if VP8L has alpha)
        writeUint24LE(vp8xChunk, 12, width - 1);
        writeUint24LE(vp8xChunk, 15, height - 1);
    }

    const xmpData = buildXmpPayload(traceTag);
    const pad = xmpData.byteLength & 1;
    const xmpChunk = new Uint8Array(8 + xmpData.byteLength + pad);
    xmpChunk.set([0x58, 0x4D, 0x50, 0x20], 0); // "XMP "
    new DataView(xmpChunk.buffer).setUint32(4, xmpData.byteLength, true);
    xmpChunk.set(xmpData, 8);

    const baseLen = buf.byteLength;
    const bodyStart = vp8xChunk ? 12 : 0;
    const out = new Uint8Array(
        (vp8xChunk ? 12 + vp8xChunk.byteLength + (baseLen - bodyStart) : baseLen) + xmpChunk.byteLength
    );
    let cursor = 0;
    if (vp8xChunk) {
        out.set(buf.subarray(0, 12), 0);
        cursor = 12;
        out.set(vp8xChunk, cursor);
        cursor += vp8xChunk.byteLength;
        out.set(buf.subarray(12), cursor);
        cursor += baseLen - 12;
    } else {
        out.set(buf, 0);
        out[vp8xFlagOffset] |= 0x04;
        cursor = baseLen;
    }
    out.set(xmpChunk, cursor);
    new DataView(out.buffer).setUint32(4, out.byteLength - 8, true);
    return out;
}

function embedJpegComment(buf, traceTag) {
    if (buf.byteLength < 2 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
    const commentBytes = new TextEncoder().encode(`WUT-FREE-SHARE-TRACE:${traceTag}`);
    const segLen = commentBytes.byteLength + 2;
    if (segLen > 0xFFFF) return null;
    const seg = new Uint8Array(2 + segLen);
    seg[0] = 0xFF;
    seg[1] = 0xFE;
    seg[2] = (segLen >> 8) & 0xFF;
    seg[3] = segLen & 0xFF;
    seg.set(commentBytes, 4);
    const out = new Uint8Array(buf.byteLength + seg.byteLength);
    out.set(buf.subarray(0, 2), 0);
    out.set(seg, 2);
    out.set(buf.subarray(2), 2 + seg.byteLength);
    return out;
}

function encodeLSBIntoRGBA(data, tag) {
    const payload = new TextEncoder().encode(tag);
    if (payload.byteLength > 0xFFFF) return false;
    const frame = new Uint8Array(TRACE_LSB_MAGIC.length + 2 + payload.byteLength);
    frame.set(TRACE_LSB_MAGIC, 0);
    frame[4] = (payload.byteLength >> 8) & 0xFF;
    frame[5] = payload.byteLength & 0xFF;
    frame.set(payload, 6);

    const totalBits = frame.byteLength * 8;
    const pixelCount = Math.floor(data.length / 4);
    if (totalBits > pixelCount * 3) return false;

    let bitIdx = 0;
    for (let i = 0; i < frame.byteLength; i++) {
        const byte = frame[i];
        for (let b = 7; b >= 0; b--) {
            const bit = (byte >> b) & 1;
            const pixel = Math.floor(bitIdx / 3);
            const channel = bitIdx % 3; // R/G/B only, skip Alpha to keep transparency intact
            const dataIdx = pixel * 4 + channel;
            data[dataIdx] = (data[dataIdx] & 0xFE) | bit;
            bitIdx++;
        }
    }
    return true;
}

function decodeLSBFromRGBA(data) {
    const pixelCount = Math.floor(data.length / 4);
    const maxBits = pixelCount * 3;
    const readByte = (byteOffset) => {
        const startBit = byteOffset * 8;
        if (startBit + 8 > maxBits) return null;
        let value = 0;
        for (let b = 0; b < 8; b++) {
            const bitIdx = startBit + b;
            const pixel = Math.floor(bitIdx / 3);
            const channel = bitIdx % 3;
            value = (value << 1) | (data[pixel * 4 + channel] & 1);
        }
        return value;
    };
    const headerLen = TRACE_LSB_MAGIC.length + 2;
    if (headerLen * 8 > maxBits) return null;
    for (let i = 0; i < TRACE_LSB_MAGIC.length; i++) {
        if (readByte(i) !== TRACE_LSB_MAGIC[i]) return null;
    }
    const lenHi = readByte(4);
    const lenLo = readByte(5);
    const len = (lenHi << 8) | lenLo;
    if ((headerLen + len) * 8 > maxBits) return null;
    const payload = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        payload[i] = readByte(headerLen + i);
    }
    return new TextDecoder().decode(payload);
}

async function injectTraceCode(file) {
    const mode = getTraceMode(file);
    if (!mode) return file;
    const traceTag = `WUT-FREE|${Date.now().toString(36)}|${(file.size).toString(36)}`;
    if (mode === 'pdf') {
        try {
            const buf = new Uint8Array(await file.arrayBuffer());
            const merged = insertPDFTraceComment(buf, traceTag);
            const newFile = new File([merged], file.name, { type: file.type || 'application/pdf', lastModified: file.lastModified });
            return preserveRelativePath(file, newFile);
        } catch (e) {
            console.warn('PDF 追踪标记失败', e);
            return file;
        }
    }
    if (mode === 'png-lsb') {
        try {
            const stegoFile = await embedImageLSB(file, traceTag);
            return preserveRelativePath(file, stegoFile);
        } catch (e) {
            console.warn('PNG 隐写失败', e);
            return file;
        }
    }
    if (mode === 'webp-xmp') {
        try {
            const buf = new Uint8Array(await file.arrayBuffer());
            const updated = embedWebPTraceChunk(buf, traceTag);
            if (!updated) return file;
            const newFile = new File([updated], file.name, { type: file.type || 'image/webp', lastModified: file.lastModified });
            return preserveRelativePath(file, newFile);
        } catch (e) {
            console.warn('WebP 追踪元数据写入失败', e);
            return file;
        }
    }
    if (mode === 'jpeg-com') {
        try {
            const buf = new Uint8Array(await file.arrayBuffer());
            const updated = embedJpegComment(buf, traceTag);
            if (!updated) return file;
            const newFile = new File([updated], file.name, { type: file.type || 'image/jpeg', lastModified: file.lastModified });
            return preserveRelativePath(file, newFile);
        } catch (e) {
            console.warn('JPEG 追踪注释写入失败', e);
            return file;
        }
    }
    try {
        const traceBuffer = new TextEncoder().encode(`\n[WARNING: WUT-FREE-SHARE DO NOT SELL | trace:${traceTag}]\n`);
        const injectedBlob = new Blob([file, traceBuffer], { type: file.type });
        const newFile = new File([injectedBlob], file.name, {
            type: file.type,
            lastModified: file.lastModified
        });
        return preserveRelativePath(file, newFile);
    } catch (e) {
        console.warn('注入追踪码失败', e);
        return file;
    }
}
async function embedImageLSB(file, tag) {
    const img = await createImageBitmap(file);
    try {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        if (!encodeLSBIntoRGBA(imgData.data, tag)) {
            return file;
        }
        ctx.putImageData(imgData, 0, 0);
        const blob = await new Promise((resolve, reject) => {
            canvas.toBlob((b) => {
                if (!b) reject(new Error('PNG 隐写编码失败'));
                else resolve(b);
            }, 'image/png');
        });
        return new File([blob], file.name, { type: 'image/png', lastModified: file.lastModified });
    } finally {
        if (typeof img.close === 'function') img.close();
    }
}
async function handleFileSelect(files, append) {
    showNotification('正在处理文件，图片将被压缩...', 'info');
    const originalFiles = Array.from(files);
    try {
        const processedFiles = await Promise.all(
            originalFiles.map(file => compressImage(file))
        );
        const validFiles = [];
        const ignoredFiles = [];
        for (const file of processedFiles) {
            const validation = validateFile(file);
            if (validation.valid) {
                validFiles.push(file);
            } else {
                ignoredFiles.push({ name: file.name, error: validation.error });
            }
        }
        if (validFiles.length === 0) {
            if (ignoredFiles.length > 0) {
                showNotification(`所有文件均无效: ${ignoredFiles[0].error}`, 'error');
            }
            if (!append) clearSelectedFile();
            return;
        }
        if (ignoredFiles.length > 0) {
            console.warn('部分文件被忽略:', ignoredFiles);
            showNotification(`${ignoredFiles.length} 个文件被忽略 (如: ${ignoredFiles[0].name} ${ignoredFiles[0].error})`, 'warning', 5000);
        }
        showSelectedFile(validFiles, append);
        if (validFiles.length > 0) {
            const actionText = append ? '追加' : '选择';
            showNotification(`${validFiles.length} 个文件${actionText}成功` + (ignoredFiles.length > 0 ? ` (忽略 ${ignoredFiles.length} 个无效文件)` : ''), 'success');
        }
    } catch (error) {
        console.error('文件处理失败:', error);
        showNotification('处理文件时发生错误', 'error');
        if (!append) clearSelectedFile();
    }
}
let pendingRetryFiles = new Map();
function showUploadResultsPanel(successFiles, failedFiles) {
    const panel = document.getElementById('upload-results-panel');
    const successList = document.getElementById('success-list');
    const failedList = document.getElementById('failed-list');
    const successCount = document.getElementById('success-count');
    const failedCount = document.getElementById('failed-count');
    const summaryText = document.getElementById('results-summary-text');
    const closeBtn = document.getElementById('close-results-btn');
    if (!panel) return;
    pendingRetryFiles.clear();
    failedFiles.forEach((f, idx) => {
        if (f.file) pendingRetryFiles.set(`retry-${idx}`, f.file);
    });
    successCount.textContent = successFiles.length;
    failedCount.textContent = failedFiles.length;
    summaryText.textContent = `共处理 ${successFiles.length + failedFiles.length} 个文件`;
    if (successFiles.length > 0) {
        successList.innerHTML = successFiles.map(f => `
            <li>
                <i class="fas fa-check"></i>
                <span>${f.name}</span>
            </li>
        `).join('');
    } else {
        successList.innerHTML = '<div class="empty-list"><i class="fas fa-inbox"></i><span>暂无成功文件</span></div>';
    }
    if (failedFiles.length > 0) {
        failedList.innerHTML = failedFiles.map((f, idx) => `
            <li data-retry-id="retry-${idx}">
                <i class="fas fa-times"></i>
                <div class="failed-file-info">
                    <span>${f.name}</span>
                    <span class="file-error">${f.error || '未知错误'}</span>
                </div>
                ${f.file ? `<button type="button" class="retry-btn" data-retry-id="retry-${idx}" title="重试上传">
                    <i class="fas fa-redo"></i>
                </button>` : ''}
            </li>
        `).join('');
        failedList.querySelectorAll('.retry-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                const retryId = btn.dataset.retryId;
                const file = pendingRetryFiles.get(retryId);
                if (!file) return;
                btn.disabled = true;
                btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                try {
                    await retrySingleFileUpload(file);
                    const li = btn.closest('li');
                    if (li) {
                        li.classList.add('retry-success');
                        li.innerHTML = `
                            <i class="fas fa-check"></i>
                            <span>${file.name}</span>
                            <span class="retry-success-label">重试成功</span>
                        `;
                    }
                    pendingRetryFiles.delete(retryId);
                    showNotification(`文件 "${file.name}" 重试上传成功！`, 'success');
                } catch (err) {
                    btn.disabled = false;
                    btn.innerHTML = '<i class="fas fa-redo"></i>';
                    showNotification(`重试失败: ${err.message}`, 'error');
                }
            });
        });
    } else {
        failedList.innerHTML = '<div class="empty-list"><i class="fas fa-check-circle"></i><span>全部上传成功</span></div>';
    }
    animateShow(panel, 'block');
    if (closeBtn) {
        closeBtn.onclick = () => {
            animateHide(panel);
        };
    }
}
async function retrySingleFileUpload(file) {
    const formData = new FormData();
    const targetPath = currentUploadPath || '';
    const relativeName = file._webkitRelativePath || file.webkitRelativePath || file.originalRelativePath || file.name;
    let fullPath = relativeName;
    if (targetPath) {
        const prefix = targetPath.endsWith('/') ? targetPath : targetPath + '/';
        if (!relativeName.startsWith(prefix)) {
            fullPath = prefix + relativeName;
        }
    }
    const enableWatermark = watermarkToggle ? watermarkToggle.checked : true;
    let processedFile = enableWatermark ? await addWatermarkToPDF(file) : file;
    if (traceToggle ? traceToggle.checked : true) {
        processedFile = await injectTraceCode(processedFile);
    }
    formData.append('file', processedFile, fullPath);
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.addEventListener('load', () => {
            try {
                const result = JSON.parse(xhr.responseText);
                if (xhr.status === 200 && result.success) {
                    resolve(result);
                } else {
                    const errMsg = result.results?.[0]?.error || result.error || `HTTP ${xhr.status}`;
                    reject(new Error(errMsg));
                }
            } catch (error) {
                reject(error);
            }
        });
        xhr.addEventListener('error', () => reject(new Error('网络错误')));
        xhr.open('POST', API_ENDPOINTS.upload);
        xhr.setRequestHeader('Authorization', 'Bearer ' + localStorage.getItem('authToken'));
        xhr.send(formData);
    });
}
let activeUploadSession = null;

function cancelActiveUpload() {
    const session = activeUploadSession;
    if (!session || session.cancelled) return false;
    session.cancelled = true;
    session.xhrs.forEach((xhr) => {
        try { xhr.abort(); } catch (e) { }
    });
    session.xhrs.clear();
    return true;
}

async function handleUpload(event) {
    event.preventDefault();
    const isAdmin = window.currentUser && (window.currentUser.role === 'admin' || window.currentUser.role === 'super_admin');
    if (!isAdmin) {
        showNotification('抱歉，只有管理员才能上传文件', 'error');
        return;
    }
    if (typeof currentUploadType !== 'undefined' && currentUploadType === 'link') {
        if (typeof uploadLink === 'function') {
            await uploadLink();
        } else {
            showNotification('链接上传模块未加载', 'error');
        }
        return;
    }
    if (selectedFiles.length === 0) {
        showNotification('请选择要上传的文件或文件夹', 'error');
        return;
    }
    if (activeUploadSession && !activeUploadSession.cancelled) {
        showNotification('已有上传任务正在进行', 'warning');
        return;
    }
    const uploadSession = { cancelled: false, xhrs: new Set() };
    activeUploadSession = uploadSession;
    const filesSnapshot = [...selectedFiles];
    const SERVER_MAX_FILES = 20;
    const SINGLE_UPLOAD_THRESHOLD = 8 * 1024 * 1024;
    const MAX_BATCH_BYTES = 40 * 1024 * 1024;
    const MAX_ACTIVE_BYTES = 48 * 1024 * 1024;
    const MAX_CONCURRENCY = 6;
    const MAX_PROCESSING_CONCURRENCY = 15;
    if (uploadSubmitBtn) {
        uploadSubmitBtn.disabled = true;
        uploadSubmitBtn.innerHTML = `
            <div class="spinner-sm"></div>
            <span>上传中...</span>
        `;
    }
    let filesUploaded = 0;
    const totalFiles = filesSnapshot.length;
    const totalSize = filesSnapshot.reduce((sum, file) => sum + file.size, 0);
    const fileProgress = new Map();
    const allUploadResults = { success: [], failed: [] };
    let currentStage = 'upload';
    let processingDetail = '';
    let processingCount = 0;
    let lastShownPercentage = 0;
    let uploadStartTs = 0;
    let lastSpeedSample = { ts: 0, loaded: 0 };
    let lastShownSpeed = 0;
    const updateTotalProgress = () => {
        let totalUploadedSize = 0;
        for (const file of filesSnapshot) {
            totalUploadedSize += (fileProgress.get(file) || 0) * file.size;
        }
        const uploadedRatio = totalSize > 0 ? totalUploadedSize / totalSize : 0;
        let overallPercentage;
        let status;
        if (currentStage === 'upload' || currentStage === 'done') {
            overallPercentage = uploadedRatio * 100;
            if (filesUploaded === totalFiles) {
                status = '所有文件上传完成！';
            } else {
                status = `${formatBytes(totalUploadedSize)} / ${formatBytes(totalSize)}`;
            }
        } else {
            const processingRatio = Math.min(0.99, uploadedRatio + 0.02 + Math.min(0.08, processingCount * 0.01));
            overallPercentage = processingRatio * 100;
            status = processingDetail || '正在处理文件...';
        }
        if (overallPercentage < lastShownPercentage) overallPercentage = lastShownPercentage;
        lastShownPercentage = overallPercentage;
        updateProgress(overallPercentage, status);
    };
    const updateUploadSpeed = (totalLoaded) => {
        const now = performance.now();
        if (lastSpeedSample.ts && now - lastSpeedSample.ts > 400) {
            const dLoaded = totalLoaded - lastSpeedSample.loaded;
            const dTs = (now - lastSpeedSample.ts) / 1000;
            if (dTs > 0 && dLoaded >= 0) {
                lastShownSpeed = dLoaded / dTs;
                const remaining = Math.max(0, totalSize - totalLoaded);
                let etaText = '';
                if (lastShownSpeed > 0 && remaining > 0) {
                    const etaSec = Math.round(remaining / lastShownSpeed);
                    etaText = etaSec >= 60 ? `${Math.floor(etaSec / 60)}分${etaSec % 60}秒` : `${etaSec}秒`;
                }
                setProgressUploadSpeed(lastShownSpeed, etaText);
            }
            lastSpeedSample = { ts: now, loaded: totalLoaded };
        }
    };
    const setUploadStage = (stage) => {
        const changed = currentStage !== stage;
        currentStage = stage;
        setProgressStage(stage);
        if (changed && stage !== 'bake' && stage !== 'watermark' && stage !== 'trace' && stage !== 'compress') setProgressDetail('');
        if (stage !== 'upload') setProgressUploadSpeed(0);
        updateTotalProgress();
    };
    const setProcessingDetail = (detail, stage) => {
        processingDetail = detail;
        if (stage) currentStage = stage;
        setProgressStage(currentStage, detail);
        updateTotalProgress();
    };
    const isProcessing = () => processingCount > 0;
    const uploadBatch = (files, originals) => {
        const formData = new FormData();
        const targetPath = currentUploadPath || '';
        files.forEach(file => {
            const relativeName = file._webkitRelativePath || file.webkitRelativePath || file.originalRelativePath || file.name;
            let fullPath = relativeName;
            if (targetPath) {
                const prefix = targetPath.endsWith('/') ? targetPath : targetPath + '/';
                if (!relativeName.startsWith(prefix)) {
                    fullPath = prefix + relativeName;
                }
            }
            formData.append('file', file, fullPath);
        });
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            uploadSession.xhrs.add(xhr);
            xhr.upload.addEventListener('progress', (e) => {
                if (e.lengthComputable) {
                    const percent = e.loaded / e.total;
                    files.forEach((f, idx) => {
                        fileProgress.set((originals && originals[idx]) || f, percent);
                    });
                    if (currentStage !== 'upload' && !isProcessing()) setUploadStage('upload');
                    updateTotalProgress();
                    let totalLoaded = 0;
                    for (const file of filesSnapshot) {
                        totalLoaded += (fileProgress.get(file) || 0) * file.size;
                    }
                    updateUploadSpeed(totalLoaded);
                }
            });
            xhr.addEventListener('load', () => {
                uploadSession.xhrs.delete(xhr);
                try {
                    const result = JSON.parse(xhr.responseText);
                    if (xhr.status === 200) {
                        files.forEach((f, idx) => {
                            fileProgress.set((originals && originals[idx]) || f, 1);
                        });
                        updateTotalProgress();
                        resolve(result);
                    } else {
                        reject(new Error(result.error || `HTTP ${xhr.status}`));
                    }
                } catch (error) {
                    reject(error);
                }
            });
            xhr.addEventListener('error', () => {
                uploadSession.xhrs.delete(xhr);
                reject(new Error('网络错误'));
            });
            xhr.addEventListener('abort', () => {
                uploadSession.xhrs.delete(xhr);
                reject(new Error('上传已取消'));
            });
            xhr.open('POST', API_ENDPOINTS.upload);
            xhr.setRequestHeader('Authorization', 'Bearer ' + localStorage.getItem('authToken'));
            xhr.send(formData);
        });
    };
    let activeBytes = 0;
    let processingActive = 0;
    const processingWaiters = [];
    const acquireProcessingSlot = () => new Promise((resolve) => {
        if (processingActive < MAX_PROCESSING_CONCURRENCY) {
            processingActive++;
            resolve();
        } else {
            processingWaiters.push(resolve);
        }
    });
    const releaseProcessingSlot = () => {
        const next = processingWaiters.shift();
        if (next) next();
        else processingActive = Math.max(0, processingActive - 1);
    };
    const waitForCapacity = async (batchFiles) => {
        const batchBytes = batchFiles.reduce((sum, f) => sum + (f.size || 0), 0);
        while (
            !uploadSession.cancelled &&
            activeBytes > 0 &&
            activeBytes + batchBytes > MAX_ACTIVE_BYTES
        ) {
            await new Promise((resolve) => setTimeout(resolve, 40));
        }
        activeBytes += batchBytes;
    };
    const releaseCapacity = (batchFiles) => {
        const batchBytes = batchFiles.reduce((sum, f) => sum + (f.size || 0), 0);
        activeBytes = Math.max(0, activeBytes - batchBytes);
    };
    const createBatches = (files) => {
        const batches = [];
        let currentBatch = [];
        let currentBatchSize = 0;
        const flush = () => {
            if (currentBatch.length > 0) batches.push(currentBatch);
            currentBatch = [];
            currentBatchSize = 0;
        };
        for (const file of files) {
            if (file.size >= SINGLE_UPLOAD_THRESHOLD) {
                flush();
                batches.push([file]);
                continue;
            }
            if (currentBatch.length >= SERVER_MAX_FILES || (currentBatchSize + file.size > MAX_BATCH_BYTES && currentBatch.length > 0)) {
                flush();
            }
            currentBatch.push(file);
            currentBatchSize += file.size;
        }
        flush();
        return batches;
    };
    const worker = async () => {
        while (queue.length > 0) {
            if (uploadSession.cancelled) return;
            const batchFiles = queue.shift();
            if (!batchFiles || batchFiles.length === 0) continue;
            try {
                const enableWatermark = watermarkToggle ? watermarkToggle.checked : true;
                const enableTrace = traceToggle ? traceToggle.checked : true;
                const processedFiles = await Promise.all(batchFiles.map(async (file) => {
                    let fileDone = false;
                    await acquireProcessingSlot();
                    try {
                        processingCount++;
                        if (enableWatermark && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))) {
                            setProcessingDetail(`正在给 "${file.name}" 加水印...`, 'watermark');
                        }
                        let f = enableWatermark ? await addWatermarkToPDF(file, (info) => {
                            if (fileDone) return;
                            if (info.stage === 'bake') {
                                if (info.totalPages) {
                                    setProcessingDetail(`正在烘焙 "${info.file}" 第 ${info.page}/${info.totalPages} 页...`, 'bake');
                                } else {
                                    setProcessingDetail(`正在准备烘焙 "${info.file}"...`, 'bake');
                                }
                            } else if (info.stage === 'watermark') {
                                setProcessingDetail(`正在给 "${info.file}" 加水印...`, 'watermark');
                            }
                        }) : file;
                        if (enableTrace && getTraceMode(f)) {
                            setProcessingDetail(`正在给 "${f.name}" 注入追踪码...`, 'trace');
                        }
                        f = enableTrace ? await injectTraceCode(f) : f;
                        processingCount = Math.max(0, processingCount - 1);
                        releaseProcessingSlot();
                        fileDone = true;
                        return f;
                    } catch (e) {
                        processingCount = Math.max(0, processingCount - 1);
                        releaseProcessingSlot();
                        fileDone = true;
                        console.error(`预处理失败: ${file.name}`, e);
                        return file;
                    }
                }));
                if (processingCount <= 0 && currentStage !== 'done') setUploadStage('upload');
                if (uploadSession.cancelled) return;
                await waitForCapacity(batchFiles);
                if (uploadSession.cancelled) return;
                const result = await uploadBatch(processedFiles, batchFiles);
                if (uploadSession.cancelled) return;
                if (result.results) {
                    result.results.forEach(res => {
                        if (res.success) {
                            filesUploaded++;
                            allUploadResults.success.push({ name: res.name });
                        } else {
                            const originalFile = batchFiles.find(pf => {
                                const fullPath = pf._webkitRelativePath || pf.webkitRelativePath || pf.originalRelativePath || pf.name;
                                return fullPath === res.name ||
                                    res.name.endsWith('/' + pf.name) ||
                                    res.name === pf.name ||
                                    fullPath.endsWith(res.name);
                            });
                            allUploadResults.failed.push({ name: res.name, error: res.error, file: originalFile || null });
                        }
                    });
                } else if (result.success) {
                    filesUploaded += processedFiles.length;
                    processedFiles.forEach(f => allUploadResults.success.push({ name: f.name }));
                }
                if (processedFiles.length > 0) {
                    const successCountInBatch = result.results ? result.results.filter(r => r.success).length : processedFiles.length;
                    if (successCountInBatch > 0) {
                        const f = processedFiles[0];
                        const displayName = f.webkitRelativePath || f._webkitRelativePath || f.name;
                        if (processedFiles.length > 1) {
                            showNotification(`本批次 ${successCountInBatch} 个文件上传成功`, 'success');
                        } else {
                            showNotification(`文件 "${displayName}" 上传成功！`, 'success');
                        }
                    }
                }
            } catch (error) {
                if (uploadSession.cancelled) return;
                const errorMsg = error.message || '未知错误';
                showNotification(`一批次 (${batchFiles.length}个) 上传失败: ${errorMsg}`, 'error');
            } finally {
                releaseCapacity(batchFiles);
            }
        }
    };
    const concurrency = Math.max(1, Math.min(MAX_CONCURRENCY, filesSnapshot.length));
    const queue = createBatches(filesSnapshot);
    try {
        uploadStartTs = performance.now();
        lastSpeedSample = { ts: performance.now(), loaded: 0 };
        setProgressStage('idle', `共 ${totalFiles} 个文件 · ${formatBytes(totalSize)}`);
        updateProgress(0, `准备上传 ${totalFiles} 个文件...`);
        const workers = [];
        for (let i = 0; i < concurrency; i++) {
            workers.push(worker());
        }
        await Promise.all(workers);
        if (uploadSession.cancelled) {
            showUploadStatus('上传已取消', 'warning');
            resetProgress();
            return;
        }
        currentStage = 'done';
        setProgressStage('done');
        setProgressUploadSpeed(0);
        setProgressDetail('');
        updateProgress(100, '所有文件上传完成！');
        const successRate = totalFiles > 0 ? (filesUploaded / totalFiles) * 100 : 0;
        const statusType = successRate === 100 ? 'success' : (successRate > 0 ? 'warning' : 'error');
        showUploadStatus(`${filesUploaded} / ${totalFiles} 个文件上传成功！`, statusType);
        showUploadResultsPanel(allUploadResults.success, allUploadResults.failed);
        if (filesUploaded > 0) {
            try {
                sessionStorage.removeItem('uploadVirtualDirs');
                window.filesApiCache.invalidate('listAllDirs');
            } catch (e) { }
        }
        setTimeout(() => {
            clearSelectedFile();
            resetProgress();
        }, 3000);
    } catch (error) {
        console.error('上传处理出错:', error);
        setProgressStage('idle');
        setProgressUploadSpeed(0);
        setProgressDetail('');
        if (!uploadSession.cancelled) {
            showUploadStatus(`上传处理出错: ${error.message}`, 'error');
        }
    } finally {
        if (activeUploadSession === uploadSession) activeUploadSession = null;
        if (uploadSubmitBtn) {
            uploadSubmitBtn.disabled = false;
            uploadSubmitBtn.innerHTML = `
                <i class="fas fa-upload"></i>
                <span>开始上传</span>
            `;
        }
    }
}
