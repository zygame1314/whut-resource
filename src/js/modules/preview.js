function getPreviewLoaderCategory(extension, isArchive) {
    if (isArchive) return 'archive';
    if (extension === 'pdf') return 'pdf';
    if (['doc', 'docx'].includes(extension)) return 'word';
    if (['xls', 'xlsx'].includes(extension)) return 'excel';
    if (['ppt', 'pptx'].includes(extension)) return 'ppt';
    if (['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg'].includes(extension)) return 'image';
    if (['mp4', 'webm', 'mov', 'avi', 'mkv'].includes(extension)) return 'video';
    if (['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'].includes(extension)) return 'audio';
    if (['txt', 'md', 'log', 'ini', 'conf'].includes(extension)) return 'text';
    if ([
        'html', 'htm', 'js', 'css', 'json', 'xml', 'py', 'java', 'c', 'cpp', 'h',
        'go', 'rs', 'php', 'sh', 'bat', 'cmd', 'ps1', 'sql', 'toml', 'yaml', 'yml',
        'gitignore', 'env'
    ].includes(extension)) {
        return 'code';
    }
    return 'default';
}

function showPreviewLoader(previewLoader, { fileName, fileSize, extension, kind }) {
    if (!previewLoader) return;
    if (previewLoader._hideTimer) {
        clearTimeout(previewLoader._hideTimer);
        previewLoader._hideTimer = null;
    }
    previewLoader.classList.remove('is-hiding');
    previewLoader.style.display = 'flex';
    previewLoader.style.pointerEvents = '';
    previewLoader.style.opacity = '';
    previewLoader.setAttribute('data-preview-kind', kind || 'default');
    previewLoader.style.setProperty('--loader-progress', '24%');

    const extEl = previewLoader.querySelector('.preview-loader-ext');
    if (extEl) {
        const displayExt = fileName.toLowerCase().endsWith('.tar.gz')
            ? 'TAR.GZ'
            : (extension ? extension.toUpperCase() : 'FILE');
        extEl.textContent = displayExt;
    }

    const iconEl = previewLoader.querySelector('.preview-loader-emblem i');
    if (iconEl) {
        iconEl.className = typeof getFileIcon === 'function' ? getFileIcon(fileName) : 'fas fa-eye';
    }

    const nameEl = previewLoader.querySelector('.preview-loader-filename');
    if (nameEl) {
        nameEl.textContent = fileName;
        nameEl.title = fileName;
    }

    const sizeEl = previewLoader.querySelector('.preview-loader-filesize');
    if (sizeEl) {
        if (typeof fileSize === 'number' && fileSize > 0 && typeof formatBytes === 'function') {
            sizeEl.textContent = formatBytes(fileSize, 1);
            sizeEl.style.display = 'inline-block';
        } else {
            sizeEl.textContent = '';
            sizeEl.style.display = 'none';
        }
    }

    const statusEl = previewLoader.querySelector('.preview-loader-status-text');
    if (statusEl) {
        statusEl.textContent = '正在建立安全预览通道';
    }
}

function updatePreviewLoaderStage(previewLoader, sessionId, text, progress) {
    if (!previewLoader || sessionId !== previewModal._previewSession) return;
    if (text) {
        const statusEl = previewLoader.querySelector('.preview-loader-status-text');
        if (statusEl) statusEl.textContent = text;
    }
    if (typeof progress === 'number') {
        previewLoader.style.setProperty('--loader-progress', `${Math.min(100, Math.max(0, progress))}%`);
    }
}

function hidePreviewLoader(previewLoader, sessionId, immediate = false) {
    if (!previewLoader) return;
    if (sessionId !== undefined && sessionId !== previewModal._previewSession) return;
    if (previewLoader._hideTimer) {
        clearTimeout(previewLoader._hideTimer);
        previewLoader._hideTimer = null;
    }
    if (immediate) {
        previewLoader.classList.remove('is-hiding');
        previewLoader.style.display = 'none';
        previewLoader.style.pointerEvents = 'none';
        return;
    }
    previewLoader.style.setProperty('--loader-progress', '100%');
    previewLoader.classList.add('is-hiding');
    previewLoader.style.pointerEvents = 'none';
    previewLoader._hideTimer = setTimeout(() => {
        if (sessionId !== undefined && sessionId !== previewModal._previewSession) return;
        previewLoader.style.display = 'none';
        previewLoader.classList.remove('is-hiding');
        previewLoader._hideTimer = null;
    }, 260);
}

async function parsePreviewErrorResponse(response, fallbackMsg) {
    let rawText = '';
    try {
        rawText = await response.text();
    } catch (_) { }
    if (rawText) {
        try {
            const errData = JSON.parse(rawText);
            if (errData && errData.error) {
                return errData.error;
            }
        } catch (_) { }
    }
    return response.status ? `${fallbackMsg} (HTTP ${response.status})` : fallbackMsg;
}

function getMediaErrorReason(mediaEl, label) {
    const code = mediaEl && mediaEl.error ? mediaEl.error.code : 0;
    switch (code) {
        case 1:
            return `${label}加载已中断`;
        case 2:
            return `网络错误，${label}下载中断`;
        case 3:
            return `${label}解码失败，文件可能已损坏或编码不受当前浏览器支持`;
        case 4:
            return `浏览器不支持此${label}格式，或资源地址不可访问`;
        default:
            return `${label}加载失败，请稍后重试或直接下载查看`;
    }
}

function clearPreviewErrorState() {
    if (!previewModal) return;
    const existingError = previewModal.querySelector('.preview-error-state');
    if (existingError) {
        existingError.remove();
    }
}

