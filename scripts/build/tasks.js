const fs = require('fs');
const path = require('path');
const { minify: minifyHtml } = require('html-minifier-terser');
const CleanCSS = require('clean-css');
const { minify: minifyJs } = require('terser');
const { srcDir, distDir, jsSrcDir, cssSrcDir, excludeDirs, excludeFiles, isSensitiveFile, jsBundles, cssBundles } = require('./config');
const { calculateHash, copyFile } = require('./utils');
function isExcludedEntry(currentDir, name) {
    if (currentDir !== srcDir) return false;
    return excludeDirs.includes(name) || excludeFiles.includes(name) || isSensitiveFile(name);
}
async function processAssetsAndBuildMap(currentDir, fileHashMap) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
        const srcPath = path.join(currentDir, entry.name);
        const relPath = path.relative(srcDir, srcPath);
        if (isExcludedEntry(currentDir, entry.name)) continue;
        if (entry.isDirectory()) {
            await processAssetsAndBuildMap(srcPath, fileHashMap);
        } else {
            const ext = path.extname(entry.name).toLowerCase();
            if (ext === '.css' || (ext === '.js' && entry.name !== 'sw.js')) {
                try {
                    let content = fs.readFileSync(srcPath, 'utf8');
                    let output = content;
                    if (ext === '.css') {
                        output = new CleanCSS({}).minify(content).styles;
                    } else if (ext === '.js') {
                        const minified = await minifyJs(content, { compress: true, mangle: true });
                        output = minified.code || content;
                    }
                    const hash = calculateHash(output);
                    const parsedPath = path.parse(relPath);
                    const originalName = relPath.replace(/\\/g, '/');
                    const hashedName = path.join(parsedPath.dir, `${parsedPath.name}.${hash}${parsedPath.ext}`).replace(/\\/g, '/');
                    fileHashMap[originalName] = hashedName;
                    const destPath = path.join(distDir, hashedName);
                    const destDir = path.dirname(destPath);
                    if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
                    fs.writeFileSync(destPath, output);
                    console.log(`已处理并哈希: ${originalName} -> ${hashedName}`);
                } catch (e) {
                    console.error(`处理资产 ${relPath} 失败:`, e);
                }
            }
        }
    }
}
async function buildScripts(fileHashMap) {
    const buildBundle = async (modules, outputName) => {
        console.log(`正在打包 ${outputName}...`);
        let content = '';
        for (const module of modules) {
            const modulePath = path.join(jsSrcDir, module);
            try {
                if (fs.existsSync(modulePath)) {
                    content += fs.readFileSync(modulePath, 'utf8') + '\n';
                } else {
                    console.error(`警告：未在 ${modulePath} 找到模块 (for ${outputName}) ${module}`);
                }
            } catch (e) {
                console.error(`读取模块失败: ${modulePath}`, e);
            }
        }
        try {
            const minified = await minifyJs(content, { compress: true, mangle: true, sourceMap: false });
            const output = minified.code || content;
            const hash = calculateHash(output);
            const hashedName = `${path.parse(outputName).name}.${hash}.js`;
            fileHashMap[outputName] = hashedName;
            fs.writeFileSync(path.join(distDir, hashedName), output);
            console.log(`已打包并哈希: ${outputName} -> ${hashedName}`);
        } catch (e) {
            console.error(`打包 ${outputName} 时出错:`, e);
            fs.writeFileSync(path.join(distDir, outputName), content);
            fileHashMap[outputName] = outputName;
        }
    };
    for (const [outputName, modules] of Object.entries(jsBundles)) {
        await buildBundle(modules, outputName);
    }
}
async function buildCss(fileHashMap) {
    const buildBundle = async (modules, outputName) => {
        console.log(`正在打包 CSS ${outputName}...`);
        let content = '';
        for (const module of modules) {
            const modulePath = path.join(cssSrcDir, module);
            try {
                if (fs.existsSync(modulePath)) {
                    content += fs.readFileSync(modulePath, 'utf8') + '\n';
                } else {
                    console.error(`警告：未在 ${modulePath} 找到模块 (for ${outputName}) ${module}`);
                }
            } catch (e) {
                console.error(`读取模块失败: ${modulePath}`, e);
            }
        }
        try {
            const minified = new CleanCSS({}).minify(content).styles;
            const output = minified || content;
            const hash = calculateHash(output);
            const parsed = path.parse(outputName);
            const hashedName = path.join(parsed.dir, `${parsed.name}.${hash}.css`).replace(/\\/g, '/');
            fileHashMap[outputName] = hashedName;
            const destPath = path.join(distDir, hashedName);
            const destDir = path.dirname(destPath);
            if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
            fs.writeFileSync(destPath, output);
            console.log(`已打包并哈希: ${outputName} -> ${hashedName}`);
        } catch (e) {
            console.error(`打包 CSS ${outputName} 时出错:`, e);
        }
    };
    for (const [outputName, modules] of Object.entries(cssBundles)) {
        await buildBundle(modules, outputName);
    }
}
function getAttrValue(openTag, attrName) {
    const regex = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
    const match = openTag.match(regex);
    if (!match) return null;
    return (match[1] ?? match[2] ?? match[3] ?? '').trim();
}

