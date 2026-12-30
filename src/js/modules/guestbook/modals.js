window.showRejectPrompt = function (options = {}) {
    const title = options.title || '驳回留言';
    const placeholder = options.placeholder || '请填写驳回原因（最多200字符）';
    const confirmText = options.confirmText || '驳回';
    const showPresets = options.showPresets !== undefined ? options.showPresets : true;
    return new Promise((resolve, reject) => {
        const modalOverlay = document.createElement('div');
        modalOverlay.className = 'confirmation-modal-overlay';
        const presetsHtml = showPresets ? REJECT_PRESETS.map((preset, index) =>
            `<button class="reject-preset-btn" data-index="${index}">${preset}</button>`
        ).join('') : '';
        const presetsContainerHtml = showPresets ? `
            <p>选择预设原因或自定义输入：</p>
            <div class="reject-presets">
                ${presetsHtml}
            </div>
        ` : '';
        modalOverlay.innerHTML = `
            <div class="confirmation-modal reject-modal">
                <h3><i class="fas fa-times-circle"></i> ${title}</h3>
                ${presetsContainerHtml}
                <div class="prompt-input-container">
                    <textarea id="reject-reason-input" placeholder="${placeholder}" rows="3" maxlength="200"></textarea>
                    <div class="char-counter"><span id="reject-char-count">0</span>/200</div>
                </div>
                <div class="confirmation-buttons">
                    <button class="confirm-btn-cancel">取消</button>
                    <button class="confirm-btn confirm-btn-danger">${confirmText}</button>
                </div>
            </div>
        `;
        document.body.appendChild(modalOverlay);
        const textarea = modalOverlay.querySelector('#reject-reason-input');
        const charCount = modalOverlay.querySelector('#reject-char-count');
        const presetBtns = modalOverlay.querySelectorAll('.reject-preset-btn');
        textarea.addEventListener('input', () => {
            charCount.textContent = textarea.value.length;
        });
        if (showPresets) {
            presetBtns.forEach(btn => {
                btn.addEventListener('click', () => {
                    const preset = REJECT_PRESETS[parseInt(btn.dataset.index)];
                    textarea.value = preset;
                    charCount.textContent = preset.length;
                    presetBtns.forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                });
            });
        }
        let closed = false;
        const closeModal = (value) => {
            if (closed) return;
            closed = true;
            if (window.AccessibleModal) {
                window.AccessibleModal.close(modalOverlay);
            }
            modalOverlay.classList.add('closing');
            let finalized = false;
            const finalize = () => {
                if (finalized) return;
                finalized = true;
                if (modalOverlay.parentNode) {
                    document.body.removeChild(modalOverlay);
                }
                if (value !== null) {
                    resolve(value);
                } else {
                    reject(new Error('User cancelled'));
                }
            };
            modalOverlay.addEventListener('animationend', finalize, { once: true });
            setTimeout(finalize, 400);
        };
        if (window.AccessibleModal) {
            window.AccessibleModal.open(modalOverlay, {
                onClose: () => closeModal(null),
                initialFocus: textarea
            });
        } else {
            textarea.focus();
        }
        modalOverlay.querySelector('.confirm-btn').addEventListener('click', () => closeModal(textarea.value));
        modalOverlay.querySelector('.confirm-btn-cancel').addEventListener('click', () => closeModal(null));
        modalOverlay.addEventListener('mousedown', (e) => {
            if (e.target === modalOverlay) {
                closeModal(null);
            }
        });
    });
}
async function showResolvePrompt() {
    return new Promise((resolve, reject) => {
        const modalOverlay = document.createElement('div');
        modalOverlay.className = 'confirmation-modal-overlay';
        let selectedPaths = [];
        const updatePathBtnLabel = () => {
            const btn = modalOverlay.querySelector('#resolve-path-btn .selected-path');
            if (!btn) return;
            if (selectedPaths.length === 0) {
                btn.textContent = '点击选择目录';
            } else if (selectedPaths.length === 1) {
                btn.textContent = selectedPaths[0];
            } else {
                btn.textContent = `已选 ${selectedPaths.length} 个目录`;
            }
        };
        const togglePath = (path) => {
            const idx = selectedPaths.indexOf(path);
            if (idx >= 0) {
                selectedPaths.splice(idx, 1);
            } else {
                selectedPaths.push(path);
            }
            updatePathBtnLabel();
        };
        const pathSelectorHtml = `
            <div class="resolve-path-selector">
                <label class="resolve-label"><i class="fas fa-folder-open"></i> 资源目录（可多选）</label>
                <div class="path-dropdown-wrapper">
                    <button type="button" id="resolve-path-btn" class="path-dropdown-btn">
                        <span class="selected-path">点击选择目录</span>
                        <i class="fas fa-chevron-down"></i>
                    </button>
                    <div id="resolve-path-dropdown" class="path-dropdown-menu">
                        <div class="path-dropdown-header">
                            <span>选择资源目录（可多选）</span>
                            <div class="path-dropdown-header-actions">
                                <button type="button" id="clear-path-btn" class="clear-path-btn" title="清空已选目录"><i class="fas fa-trash-can"></i><span>清空</span></button>
                                <button type="button" id="done-path-btn" class="done-path-btn">完成</button>
                            </div>
                        </div>
                        <div class="path-search-wrapper">
                            <input type="text" id="resolve-path-search" class="path-search-input" placeholder="搜索目录...">
                        </div>
                        <div id="resolve-path-tree-container" class="path-tree-container">
                            ${renderPrismLoaderMarkup({ icon: 'fas fa-folder-tree', text: '正在加载目录树', size: 'inline' })}
                        </div>
                    </div>
                </div>
            </div>
        `;
        modalOverlay.innerHTML = `
            <div class="confirmation-modal resolve-modal">
                <h3><i class="fas fa-check-circle" style="color: var(--success);"></i> 标记为已解决</h3>
                <p>可选填写资源目录和备注信息</p>
                ${pathSelectorHtml}
                <div class="prompt-input-container">
                    <label class="resolve-label"><i class="fas fa-comment"></i> 备注（可选）</label>
                    <textarea id="resolve-note-input" placeholder="如：这是去年的资料、祝考试顺利等" rows="2"></textarea>
                </div>
                <div class="confirmation-buttons">
                    <button class="confirm-btn-cancel">取消</button>
                    <button class="confirm-btn confirm-btn-primary">确认解决</button>
                </div>
            </div>
        `;
        document.body.appendChild(modalOverlay);
        const noteInput = modalOverlay.querySelector('#resolve-note-input');
        const pathBtn = modalOverlay.querySelector('#resolve-path-btn');
        const pathDropdown = modalOverlay.querySelector('#resolve-path-dropdown');
        const pathTreeContainer = modalOverlay.querySelector('#resolve-path-tree-container');
        const clearPathBtn = modalOverlay.querySelector('#clear-path-btn');
        const donePathBtn = modalOverlay.querySelector('#done-path-btn');
        const searchInput = modalOverlay.querySelector('#resolve-path-search');
        const isMobileViewport = () => window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;
        const syncDropdownViewportHeight = () => {
            if (!pathDropdown) return;
            if (isMobileViewport() && pathDropdown.classList.contains('open') && window.visualViewport) {
                pathDropdown.style.maxHeight = `${Math.floor(window.visualViewport.height * 0.7)}px`;
            } else {
                pathDropdown.style.maxHeight = '';
            }
        };
        const closePathDropdown = () => {
            pathDropdown?.classList.remove('open');
            pathBtn?.classList.remove('open');
            if (pathDropdown) pathDropdown.style.maxHeight = '';
        };
        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', syncDropdownViewportHeight);
        }
        let resolveTree = null;
         (async () => {
             const token = localStorage.getItem('authToken');
             try {
                 const result = await fetchCached(`${API_ENDPOINTS.files}?action=listAllDirs`, 'listAllDirs', 3600000, {
                     headers: { 'Authorization': `Bearer ${token}` }
                 });
                 if (result.success && result.directories) {
                     const directories = result.directories.map(d => d.endsWith('/') ? d.slice(0, -1) : d);
                     if (directories.length > 0 && pathTreeContainer) {
                         resolveTree = new LazyFolderTree({
                             container: pathTreeContainer,
                             rootLabel: '根目录',
                             rootIconClass: 'fas fa-home path-folder-icon',
                             folderIconClass: 'fas fa-folder path-folder-icon',
                             toggleClassName: 'path-toggle-icon',
                             nameClassName: 'path-folder-name',
                             nodeClassName: 'path-tree-node',
                             itemClassName: 'path-tree-item',
                             listClassName: 'path-tree-list',
                             useTransformToggle: true,
                             selectionMode: true,
                             onSelect: function(nodeContent, path, e) {
                                 togglePath(path);
                                 if (selectedPaths.includes(path)) {
                                     nodeContent.classList.add('selected');
                                 } else {
                                     nodeContent.classList.remove('selected');
                                 }
                             }
                         });
                         resolveTree.render(directories);
                     }
                 }
             } catch (e) {
                 console.warn('获取目录列表失败:', e);
             }
            if (!resolveTree && pathTreeContainer) {
                pathTreeContainer.innerHTML = '<div class="path-tree-empty" style="padding:8px;color:var(--text-secondary);">暂无目录</div>';
            }
        })();
        if (searchInput) {
            searchInput.addEventListener('click', (e) => e.stopPropagation());
            searchInput.addEventListener('input', (e) => {
                if (typeof filterTreeByKeyword === 'function') {
                    if (resolveTree) resolveTree.ensureAllRendered();
                    filterTreeByKeyword(pathTreeContainer, e.target.value, {
                        nodeSelector: '.path-tree-node',
                        itemSelector: '.path-tree-item',
                        nameSelector: '.path-folder-name',
                        listSelector: '.path-tree-list',
                        toggleSelector: '.path-toggle-icon',
                        useTransform: true
                    });
                }
            });
        }
        if (clearPathBtn) {
            clearPathBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                selectedPaths = [];
                updatePathBtnLabel();
                pathTreeContainer?.querySelectorAll('.path-tree-item').forEach(item => {
                    item.classList.remove('selected');
                });
            });
        }
        if (donePathBtn) {
            donePathBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                closePathDropdown();
            });
        }
        if (pathBtn && pathDropdown) {
            pathBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const willOpen = !pathDropdown.classList.contains('open');
                pathDropdown.classList.toggle('open', willOpen);
                pathBtn.classList.toggle('open', willOpen);
                if (willOpen) {
                    if (isMobileViewport()) {
                        if (document.activeElement && typeof document.activeElement.blur === 'function') {
                            document.activeElement.blur();
                        }
                        syncDropdownViewportHeight();
                    } else if (searchInput) {
                        setTimeout(() => searchInput.focus(), 100);
                    }
                } else {
                    syncDropdownViewportHeight();
                }
            });
        }
        let closed = false;
        const closeModal = (value) => {
            if (closed) return;
            closed = true;
            if (window.AccessibleModal) {
                window.AccessibleModal.close(modalOverlay);
            }
            if (window.visualViewport) {
                window.visualViewport.removeEventListener('resize', syncDropdownViewportHeight);
            }
            modalOverlay.classList.add('closing');
            let finalized = false;
            const finalize = () => {
                if (finalized) return;
                finalized = true;
                if (modalOverlay.parentNode) {
                    document.body.removeChild(modalOverlay);
                }
                if (value !== null) {
                    resolve(value);
                } else {
                    reject(new Error('User cancelled'));
                }
            };
            modalOverlay.addEventListener('animationend', finalize, { once: true });
            setTimeout(finalize, 400);
        };
        if (window.AccessibleModal) {
            window.AccessibleModal.open(modalOverlay, {
                onClose: () => {
                    if (pathDropdown?.classList.contains('open')) {
                        closePathDropdown();
                        pathBtn?.focus();
                        return;
                    }
                    closeModal(null);
                },
                initialFocus: isMobileViewport() ? null : noteInput
            });
        } else if (!isMobileViewport()) {
            noteInput.focus();
        }
        modalOverlay.querySelector('.confirm-btn').addEventListener('click', () => {
            const paths = selectedPaths.map(p => p.trim()).filter(p => p);
            const dedupPaths = [...new Set(paths)];
            const note = noteInput.value.trim();
            if (dedupPaths.length > 0 || note) {
                closeModal(JSON.stringify({ paths: dedupPaths, note: note || null }));
            } else {
                closeModal('');
            }
        });
        modalOverlay.querySelector('.confirm-btn-cancel').addEventListener('click', () => closeModal(null));
        modalOverlay.addEventListener('mousedown', (e) => {
            if (e.target === modalOverlay && !pathDropdown?.classList.contains('open')) {
                closeModal(null);
            }
        });
        modalOverlay.addEventListener('click', (e) => {
            if (pathDropdown?.classList.contains('open') && !pathDropdown.contains(e.target) && !pathBtn?.contains(e.target)) {
                closePathDropdown();
            }
        });
    });
}
window.editGuestbook = async function (id, encodedContent = '') {
    if (isGbActionPending(id, 'edit')) return;
    let decoded = '';
    try {
        decoded = decodeURIComponent(atob(encodedContent));
    } catch (e) {
        decoded = encodedContent;
    }
    let newContent = '';
    try {
        if (typeof showPrompt === 'function') {
            newContent = await showPrompt({ title: '编辑留言', message: '修改留言内容：', initialValue: decoded, placeholder: '请输入留言内容', useTextarea: true, rows: 5 });
        } else {
            newContent = prompt('编辑留言：', decoded);
        }
    } catch (e) {
        return;
    }
    if (newContent === null) return;
    newContent = newContent.trim();
    if (!newContent) {
        showNotification('内容不能为空', 'warning');
        return;
    }
    if (newContent.length > 500) {
        showNotification('内容过长（最多500字符）', 'warning');
        return;
    }
    setGbActionPending(id, 'edit');
    try {
        const token = localStorage.getItem('authToken');
        const response = await fetch(GUESTBOOK_API_URL, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ id, action: 'edit', content: newContent })
        });
        if (response.ok) {
            showNotification('编辑成功', 'success');
            const isAdmin = isGuestbookAdmin(window.currentUser);
            const updates = {
                content: newContent,
                status: 'unresolved',
                reject_reason: null,
                is_hidden: isAdmin ? 0 : 1
            };
            if (!isAdmin) updates.ai_handled = 0;
            updateGuestbookCache(id, updates);
        } else {
            const data = await response.json();
            showNotification(data.error || '编辑失败', 'error');
        }
    } catch (error) {
        console.error('Edit guestbook error:', error);
        showNotification('编辑出错', 'error');
    } finally {
        clearGbActionPending(id, 'edit');
    }
};
