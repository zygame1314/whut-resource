const MAX_TRACE_PDF_BYTES = 15 * 1024 * 1024;
const PDF_TRACE_DOMAIN = 'wut-dl-trace:v1';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('latin1');

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapePdfLiteralString(str) {
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

function toHexUpper(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export async function deriveDownloadTraceCode(secret, userId, fileKey) {
  if (!secret || userId === undefined || userId === null || userId === '' || !fileKey) {
    return null;
  }
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const msg = `${PDF_TRACE_DOMAIN}:${userId}:${fileKey}`;
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, textEncoder.encode(msg)));
  return `WUT-${toHexUpper(sig.subarray(0, 6))}`;
}

export function buildDownloadTraceXmp(traceCode) {
  const escaped = escapeXml(traceCode);
  return (
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">' +
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:wut="https://resource.haolishare.com/ns/trace/1.0/" ' +
    `dc:rights="FREE-SHARE" wut:trace="${escaped}"/>` +
    '</rdf:RDF></x:xmpmeta><?xpacket end="w"?>'
  );
}

function insertCommentBeforeEof(buf, commentLine) {
  let eofPos = -1;
  for (let i = buf.length - 5; i >= 0; i--) {
    if (
      buf[i] === 0x25 &&
      buf[i + 1] === 0x25 &&
      buf[i + 2] === 0x45 &&
      buf[i + 3] === 0x4F &&
      buf[i + 4] === 0x46
    ) {
      eofPos = i;
      break;
    }
  }
  if (eofPos < 0) eofPos = buf.length;
  const prevByte = eofPos > 0 ? buf[eofPos - 1] : 0x0A;
  const prefix = (prevByte === 0x0A || prevByte === 0x0D) ? '' : '\n';
  const commentBytes = textEncoder.encode(`${prefix}${commentLine}\n`);
  const merged = new Uint8Array(buf.byteLength + commentBytes.byteLength);
  merged.set(buf.subarray(0, eofPos), 0);
  merged.set(commentBytes, eofPos);
  merged.set(buf.subarray(eofPos), eofPos + commentBytes.byteLength);
  return merged;
}

function parseClassicTrailer(buf) {
  const tailStart = Math.max(0, buf.byteLength - 4096);
  const tail = textDecoder.decode(buf.subarray(tailStart));
  const startxrefMatches = [...tail.matchAll(/startxref\s+(\d+)\s+%%EOF/g)];
  if (startxrefMatches.length === 0) return null;
  const lastStartxref = Number(startxrefMatches[startxrefMatches.length - 1][1]);
  if (!Number.isSafeInteger(lastStartxref) || lastStartxref < 0 || lastStartxref >= buf.byteLength) {
    return null;
  }
  // 仅在 startxref 明确指向传统 ASCII xref 表时做增量更新，避免与 XRef Stream 混用破坏 PDF
  const xrefHead = textDecoder.decode(buf.subarray(lastStartxref, Math.min(buf.byteLength, lastStartxref + 8)));
  if (!/^xref(?:\r|\n|\s)/.test(xrefHead)) return null;

  const trailerIdx = tail.lastIndexOf('trailer');
  if (trailerIdx < 0) return null;
  const trailerSlice = tail.slice(trailerIdx);
  const dictMatch = trailerSlice.match(/<<([\s\S]*?)>>/);
  if (!dictMatch) return null;
  const dictBody = dictMatch[1];

  const sizeMatch = dictBody.match(/\/Size\s+(\d+)/);
  const rootMatch = dictBody.match(/\/Root\s+(\d+)\s+(\d+)\s+R/);
  if (!sizeMatch || !rootMatch) return null;

  const size = Number(sizeMatch[1]);
  if (!Number.isSafeInteger(size) || size <= 0) return null;
  const rootRef = `${rootMatch[1]} ${rootMatch[2]} R`;
  const infoMatch = dictBody.match(/\/Info\s+(\d+)\s+(\d+)\s+R/);
  const infoRef = infoMatch ? `${infoMatch[1]} ${infoMatch[2]} R` : null;
  const idMatch = dictBody.match(/\/ID\s*(\[[^\]]*\])/);
  const idArray = idMatch ? idMatch[1] : null;

  return { prevXrefOffset: lastStartxref, size, rootRef, infoRef, idArray };
}