function showPreviewErrorState(title, reason, options = {}) {
    if (!previewIframe || !previewIframe.parentElement) return;
    clearPreviewErrorState();
    previewIframe.style.display = 'none';
    const wrapper = document.createElement('div');
    wrapper.className = 'preview-error-state';
    const card = document.createElement('div');
    card.className = 'preview-error-card';
    const iconWrap = document.createElement('div');
    iconWrap.className = 'preview-error-icon';
    iconWrap.innerHTML = '<i class="fas fa-exclamation-triangle"></i>';
    const titleEl = document.createElement('div');
    titleEl.className = 'preview-error-title';
    titleEl.textContent = title || '预览失败';
    const reasonEl = document.createElement('div');
    reasonEl.className = 'preview-error-reason';
    reasonEl.textContent = reason || '发生未知错误，请稍后重试';
    card.appendChild(iconWrap);
    card.appendChild(titleEl);
    card.appendChild(reasonEl);
    const actions = document.createElement('div');
    actions.className = 'preview-error-actions';
    if (options.openUrl) {
        try {
            const parsed = new URL(options.openUrl, window.location.origin);
            if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                const openLink = document.createElement('a');
                openLink.className = 'preview-error-btn preview-error-btn-primary';
                openLink.href = parsed.toString();
                openLink.target = '_blank';
                openLink.rel = 'noopener noreferrer';
                openLink.innerHTML = '<i class="fas fa-external-link-alt"></i><span>直接打开</span>';
                actions.appendChild(openLink);
            }
        } catch (_) { }
    }
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'preview-error-btn';
    closeBtn.innerHTML = '<i class="fas fa-times"></i><span>关闭</span>';
    closeBtn.addEventListener('click', closePreviewModal);
    actions.appendChild(closeBtn);
    card.appendChild(actions);
    wrapper.appendChild(card);
    previewIframe.parentElement.appendChild(wrapper);
}

function closePreviewModal() {
    if (!previewModal) return;
    previewModal._previewSession = (previewModal._previewSession || 0) + 1;
    const previewLoader = previewModal.querySelector('.preview-loader');
    if (typeof hidePreviewLoader === 'function' && previewLoader) {
        hidePreviewLoader(previewLoader, previewModal._previewSession, true);
    }
    previewModal.classList.remove('visible');
    if (window.AccessibleModal) {
        window.AccessibleModal.close(previewModal);
    }
    document.body.style.overflow = '';
    if (previewIframe) {
        previewIframe.src = '';
        previewIframe.removeAttribute('srcdoc');
    }
    const existingImageWrapper = previewModal.querySelector('.preview-image-wrapper');
    if (existingImageWrapper) {
        existingImageWrapper.remove();
    }
    const existingVideoWrapper = previewModal.querySelector('.preview-video-wrapper');
    if (existingVideoWrapper) {
        const video = existingVideoWrapper.querySelector('video');
        if (video) {
            video.onerror = null;
            video.pause();
            video.src = '';
        }
        existingVideoWrapper.remove();
    }
    const existingAudioWrapper = previewModal.querySelector('.preview-audio-wrapper');
    if (existingAudioWrapper) {
        const audio = existingAudioWrapper.querySelector('audio');
        if (audio) {
            audio.onerror = null;
            audio.pause();
            audio.src = '';
        }
        existingAudioWrapper.remove();
    }
    const existingTextWrapper = previewModal.querySelector('.preview-text-wrapper');
    if (existingTextWrapper) {
        existingTextWrapper.remove();
    }
    const existingZipWrapper = previewModal.querySelector('.preview-zip-wrapper');
    if (existingZipWrapper) {
        existingZipWrapper.remove();
    }
    const existingHtmlWrapper = previewModal.querySelector('.preview-html-wrapper');
    if (existingHtmlWrapper) {
        existingHtmlWrapper.remove();
    }
    const existingPdfWrapper = previewModal.querySelector('.preview-pdf-wrapper');
    if (existingPdfWrapper) {
        if (typeof existingPdfWrapper._cleanup === 'function') existingPdfWrapper._cleanup();
        existingPdfWrapper.remove();
    }
    clearPreviewErrorState();
}
window.closePreviewModal = closePreviewModal;