function validateHtmlAccessibility(htmlContent, relPath) {
    const stripped = String(htmlContent || '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

    const violations = [];

    const buttonRegex = /<button\b[^>]*>[\s\S]*?<\/button>/gi;
    let match;
    while ((match = buttonRegex.exec(stripped)) !== null) {
        const fullTag = match[0];
        const openTagMatch = fullTag.match(/^<button\b[^>]*>/i);
        const openTag = openTagMatch ? openTagMatch[0] : '';
        const ariaLabel = getAttrValue(openTag, 'aria-label');
        const ariaLabelledBy = getAttrValue(openTag, 'aria-labelledby');
        const innerHtml = fullTag.replace(/^<button\b[^>]*>/i, '').replace(/<\/button>$/i, '');
        const textContent = innerHtml.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        const hasAltImg = /<img\b[^>]*\balt\s*=\s*(?:"[^"]*\S[^"]*"|'[^']*\S[^']*')/i.test(innerHtml);
        if (!ariaLabel && !ariaLabelledBy && !textContent && !hasAltImg) {
            const snippet = openTag.replace(/\s+/g, ' ').slice(0, 120);
            violations.push(`未标注的按钮 (<button>): ${snippet}`);
        }
    }

    const labelRegex = /<label\b[^>]*>[\s\S]*?<\/label>/gi;
    while ((match = labelRegex.exec(stripped)) !== null) {
        const fullTag = match[0];
        const openTagMatch = fullTag.match(/^<label\b[^>]*>/i);
        const openTag = openTagMatch ? openTagMatch[0] : '';
        const forAttr = getAttrValue(openTag, 'for');
        const innerHtml = fullTag.replace(/^<label\b[^>]*>/i, '').replace(/<\/label>$/i, '');
        const hasNestedControl = /<(?:input|select|textarea|button|meter|output|progress)\b/i.test(innerHtml);
        if (!forAttr && !hasNestedControl) {
            const snippet = fullTag.replace(/\s+/g, ' ').slice(0, 120);
            violations.push(`未关联表单控件的标签 (<label>): ${snippet}`);
        }
    }

    const iframeRegex = /<iframe\b[^>]*>/gi;
    while ((match = iframeRegex.exec(stripped)) !== null) {
        const openTag = match[0];
        const titleAttr = getAttrValue(openTag, 'title');
        const ariaHidden = getAttrValue(openTag, 'aria-hidden');
        const role = getAttrValue(openTag, 'role');
        const isHidden = ariaHidden === 'true' || role === 'presentation' || role === 'none';
        if (!titleAttr && !isHidden) {
            const snippet = openTag.replace(/\s+/g, ' ').slice(0, 120);
            violations.push(`缺少 title 属性的 <iframe>: ${snippet}`);
        }
    }

    if (violations.length > 0) {
        const detail = violations.map(v => `  - ${v}`).join('\n');
        throw new Error(`静态 HTML 可访问性检查未通过 (${relPath}):\n${detail}`);
    }
}

async function processHtmlAndOthers(currentDir, fileHashMap) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
        const srcPath = path.join(currentDir, entry.name);
        const relPath = path.relative(srcDir, srcPath);
        if (isExcludedEntry(currentDir, entry.name)) continue;
        const ext = path.extname(entry.name).toLowerCase();
        if ((ext === '.css' || (ext === '.js' && entry.name !== 'sw.js'))) continue;
        const destPath = path.join(distDir, relPath);
        if (entry.isDirectory()) {
            if (!fs.existsSync(destPath)) {
                fs.mkdirSync(destPath, { recursive: true });
            }
            await processHtmlAndOthers(srcPath, fileHashMap);
        } else {
            if (ext === '.html') {
                let content = fs.readFileSync(srcPath, 'utf8');
                validateHtmlAccessibility(content, relPath);
                try {
                    for (const [original, hashed] of Object.entries(fileHashMap)) {
                        const regex = new RegExp('(?<![a-zA-Z0-9/_-])' + original.replace(/\./g, '\\.'), 'g');
                        content = content.replace(regex, hashed);
                    }
                    const minified = await minifyHtml(content, {
                        collapseWhitespace: true,
                        removeComments: true,
                        ignoreCustomComments: [/^email_off$/, /^\/email_off$/],
                        minifyCSS: true,
                        minifyJS: true,
                        ignoreCustomFragments: [/<%.*?%>/]
                    });
                    if (!fs.existsSync(path.dirname(destPath))) fs.mkdirSync(path.dirname(destPath), { recursive: true });
                    fs.writeFileSync(destPath, minified);
                    console.log(`已处理 HTML (引用替换): ${relPath}`);
                } catch (e) {
                    console.error(`处理 HTML ${relPath} 失败:`, e);
                    if (!fs.existsSync(path.dirname(destPath))) fs.mkdirSync(path.dirname(destPath), { recursive: true });
                    copyFile(srcPath, destPath);
                }
            } else {
                if (!fs.existsSync(path.dirname(destPath))) fs.mkdirSync(path.dirname(destPath), { recursive: true });
                copyFile(srcPath, destPath);
            }
        }
    }
}
async function processServiceWorker(fileHashMap) {
    const swPath = path.join(srcDir, 'sw.js');
    if (!fs.existsSync(swPath)) return;
    console.log('正在处理 sw.js (版本更新)...');
    try {
        let content = fs.readFileSync(swPath, 'utf8');
        for (const [original, hashed] of Object.entries(fileHashMap)) {
            const regex = new RegExp('(?<![a-zA-Z0-9/_-])' + original.replace(/\./g, '\\.'), 'g');
            content = content.replace(regex, hashed);
        }
        const timestamp = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
        content = content.replace(
            /const CACHE_NAME = ['"].*?['"];/,
            `const CACHE_NAME = 'whut-resource-${timestamp}';`
        );
        const minified = await minifyJs(content, { compress: true, mangle: true });
        fs.writeFileSync(path.join(distDir, 'sw.js'), minified.code || content);
        console.log(`已更新并打包: sw.js (版本: ${timestamp})`);
    } catch (e) {
        console.error('处理 sw.js 失败:', e);
        fs.copyFileSync(swPath, path.join(distDir, 'sw.js'));
    }
}
function assertNoSensitiveFiles(dir) {
    const offenders = [];
    const walk = (current) => {
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
            const full = path.join(current, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (isSensitiveFile(entry.name)) {
                offenders.push(path.relative(dir, full));
            }
        }
    };
    if (fs.existsSync(dir)) walk(dir);
    if (offenders.length > 0) {
        throw new Error(`构建产物中包含敏感文件，已中止部署: ${offenders.join(', ')}`);
    }
}
module.exports = {
    processAssetsAndBuildMap,
    buildScripts,
    buildCss,
    validateHtmlAccessibility,
    processHtmlAndOthers,
    processServiceWorker,
    assertNoSensitiveFiles
};