function readExistingInfoDict(buf, infoRef) {
  if (!infoRef) return null;
  const m = infoRef.match(/^(\d+)\s+(\d+)\s+R$/);
  if (!m) return null;
  const objNum = Number(m[1]);
  const genNum = Number(m[2]);
  const needle = `${objNum} ${genNum} obj`;
  // 扫描最后一次出现的对象定义（兼容增量更新后的 PDF）
  const fullLatin1 = textDecoder.decode(buf);
  let searchFrom = fullLatin1.length;
  while (searchFrom > 0) {
    const idx = fullLatin1.lastIndexOf(needle, searchFrom - 1);
    if (idx < 0) return null;
    searchFrom = idx;
    if (idx > 0 && /[\w]/.test(fullLatin1[idx - 1])) continue;
    const afterHeader = idx + needle.length;
    if (!/[\s<]/.test(fullLatin1[afterHeader] || '')) continue;
    const endObjIdx = fullLatin1.indexOf('endobj', afterHeader);
    if (endObjIdx < 0) continue;
    const body = fullLatin1.slice(afterHeader, endObjIdx);
    const dictStart = body.indexOf('<<');
    const dictEnd = body.lastIndexOf('>>');
    if (dictStart < 0 || dictEnd <= dictStart) continue;
    return { objNum, genNum, inner: body.slice(dictStart + 2, dictEnd).trim() };
  }
  return null;
}

function asciiToUtf16BeHex(str) {
  let hex = '';
  for (let i = 0; i < str.length; i++) {
    hex += str.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return hex;
}

function mergeInfoDictInner(existingInner, safeCode) {
  if (!existingInner) {
    return `/Author (WHUT-Resource-Share) /Producer (wut-share-platform-hidden-trace) /Keywords (WUT FREE-SHARE ${safeCode}) /WUTTrace (${safeCode})`;
  }
  let merged = existingInner
    // 移除旧的 WUTTrace 避免重复键
    .replace(/\/WUTTrace\s*\((?:\\.|[^\\)])*\)/g, '')
    .trim();
  if (/\/Keywords\s*\((?:\\.|[^\\)])*\)/.test(merged)) {
    merged = merged.replace(/\/Keywords\s*\(((?:\\.|[^\\)])*)\)/, (_, oldKw) => {
      if (oldKw.includes(safeCode)) return `/Keywords (${oldKw})`;
      return `/Keywords (${oldKw} ${safeCode})`;
    });
  } else if (/\/Keywords\s*<[0-9A-Fa-f\s]*>/.test(merged)) {
    merged = merged.replace(/\/Keywords\s*<([0-9A-Fa-f\s]*)>/, (_, oldHex) => {
      const cleanHex = oldHex.replace(/\s+/g, '');
      const codeHex = asciiToUtf16BeHex(` ${safeCode}`);
      if (cleanHex.toUpperCase().includes(asciiToUtf16BeHex(safeCode))) {
        return `/Keywords <${cleanHex}>`;
      }
      if (cleanHex.toUpperCase().startsWith('FEFF')) {
        return `/Keywords <${cleanHex}${codeHex}>`;
      }
      return `/Keywords <${cleanHex}>`;
    });
  } else {
    merged += ` /Keywords (${safeCode})`;
  }
  return `${merged} /WUTTrace (${safeCode})`.trim();
}

function formatXrefOffset(offset) {
  return String(offset).padStart(10, '0');
}