async function previewFile(fileKey, fileName, fileSize) {
    const extension = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
    const officeExtensions = ['docx', 'doc', 'pptx', 'ppt', 'xlsx', 'xls'];
    const pdfExtensions = ['pdf'];
    const imageExtensions = ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg'];
    const videoExtensions = ['mp4', 'webm', 'mov', 'avi', 'mkv'];
    const txtExtensions = ['txt'];
    const htmlExtensions = ['html', 'htm'];
    const archiveExtensions = ['zip', 'tar', 'gz', 'tgz'];
    const isVideo = videoExtensions.includes(extension);
    const audioExtensions = ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'];
    const isAudio = audioExtensions.includes(extension);
    const isArchive = archiveExtensions.includes(extension) || fileName.toLowerCase().endsWith('.tar.gz');
    if (!isVideo && !isAudio && fileSize > 10 * 1024 * 1024) {
        if (txtExtensions.includes(extension)) {
            showNotification('文件过大，不支持在线预览。', 'info');
            return;
        }
    }
    if (isArchive && fileSize > 200 * 1024 * 1024) {
        showNotification('压缩包超过200MB，不支持在线预览。', 'info');
        return;
    }
    if (!isVideo && !isAudio && fileSize > 300 * 1024 * 1024) {
        showNotification('文件超过300MB，不支持预览。', 'info');
        return;
    }
    if ((isVideo || isAudio) && fileSize > 300 * 1024 * 1024) {
        showNotification('媒体文件超过300MB，不支持在线播放。', 'info');
        return;
    }
    const token = localStorage.getItem('authToken');
    if (!token) {
        showNotification("无法预览：未获取到验证令牌。", 'error');
        return;
    }
    txtExtensions.push(
        'js', 'css', 'json', 'xml', 'md', 'py', 'java', 'c', 'cpp', 'h',
        'go', 'rs', 'php', 'sh', 'bat', 'cmd', 'ps1', 'sql', 'ini', 'toml', 'yaml',
        'yml', 'conf', 'log', 'gitignore', 'env'
    );
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    const isOfficePreview = officeExtensions.includes(extension);
    const isPdfPreview = pdfExtensions.includes(extension);
    const previewLoader = previewModal.querySelector('.preview-loader');
    const sessionId = (previewModal._previewSession || 0) + 1;
    previewModal._previewSession = sessionId;
    previewTitle.textContent = `预览: ${fileName}`;
    previewIframe.title = `文件预览: ${fileName}`;
    previewModal.classList.add('visible');
    if (window.AccessibleModal) {
        window.AccessibleModal.open(previewModal, {
            onClose: closePreviewModal,
            labelledBy: 'preview-title'
        });
    }
    showPreviewLoader(previewLoader, {
        fileName,
        fileSize,
        extension,
        kind: getPreviewLoaderCategory(extension, isArchive)
    });
    previewIframe.style.display = 'none';
    const existingImageWrapper = previewModal.querySelector('.preview-image-wrapper');
    if (existingImageWrapper) existingImageWrapper.remove();
    const existingVideoWrapper = previewModal.querySelector('.preview-video-wrapper');
    if (existingVideoWrapper) existingVideoWrapper.remove();
    const existingAudioWrapper = previewModal.querySelector('.preview-audio-wrapper');
    if (existingAudioWrapper) existingAudioWrapper.remove();
    const existingTextWrapper = previewModal.querySelector('.preview-text-wrapper');
    if (existingTextWrapper) existingTextWrapper.remove();
    const existingZipWrapper = previewModal.querySelector('.preview-zip-wrapper');
    if (existingZipWrapper) existingZipWrapper.remove();
    const existingHtmlWrapper = previewModal.querySelector('.preview-html-wrapper');
    if (existingHtmlWrapper) existingHtmlWrapper.remove();
    const existingPdfWrapper = previewModal.querySelector('.preview-pdf-wrapper');
    if (existingPdfWrapper) {
        if (typeof existingPdfWrapper._cleanup === 'function') existingPdfWrapper._cleanup();
        existingPdfWrapper.remove();
    }
    clearPreviewErrorState();
    previewIframe.removeAttribute('srcdoc');
    try {
        const isImagePreview = imageExtensions.includes(extension);
        const isVideoPreview = videoExtensions.includes(extension);
        const isAudioPreview = audioExtensions.includes(extension);
        const isTxtPreview = txtExtensions.includes(extension);
        const isHtmlPreview = htmlExtensions.includes(extension);
        const isArchivePreview = isArchive;
        if (isOfficePreview || isPdfPreview || isImagePreview || isVideoPreview || isAudioPreview || isTxtPreview || isHtmlPreview || isArchivePreview) {
            const apiUrl = new URL(API_ENDPOINTS.preview, window.location.origin);
            apiUrl.searchParams.append('key', fileKey);
            if (isOfficePreview) {
                apiUrl.searchParams.append('office', 'true');
            }
            if (isPdfPreview || isImagePreview || isVideoPreview || isAudioPreview || isArchivePreview) {
                apiUrl.searchParams.append('inline', 'true');
            }
            if (isTxtPreview) {
                apiUrl.searchParams.append('type', 'text');
            }
            if (isHtmlPreview) {
                apiUrl.searchParams.append('type', 'text');
            }
            if (isArchivePreview) {
                apiUrl.searchParams.append('type', 'zip');
            }
            const response = await fetch(apiUrl.toString(), {
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });
            if (sessionId !== previewModal._previewSession) return;
            if (!response.ok) {
                throw new Error(await parsePreviewErrorResponse(response, '无法获取文件预览链接'));
            }
            let data;
            try {
                data = await response.json();
            } catch (_) {
                throw new Error('服务器返回了无效的预览响应');
            }
            if (sessionId !== previewModal._previewSession) return;
            if (!data || !data.success) {
                throw new Error((data && data.error) || '无法获取文件预览链接');
            }
            if (data.quota_deducted && typeof updateQuotaDisplay === 'function') {
                updateQuotaDisplay(data.quota_used, undefined);
            }
            const previewUrl = data.url;
            const hideLoader = (immediate = false) => hidePreviewLoader(previewLoader, sessionId, immediate);
            const setLoaderStage = (text, progress) => updatePreviewLoaderStage(previewLoader, sessionId, text, progress);
            if (isPdfPreview) {
                const pdfWrapper = document.createElement('div');
                pdfWrapper.className = 'preview-pdf-wrapper';
                pdfWrapper.style.opacity = '0';
                pdfWrapper.style.transition = 'opacity 0.3s ease';
                let pdfDocRef = null;
                let renderCancelled = false;
                try {
                    setLoaderStage('正在加载 PDF 解析引擎', 42);
                    const pdfjsLib = await window.LazyLoader.loadPDFJS();
                    if (sessionId !== previewModal._previewSession) return;
                    setLoaderStage('正在拉取 PDF 文档流', 58);
                    const pdfResp = await fetch(previewUrl);
                    if (sessionId !== previewModal._previewSession) return;
                    if (!pdfResp.ok) throw new Error(await parsePreviewErrorResponse(pdfResp, '无法加载 PDF 文件'));
                    const pdfData = await pdfResp.arrayBuffer();
                    if (renderCancelled || sessionId !== previewModal._previewSession) return;
                    setLoaderStage('正在解析文档页面结构', 76);
                    const loadingTask = pdfjsLib.getDocument({ data: pdfData });
                    const pdfDoc = await loadingTask.promise;
                    if (renderCancelled || sessionId !== previewModal._previewSession) { pdfDoc.destroy(); return; }
                    setLoaderStage('正在光栅化渲染文档首页', 90);
                    pdfDocRef = pdfDoc;
                    pdfWrapper._cleanup = () => {
                        renderCancelled = true;
                        if (pdfDocRef) { pdfDocRef.destroy(); pdfDocRef = null; }
                    };
                    const container = document.createElement('div');
                    container.className = 'preview-pdf-container';
                    pdfWrapper.appendChild(container);
                    previewIframe.parentElement.appendChild(pdfWrapper);
                    const containerWidth = pdfWrapper.clientWidth - 32;
                    const total = pdfDoc.numPages;
                    let firstRendered = false;
                    const renderPage = async (pageNum) => {
                        if (renderCancelled || sessionId !== previewModal._previewSession) return;
                        const page = await pdfDoc.getPage(pageNum);
                        if (renderCancelled || sessionId !== previewModal._previewSession) return;
                        const baseViewport = page.getViewport({ scale: 1 });
                        const renderScale = Math.max(0.5, containerWidth / baseViewport.width);
                        const viewport = page.getViewport({ scale: renderScale });
                        const canvas = document.createElement('canvas');
                        canvas.className = 'preview-pdf-page';
                        const ctx = canvas.getContext('2d');
                        const outputScale = window.devicePixelRatio || 1;
                        canvas.width = Math.floor(viewport.width * outputScale);
                        canvas.height = Math.floor(viewport.height * outputScale);
                        canvas.style.width = Math.floor(viewport.width) + 'px';
                        canvas.style.height = Math.floor(viewport.height) + 'px';
                        const renderTask = page.render({
                            canvasContext: ctx,
                            viewport,
                            transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null,
                        });
                        await renderTask.promise;
                        if (renderCancelled || sessionId !== previewModal._previewSession) return;
                        container.appendChild(canvas);
                        page.cleanup();
                        if (!firstRendered) {
                            firstRendered = true;
                            hideLoader();
                            pdfWrapper.style.opacity = '1';
                            if (typeof refreshQuotaFromServer === 'function') refreshQuotaFromServer();
                        }
                    };
                    for (let i = 1; i <= total; i++) {
                        if (renderCancelled || sessionId !== previewModal._previewSession) break;
                        try {
                            await renderPage(i);
                        } catch (e) {
                            console.warn('PDF 页渲染失败:', i, e);
                            if (!firstRendered && sessionId === previewModal._previewSession) {
                                hideLoader();
                                pdfWrapper.style.opacity = '1';
                            }
                        }
                    }
                } catch (e) {
                    console.error('pdf.js 渲染失败:', e);
                    if (sessionId !== previewModal._previewSession) return;
                    hideLoader();
                    showNotification(`PDF 渲染失败（${(e && e.message) || '未知错误'}），尝试直接打开`, 'info');
                    previewIframe.removeAttribute('sandbox');
                    previewIframe.src = previewUrl;
                    previewIframe.style.display = 'block';
                    previewIframe.style.opacity = '1';
                }
            } else if (isTxtPreview) {
                const textPreviewWrapper = document.createElement('div');
                textPreviewWrapper.className = 'preview-text-wrapper';
                if (extension === 'md') {
                    textPreviewWrapper.classList.add('markdown-body');
                } else {
                    textPreviewWrapper.classList.add('hljs');
                }
                textPreviewWrapper.style.opacity = '0';
                textPreviewWrapper.style.transition = 'opacity 0.3s ease';
                textPreviewWrapper.style.display = 'block';
                if (extension === 'md' && typeof renderMarkdown === 'function') {
                    setLoaderStage('正在渲染 Markdown 与公式排版', 76);
                    const mdContent = document.createElement('div');
                    mdContent.className = 'preview-markdown';
                    mdContent.style.padding = '20px';
                    mdContent.style.lineHeight = '1.6';
                    textPreviewWrapper.appendChild(mdContent);
                    previewIframe.parentElement.appendChild(textPreviewWrapper);
                    try {
                        const html = await renderMarkdown(data.content);
                        if (sessionId !== previewModal._previewSession) return;
                        mdContent.innerHTML = html;
                        if (typeof activateLazyVideos === 'function') activateLazyVideos(mdContent);
                    } catch (e) {
                        console.warn('Markdown render failed:', e);
                        if (sessionId !== previewModal._previewSession) return;
                        mdContent.textContent = data.content;
                    }
                } else {
                    setLoaderStage('正在执行语法高亮与排版', 74);
                    const pre = document.createElement('pre');
                    pre.className = 'preview-text';
                    pre.style.margin = '0';
                    pre.style.padding = '20px';
                    pre.style.backgroundColor = 'transparent';
                    const code = document.createElement('code');
                    code.style.display = 'block';
                    code.style.backgroundColor = 'transparent';
                    if (typeof hljs !== 'undefined' || (window.LazyLoader)) {
                        try {
                            if (typeof hljs === 'undefined') {
                                await window.LazyLoader.loadHighlight();
                                if (sessionId !== previewModal._previewSession) return;
                            }
                            let highlighted;
                            if (hljs.getLanguage(extension)) {
                                code.className = `language-${extension}`;
                                highlighted = hljs.highlight(data.content, { language: extension }).value;
                            } else {
                                const result = hljs.highlightAuto(data.content);
                                code.className = `language-${result.language || 'plaintext'}`;
                                highlighted = result.value;
                            }
                            code.innerHTML = highlighted;
                        } catch (e) {
                            console.warn('Highlight failed:', e);
                            code.textContent = data.content;
                        }
                    } else {
                        code.textContent = data.content;
                    }
                    pre.appendChild(code);
                    textPreviewWrapper.appendChild(pre);
                    previewIframe.parentElement.appendChild(textPreviewWrapper);
                }
                hideLoader();
                requestAnimationFrame(() => {
                    textPreviewWrapper.style.opacity = '1';
                });
            } else if (isHtmlPreview) {
                setLoaderStage('正在构建沙盒隔离视图', 74);
                const htmlPreviewWrapper = document.createElement('div');
                htmlPreviewWrapper.className = 'preview-html-wrapper';
                htmlPreviewWrapper.style.opacity = '0';
                htmlPreviewWrapper.style.transition = 'opacity 0.3s ease';
                const htmlIframe = document.createElement('iframe');
                htmlIframe.className = 'preview-html-iframe';
                htmlIframe.title = `HTML 预览: ${fileName}`;
                htmlIframe.setAttribute('sandbox', 'allow-scripts');
                htmlIframe.srcdoc = data.content;
                htmlIframe.onload = () => {
                    if (sessionId !== previewModal._previewSession) return;
                    hideLoader();
                    htmlPreviewWrapper.style.opacity = '1';
                };
                htmlIframe.onerror = () => {
                    if (sessionId !== previewModal._previewSession) return;
                    hideLoader();
                    const reason = '浏览器无法加载此 HTML 内容，可能存在沙盒限制或内容异常';
                    htmlPreviewWrapper.remove();
                    showNotification(`HTML 渲染失败: ${reason}`, 'error');
                    showPreviewErrorState('HTML 渲染失败', reason);
                };
                htmlPreviewWrapper.appendChild(htmlIframe);
                previewIframe.parentElement.appendChild(htmlPreviewWrapper);
                setTimeout(() => {
                    if (sessionId !== previewModal._previewSession) return;
                    hideLoader();
                    htmlPreviewWrapper.style.opacity = '1';
                }, 3000);
            } else if (isArchivePreview) {
                const archiveType = getArchiveType(fileName);
                setLoaderStage(
                    archiveType === 'zip' ? '正在读取压缩包中央目录' : '正在解压并解析目录结构',
                    56
                );
                let archiveData;
                if (archiveType === 'zip') {
                    archiveData = await parseZipViaRange(previewUrl);
                } else {
                    const archiveResponse = await fetch(previewUrl);
                    if (sessionId !== previewModal._previewSession) return;
                    if (!archiveResponse.ok) {
                        throw new Error(await parsePreviewErrorResponse(archiveResponse, '无法下载压缩包文件'));
                    }
                    const archiveBuffer = await archiveResponse.arrayBuffer();
                    if (sessionId !== previewModal._previewSession) return;
                    archiveData = await parseArchive(archiveBuffer, fileName);
                }
                if (sessionId !== previewModal._previewSession) return;
                setLoaderStage('正在构建文件目录树', 88);
                if (typeof refreshQuotaFromServer === 'function') refreshQuotaFromServer();
                const archivePreviewWrapper = document.createElement('div');
                archivePreviewWrapper.className = 'preview-zip-wrapper';
                archivePreviewWrapper.style.opacity = '0';
                archivePreviewWrapper.style.transition = 'opacity 0.3s ease';

                const archiveHeader = document.createElement('div');
                archiveHeader.className = 'preview-zip-header';
                const archiveIcon = document.createElement('i');
                archiveIcon.className = archiveType === 'tar' ? 'fas fa-box-open' : 'fas fa-file-archive';
                const archiveTitle = document.createElement('span');
                archiveTitle.textContent = fileName;
                const archiveInfo = document.createElement('span');
                archiveInfo.className = 'preview-zip-info';
                const fileCount = archiveData.filter(e => !e.dir).length;
                archiveInfo.textContent = `${fileCount} 个文件`;
                archiveHeader.appendChild(archiveIcon);
                archiveHeader.appendChild(archiveTitle);
                archiveHeader.appendChild(archiveInfo);
                archivePreviewWrapper.appendChild(archiveHeader);

                const archiveTree = buildArchiveTree(archiveData);
                const archiveTreeContainer = document.createElement('div');
                archiveTreeContainer.className = 'preview-zip-tree';
                archiveTreeContainer.appendChild(archiveTree);
                archivePreviewWrapper.appendChild(archiveTreeContainer);

                previewIframe.parentElement.appendChild(archivePreviewWrapper);
                hideLoader();
                requestAnimationFrame(() => {
                    archivePreviewWrapper.style.opacity = '1';
                });
            }
            else {
                if (isImagePreview) {
                    setLoaderStage('正在解码高清图像', 68);
                    const previewContent = previewIframe.parentElement;
                    const imageWrapper = document.createElement('div');
                    imageWrapper.className = 'preview-image-wrapper';
                    imageWrapper.style.opacity = '0';
                    imageWrapper.style.transition = 'opacity 0.3s ease';
                    const img = document.createElement('img');
                    img.src = previewUrl;
                    img.className = 'preview-image';
                    img.onload = () => {
                        if (sessionId !== previewModal._previewSession) return;
                        hideLoader();
                        img.style.display = 'block';
                        imageWrapper.style.opacity = '1';
                        if (typeof refreshQuotaFromServer === 'function') refreshQuotaFromServer();
                    };
                    img.onerror = () => {
                        if (sessionId !== previewModal._previewSession) return;
                        hideLoader();
                        const reason = '无法加载该图片，可能是格式不受支持、文件已损坏或链接已失效';
                        imageWrapper.remove();
                        showNotification(`图片加载失败: ${reason}`, 'error');
                        showPreviewErrorState('图片加载失败', reason, { openUrl: previewUrl });
                    };
                    imageWrapper.appendChild(img);
                    previewContent.appendChild(imageWrapper);
                } else if (isVideoPreview) {
                    setLoaderStage('正在缓冲视频关键帧', 64);
                    const previewContent = previewIframe.parentElement;
                    const videoWrapper = document.createElement('div');
                    videoWrapper.className = 'preview-video-wrapper';
                    videoWrapper.style.opacity = '0';
                    videoWrapper.style.transition = 'opacity 0.3s ease';
                    const video = document.createElement('video');
                    video.src = previewUrl;
                    video.className = 'preview-video';
                    video.controls = true;
                    video.autoplay = false;
                    const showVideoPlayer = () => {
                        if (showVideoPlayer._called || sessionId !== previewModal._previewSession) return;
                        showVideoPlayer._called = true;
                        clearTimeout(showVideoPlayer._timer);
                        hideLoader();
                        videoWrapper.style.opacity = '1';
                        if (typeof refreshQuotaFromServer === 'function') refreshQuotaFromServer();
                    };
                    video.onloadeddata = showVideoPlayer;
                    video.onerror = (e) => {
                        if (showVideoPlayer._called || sessionId !== previewModal._previewSession) return;
                        clearTimeout(showVideoPlayer._timer);
                        hideLoader();
                        const reason = getMediaErrorReason(video, '视频');
                        videoWrapper.remove();
                        showNotification(`视频加载失败: ${reason}`, 'error');
                        showPreviewErrorState('视频加载失败', reason, { openUrl: previewUrl });
                        console.error('视频加载错误:', e, video.error);
                    };
                    showVideoPlayer._timer = setTimeout(showVideoPlayer, 3000);
                    videoWrapper.appendChild(video);
                    previewContent.appendChild(videoWrapper);
                } else if (isAudioPreview) {
                    setLoaderStage('正在解析音频轨道信息', 66);
                    const previewContent = previewIframe.parentElement;
                    const audioWrapper = document.createElement('div');
                    audioWrapper.className = 'preview-audio-wrapper';
                    audioWrapper.style.opacity = '0';
                    audioWrapper.style.transition = 'opacity 0.3s ease';
                    const audioCard = document.createElement('div');
                    audioCard.className = 'preview-audio-card';
                    const iconWrapper = document.createElement('div');
                    iconWrapper.className = 'preview-audio-icon';
                    iconWrapper.innerHTML = '<i class="fas fa-music"></i>';
                    const infoWrapper = document.createElement('div');
                    infoWrapper.className = 'preview-audio-info';
                    const titleEl = document.createElement('div');
                    titleEl.className = 'preview-audio-title';
                    titleEl.textContent = fileName;
                    titleEl.title = fileName;
                    const hintEl = document.createElement('div');
                    hintEl.className = 'preview-audio-hint';
                    hintEl.textContent = '正在播放音频文件';
                    infoWrapper.appendChild(titleEl);
                    infoWrapper.appendChild(hintEl);
                    const audio = document.createElement('audio');
                    audio.src = previewUrl;
                    audio.className = 'preview-audio';
                    audio.controls = true;
                    audio.autoplay = false;
                    const showAudioPlayer = () => {
                        if (showAudioPlayer._called || sessionId !== previewModal._previewSession) return;
                        showAudioPlayer._called = true;
                        clearTimeout(showAudioPlayer._timer);
                        hideLoader();
                        audioWrapper.style.opacity = '1';
                        if (typeof refreshQuotaFromServer === 'function') refreshQuotaFromServer();
                    };
                    audio.onloadedmetadata = showAudioPlayer;
                    audio.onerror = (e) => {
                        if (showAudioPlayer._called || sessionId !== previewModal._previewSession) return;
                        clearTimeout(showAudioPlayer._timer);
                        hideLoader();
                        const reason = getMediaErrorReason(audio, '音频');
                        audioWrapper.remove();
                        showNotification(`音频加载失败: ${reason}`, 'error');
                        showPreviewErrorState('音频加载失败', reason, { openUrl: previewUrl });
                        console.error('音频加载错误:', e, audio.error);
                    };
                    showAudioPlayer._timer = setTimeout(showAudioPlayer, 2000);
                    audioCard.appendChild(iconWrapper);
                    audioCard.appendChild(infoWrapper);
                    audioCard.appendChild(audio);
                    audioWrapper.appendChild(audioCard);
                    previewContent.appendChild(audioWrapper);
                } else {
                    setLoaderStage(
                        isOfficePreview ? '正在连接 Office 在线渲染引擎' : '正在加载安全预览视图',
                        66
                    );
                    previewIframe.style.opacity = '0';
                    previewIframe.style.transition = 'opacity 0.3s ease';
                    const showIframe = () => {
                        if (showIframe._called || sessionId !== previewModal._previewSession) return;
                        showIframe._called = true;
                        clearTimeout(showIframe._timer);
                        hideLoader();
                        previewIframe.style.opacity = '1';
                        if (typeof refreshQuotaFromServer === 'function') refreshQuotaFromServer();
                    };
                    previewIframe.onload = showIframe;
                    previewIframe.onerror = () => {
                        if (showIframe._called || sessionId !== previewModal._previewSession) return;
                        clearTimeout(showIframe._timer);
                        hideLoader();
                        const reason = isOfficePreview
                            ? '无法连接 Office 在线预览服务或文件地址不可访问，请尝试直接打开或下载查看'
                            : '预览视图加载失败，请稍后重试或直接下载查看';
                        showNotification(`预览加载失败: ${reason}`, 'error');
                        showPreviewErrorState('预览加载失败', reason, { openUrl: previewUrl });
                    };
                    if (isOfficePreview) {
                        const officeViewerUrl = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(previewUrl)}`;
                        previewIframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups');
                        previewIframe.src = officeViewerUrl;
                    } else {
                        previewIframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
                        previewIframe.src = previewUrl;
                    }
                    previewIframe.style.display = 'block';
                    showIframe._timer = setTimeout(showIframe, 5000);
                }
            }
        } else {
            hidePreviewLoader(previewLoader, sessionId, true);
            showNotification('该文件类型不支持预览。', 'info');
            closePreviewModal();
            return;
        }
    } catch (error) {
        console.error("预览文件时出错:", error);
        if (sessionId !== previewModal._previewSession) return;
        showNotification(`预览失败: ${(error && error.message) || '未知错误'}`, 'error');
        hidePreviewLoader(previewLoader, sessionId, true);
        closePreviewModal();
    }
}

function getArchiveType(fileName) {
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz')) return 'tar.gz';
    if (lower.endsWith('.tar')) return 'tar';
    if (lower.endsWith('.zip')) return 'zip';
    const ext = lower.split('.').pop();
    if (ext === 'gz') return 'tar.gz';
    return 'zip';
}

function findEocd(buffer, searchSize, fileSize) {
    const bytes = new Uint8Array(buffer);
    const eocdSignature = 0x06054b50;
    const minEOCD = 22;
    const searchEnd = bytes.length;
    const searchStart = Math.max(0, searchEnd - searchSize - 64);
    for (let i = searchEnd - minEOCD; i >= searchStart; i--) {
        if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
            const view = new DataView(buffer, i);
            const commentLen = view.getUint16(20, true);
            if (i + minEOCD + commentLen === bytes.length || i + minEOCD + commentLen <= bytes.length) {
                const cdOffset = view.getUint32(16, true);
                const cdSize = view.getUint32(12, true);
                const entryCount = view.getUint16(10, true);
                return { eocdOffset: i, cdOffset, cdSize, entryCount, fileSize };
            }
        }
    }
    return null;
}

function decodeZipName(nameBytes, flags) {
    const isUtf8 = (flags & 0x0800) !== 0;
    if (isUtf8) {
        return new TextDecoder('utf-8').decode(nameBytes);
    }
    try {
        return new TextDecoder('gbk').decode(nameBytes);
    } catch (e) {
        return new TextDecoder('utf-8').decode(nameBytes);
    }
}

function parseCentralDirectory(buffer, cdOffset, cdSize, entryCount) {
    const view = new DataView(buffer);
    const entries = [];
    let offset = cdOffset;
    for (let i = 0; i < entryCount && offset + 46 <= buffer.byteLength; i++) {
        const sig = view.getUint32(offset, true);
        if (sig !== 0x02014b50) break;
        const flags = view.getUint16(offset + 8, true);
        const uncompressedSize = view.getUint32(offset + 24, true);
        const nameLen = view.getUint16(offset + 28, true);
        const extraLen = view.getUint16(offset + 30, true);
        const commentLen = view.getUint16(offset + 32, true);
        const externalAttrs = view.getUint32(offset + 38, true);
        const nameBytes = new Uint8Array(buffer, offset + 46, nameLen);
        const name = decodeZipName(nameBytes, flags);
        const isDir = name.endsWith('/') || ((externalAttrs >> 16) & 0x10) !== 0;
        entries.push({
            path: name,
            dir: isDir,
            size: uncompressedSize
        });
        offset += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}

async function parseZipViaRange(url) {
    try {
        const TAIL_SIZE = 128 * 1024;
        const tailResp = await fetch(url, {
            headers: { 'Range': `bytes=-${TAIL_SIZE}` }
        });
        if (!tailResp.ok && tailResp.status !== 206) {
            return await parseZipFallback(url);
        }
        const contentRange = tailResp.headers.get('Content-Range');
        let fileSize = 0;
        if (contentRange) {
            const match = contentRange.match(/bytes \d+-\d+\/(\d+)/);
            if (match) fileSize = parseInt(match[1], 10);
        }
        if (!fileSize) {
            return await parseZipFallback(url);
        }
        const tailBuffer = await tailResp.arrayBuffer();
        const eocd = findEocd(tailBuffer, Math.min(TAIL_SIZE, fileSize), fileSize);
        if (!eocd) {
            return await parseZipFallback(url);
        }
        const cdStart = eocd.cdOffset;
        const cdEnd = Math.min(cdStart + eocd.cdSize, fileSize);
        const tailStartInFile = fileSize - Math.min(TAIL_SIZE, fileSize);
        let cdBuffer;
        if (cdStart >= tailStartInFile && cdEnd <= fileSize) {
            const offsetInTail = cdStart - tailStartInFile;
            cdBuffer = tailBuffer.slice(offsetInTail, offsetInTail + eocd.cdSize);
        } else {
            const cdResp = await fetch(url, {
                headers: { 'Range': `bytes=${cdStart}-${cdEnd - 1}` }
            });
            if (!cdResp.ok && cdResp.status !== 206) {
                return await parseZipFallback(url);
            }
            cdBuffer = await cdResp.arrayBuffer();
        }
        const entries = parseCentralDirectory(cdBuffer, 0, eocd.cdSize, eocd.entryCount);
        if (entries.length === 0) {
            return await parseZipFallback(url);
        }
        return entries;
    } catch (e) {
        console.warn('Range 请求解析 ZIP 失败，降级为全量下载:', e);
        return await parseZipFallback(url);
    }
}

async function parseZipFallback(url) {
    await window.LazyLoader.loadJSZip();
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(await parsePreviewErrorResponse(resp, '无法下载压缩包文件'));
    const buf = await resp.arrayBuffer();
    const zip = await JSZip.loadAsync(buf);
    const entries = [];
    Object.keys(zip.files).forEach(path => {
        const file = zip.files[path];
        entries.push({ path, dir: file.dir, size: file._data ? file._data.uncompressedSize || 0 : 0 });
    });
    return entries;
}

async function decompressGzip(buffer) {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(new Uint8Array(buffer));
    writer.close();
    const reader = ds.readable.getReader();
    const chunks = [];
    let totalLen = 0;
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        totalLen += value.length;
    }
    const result = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.length;
    }
    return result.buffer;
}

function parseTar(buffer) {
    const bytes = new Uint8Array(buffer);
    const entries = [];
    let offset = 0;
    while (offset + 512 <= bytes.length) {
        const header = bytes.subarray(offset, offset + 512);
        const nameBytes = header.subarray(0, 100);
        let name = '';
        for (let i = 0; i < nameBytes.length; i++) {
            if (nameBytes[i] === 0) break;
            name += String.fromCharCode(nameBytes[i]);
        }
        if (!name) break;
        const prefixBytes = header.subarray(345, 500);
        let prefix = '';
        for (let i = 0; i < prefixBytes.length; i++) {
            if (prefixBytes[i] === 0) break;
            prefix += String.fromCharCode(prefixBytes[i]);
        }
        if (prefix) name = prefix + name;
        const sizeField = header.subarray(124, 136);
        let sizeStr = '';
        for (let i = 0; i < sizeField.length; i++) {
            if (sizeField[i] === 0 || sizeField[i] === 32) break;
            sizeStr += String.fromCharCode(sizeField[i]);
        }
        const size = parseInt(sizeStr, 8) || 0;
        const typeFlag = String.fromCharCode(header[156]);
        const isDir = typeFlag === '5' || name.endsWith('/');
        offset += 512;
        const dataBlocks = Math.ceil(size / 512);
        offset += dataBlocks * 512;
        entries.push({ path: name, size, dir: isDir });
    }
    return entries;
}

async function parseArchive(buffer, fileName) {
    const type = getArchiveType(fileName);
    if (type === 'zip') {
        await window.LazyLoader.loadJSZip();
        const zip = await JSZip.loadAsync(buffer);
        const entries = [];
        Object.keys(zip.files).forEach(path => {
            const file = zip.files[path];
            entries.push({
                path,
                dir: file.dir,
                size: file._data ? file._data.uncompressedSize || 0 : 0
            });
        });
        return entries;
    }
    if (type === 'tar') {
        return parseTar(buffer);
    }
    if (type === 'tar.gz') {
        const decompressed = await decompressGzip(buffer);
        return parseTar(decompressed);
    }
    throw new Error('不支持的压缩包格式');
}

function formatFileSize(bytes) {
    if (bytes === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return (bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0) + ' ' + units[i];
}

function buildArchiveTree(entries) {
    const root = { name: '', children: {}, isDir: true };
    entries.forEach(entry => {
        const path = entry.path.replace(/\\/g, '/');
        const parts = path.split('/').filter(Boolean);
        if (parts.length === 0) return;
        let current = root;
        parts.forEach((part, idx) => {
            const isLast = idx === parts.length - 1;
            const isDir = entry.dir || !isLast;
            if (!current.children[part]) {
                current.children[part] = {
                    name: part,
                    children: {},
                    isDir: isDir,
                    size: isDir ? 0 : entry.size
                };
            }
            current = current.children[part];
        });
    });

    function getIconClass(name, isDir) {
        if (isDir) return 'fas fa-folder';
        const ext = name.split('.').pop().toLowerCase();
        const iconMap = {
            'pdf': 'fas fa-file-pdf', 'doc': 'fas fa-file-word', 'docx': 'fas fa-file-word',
            'xls': 'fas fa-file-excel', 'xlsx': 'fas fa-file-excel', 'csv': 'fas fa-file-csv',
            'ppt': 'fas fa-file-powerpoint', 'pptx': 'fas fa-file-powerpoint',
            'zip': 'fas fa-file-archive', 'rar': 'fas fa-file-archive', '7z': 'fas fa-file-archive',
            'gz': 'fas fa-file-archive', 'tar': 'fas fa-file-archive',
            'jpg': 'fas fa-file-image', 'jpeg': 'fas fa-file-image', 'png': 'fas fa-file-image',
            'gif': 'fas fa-file-image', 'bmp': 'fas fa-file-image', 'svg': 'fas fa-file-image',
            'webp': 'fas fa-file-image', 'ico': 'fas fa-file-image',
            'mp4': 'fas fa-file-video', 'avi': 'fas fa-file-video', 'mkv': 'fas fa-file-video',
            'mov': 'fas fa-file-video', 'wmv': 'fas fa-file-video', 'webm': 'fas fa-file-video',
            'mp3': 'fas fa-file-audio', 'wav': 'fas fa-file-audio', 'flac': 'fas fa-file-audio',
            'ogg': 'fas fa-file-audio', 'm4a': 'fas fa-file-audio', 'aac': 'fas fa-file-audio',
            'js': 'fas fa-file-code', 'ts': 'fas fa-file-code', 'py': 'fas fa-file-code',
            'java': 'fas fa-file-code', 'c': 'fas fa-file-code', 'cpp': 'fas fa-file-code',
            'h': 'fas fa-file-code', 'go': 'fas fa-file-code', 'rs': 'fas fa-file-code',
            'html': 'fas fa-file-code', 'css': 'fas fa-file-code', 'json': 'fas fa-file-code',
            'xml': 'fas fa-file-code', 'sh': 'fas fa-file-code', 'bat': 'fas fa-file-code',
            'sql': 'fas fa-file-code',
            'txt': 'fas fa-file-alt', 'md': 'fas fa-file-alt', 'log': 'fas fa-file-alt',
            'rtf': 'fas fa-file-alt',
            'exe': 'fas fa-cog', 'dll': 'fas fa-cog', 'so': 'fas fa-cog', 'dylib': 'fas fa-cog',
        };
        return iconMap[ext] || 'fas fa-file';
    }

    function renderNode(node, parentEl, depth) {
        const keys = Object.keys(node.children).sort((a, b) => {
            const aDir = node.children[a].isDir;
            const bDir = node.children[b].isDir;
            if (aDir !== bDir) return aDir ? -1 : 1;
            return a.localeCompare(b);
        });

        keys.forEach(key => {
            const child = node.children[key];
            const item = document.createElement('div');
            item.className = 'zip-item';

            const row = document.createElement('div');
            row.className = 'zip-item-row';
            row.style.paddingLeft = (depth * 20 + 8) + 'px';

            const icon = document.createElement('i');
            icon.className = getIconClass(child.name, child.isDir);

            const name = document.createElement('span');
            name.className = 'zip-item-name';
            name.textContent = child.name;

            row.appendChild(icon);
            row.appendChild(name);

            if (!child.isDir && child.size) {
                const sizeSpan = document.createElement('span');
                sizeSpan.className = 'zip-item-size';
                sizeSpan.textContent = formatFileSize(child.size);
                row.appendChild(sizeSpan);
            }

            item.appendChild(row);

            if (child.isDir && Object.keys(child.children).length > 0) {
                const childContainer = document.createElement('div');
                childContainer.className = 'zip-item-children zip-item-collapsed';
                renderNode(child, childContainer, depth + 1);
                item.appendChild(childContainer);

                row.addEventListener('click', () => {
                    icon.className = childContainer.classList.contains('zip-item-collapsed')
                        ? 'fas fa-folder-open'
                        : getIconClass(child.name, child.isDir);
                    childContainer.classList.toggle('zip-item-collapsed');
                    row.classList.toggle('zip-folder-open');
                });
                row.classList.add('zip-folder-row');
            } else if (child.isDir) {
                row.classList.add('zip-folder-row');
                row.addEventListener('click', () => { });
            }

            parentEl.appendChild(item);
        });
    }

    const treeRoot = document.createElement('div');
    treeRoot.className = 'zip-tree-root';
    renderNode(root, treeRoot, 0);
    return treeRoot;
}
window.__previewFileImpl = previewFile;
window.previewFile = previewFile;
