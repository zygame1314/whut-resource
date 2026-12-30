#!/usr/bin/env node
/**
 * 零依赖溯源提取与账号反查工具
 * 用法：
 *   node scripts/trace-tool.mjs <file.pdf>
 *   node scripts/trace-tool.mjs <file.pdf> --secret <PREVIEW_SECRET> --key <file_key> --users 101,102,103
 */
import fs from 'node:fs';
import { deriveDownloadTraceCode } from '../functions/pdf-trace.js';

function parseArgs(argv) {
  const args = { file: null, secret: null, key: null, users: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--secret') args.secret = argv[++i];
    else if (a === '--key') args.key = argv[++i];
    else if (a === '--users') args.users = (argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (!args.file) args.file = a;
  }
  return args;
}

function uniqueMatches(text, regex) {
  return Array.from(new Set([...text.matchAll(regex)].map((m) => m[1] || m[0])));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file) {
    console.error('用法: node scripts/trace-tool.mjs <file.pdf> [--secret S --key K --users u1,u2]');
    process.exit(1);
  }
  const buf = fs.readFileSync(args.file);
  const latin1 = buf.toString('latin1');
  const utf8 = buf.toString('utf8');

  const dlComments = uniqueMatches(latin1, /%WUT-DL-TRACE:([^\r\n]+)/g);
  const uploadComments = uniqueMatches(latin1, /%WUT-FREE-SHARE-TRACE:([^\r\n]+)/g);
  const infoTraces = uniqueMatches(latin1, /\/WUTTrace\s*\(((?:\\.|[^\\)])+)\)/g);
  const xmpTraces = uniqueMatches(utf8, /wut:trace="([^"]+)"/g);
  const uploadXmpTraces = uniqueMatches(utf8, /wut:uploadTrace="([^"]+)"/g);
  const codeHits = uniqueMatches(latin1, /\b(WUT-[0-9A-F]{12})\b/g);

  const allCodes = Array.from(new Set([...dlComments, ...infoTraces, ...xmpTraces, ...codeHits]));
  console.log('file:', args.file, `(${buf.byteLength} bytes)`);
  console.log('dl_trace_codes:', allCodes.length ? allCodes : 'NONE');
  console.log('upload_comments:', uploadComments.length ? uploadComments : 'NONE');
  console.log('upload_xmp_traces:', uploadXmpTraces.length ? uploadXmpTraces : 'NONE');
  console.log('has_whut_author:', /WHUT-Resource-Share/.test(latin1));
  console.log('has_hidden_producer:', /wut-share-platform-hidden-trace/.test(latin1));

  if (args.secret && args.key && args.users.length && allCodes.length) {
    const codeSet = new Set(allCodes);
    let matched = 0;
    for (const uid of args.users) {
      const expected = await deriveDownloadTraceCode(args.secret, uid, args.key);
      if (expected && codeSet.has(expected)) {
        console.log(`MATCH: user_id=${uid} -> ${expected}`);
        matched++;
      }
    }
    if (!matched) console.log('MATCH: none in provided user list');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