export function appendPdfDownloadTrace(inputBytes, traceCode) {
  const buf = inputBytes instanceof Uint8Array ? inputBytes : new Uint8Array(inputBytes);
  if (buf.byteLength < 16 || buf.byteLength > MAX_TRACE_PDF_BYTES) return buf;
  if (!traceCode) return buf;
  // 验证 PDF 魔数
  if (buf[0] !== 0x25 || buf[1] !== 0x50 || buf[2] !== 0x44 || buf[3] !== 0x46 || buf[4] !== 0x2D) {
    return buf;
  }

  const classic = parseClassicTrailer(buf);
  if (!classic) {
    return insertCommentBeforeEof(buf, `%WUT-DL-TRACE:${traceCode}`);
  }

  // 若末尾没有换行，先补一个换行保证新对象起始行合法
  const needLeadingNl = buf[buf.byteLength - 1] !== 0x0A && buf[buf.byteLength - 1] !== 0x0D;
  const baseOffset = buf.byteLength + (needLeadingNl ? 1 : 0);

  const safeCode = escapePdfLiteralString(traceCode);
  const existingInfo = readExistingInfoDict(buf, classic.infoRef);
  const reuseInfo = existingInfo && existingInfo.genNum === 0 && existingInfo.objNum < classic.size;
  const infoObjNum = reuseInfo ? existingInfo.objNum : classic.size;
  const xmpObjNum = reuseInfo ? classic.size : classic.size + 1;
  const newSize = reuseInfo ? classic.size + 1 : classic.size + 2;

  const infoInner = mergeInfoDictInner(reuseInfo ? existingInfo.inner : null, safeCode);
  const xmpBytes = textEncoder.encode(buildDownloadTraceXmp(traceCode));

  const parts = [];
  if (needLeadingNl) parts.push(textEncoder.encode('\n'));

  const infoOffset = baseOffset;
  const infoBytes = textEncoder.encode(`${infoObjNum} 0 obj\n<< ${infoInner} >>\nendobj\n`);
  parts.push(infoBytes);

  const xmpOffset = infoOffset + infoBytes.byteLength;
  const xmpHead = textEncoder.encode(
    `${xmpObjNum} 0 obj\n` +
    `<< /Type /Metadata /Subtype /XML /Length ${xmpBytes.byteLength} /WUTTrace (${safeCode}) >>\nstream\n`
  );
  const xmpTail = textEncoder.encode(`\nendstream\nendobj\n`);
  parts.push(xmpHead, xmpBytes, xmpTail);

  const xrefOffset = xmpOffset + xmpHead.byteLength + xmpBytes.byteLength + xmpTail.byteLength;
  const idEntry = classic.idArray ? ` /ID ${classic.idArray}` : '';
  const xrefSection = reuseInfo
    ? `${infoObjNum} 1\n${formatXrefOffset(infoOffset)} 00000 n \n` +
      `${xmpObjNum} 1\n${formatXrefOffset(xmpOffset)} 00000 n \n`
    : `${infoObjNum} 2\n${formatXrefOffset(infoOffset)} 00000 n \n${formatXrefOffset(xmpOffset)} 00000 n \n`;
  const xrefAndTrailer =
    `xref\n` +
    xrefSection +
    `trailer\n` +
    `<< /Size ${newSize} /Root ${classic.rootRef} /Info ${infoObjNum} 0 R /Prev ${classic.prevXrefOffset}${idEntry} >>\n` +
    `%WUT-DL-TRACE:${traceCode}\n` +
    `startxref\n` +
    `${xrefOffset}\n` +
    `%%EOF\n`;
  parts.push(textEncoder.encode(xrefAndTrailer));

  const addedLen = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(buf.byteLength + addedLen);
  out.set(buf, 0);
  let cursor = buf.byteLength;
  for (const p of parts) {
    out.set(p, cursor);
    cursor += p.byteLength;
  }
  return out;
}

export function shouldTracePdfDownload({ key, isHeadRequest, isInline, rangeHeader, isOfficeSignedPath, userId, contentLength }) {
  if (isHeadRequest || rangeHeader || isOfficeSignedPath) return false;
  if (!userId) return false;
  if (!key || !key.toLowerCase().endsWith('.pdf')) return false;
  if (typeof contentLength === 'number' && contentLength > MAX_TRACE_PDF_BYTES) return false;
  // 内联预览同样注入，避免浏览器另存为绕过水印
  return isInline === true || isInline === false;
}

export { MAX_TRACE_PDF_BYTES };
