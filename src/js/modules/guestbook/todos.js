const TODOS_API_URL = API_ENDPOINTS.todos;
const TODOS_RENDER_CHUNK = 8;
let todosModal = null;
let todosNextCursor = null;
let todosHasMore = false;
let todosCurrentStatus = 'pending';
let todosCurrentSort = 'hot';
let todosLoadingMore = false;
let todosData = [];
let todosDuplicateGroups = [];
let todosDismissedDupKeys = new Set();
let todosDupSelections = new Map();
let todosDupCollapsed = false;
let todosDupBodyAnimToken = 0;
let todosRenderQueue = null;
let todosRenderToken = 0;

function isGuestbookAdmin(user) {
    return user && (user.role === 'admin' || user.role === 'super_admin');
}

async function fetchTodos(status = 'pending', cursor = null, sort = 'hot') {
    const token = localStorage.getItem('authToken');
    if (!token) return { todos: [], nextCursor: null, hasMore: false, stats: null };
    try {
        let url = `${TODOS_API_URL}?status=${status}&sort=${sort}&limit=20`;
        if (cursor) {
            if (sort === 'hot' && status !== 'resolved') {
                url += `&offset=${encodeURIComponent(cursor)}`;
            } else {
                url += `&cursor=${encodeURIComponent(cursor)}`;
            }
        }
        const response = await fetch(url, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!response.ok) return { todos: [], nextCursor: null, hasMore: false, stats: null };
        const data = await response.json();
        return {
            todos: data.todos || [],
            nextCursor: data.nextCursor || null,
            hasMore: data.hasMore || false,
            stats: data.stats || null
        };
    } catch (e) {
        console.error('获取待办列表失败:', e);
        return { todos: [], nextCursor: null, hasMore: false, stats: null };
    }
}

async function fetchDuplicateTodoGroups() {
    const token = localStorage.getItem('authToken');
    if (!token) return [];
    try {
        const res = await fetch(`${TODOS_API_URL}?action=suggest_duplicates`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!res.ok) return [];
        const data = await res.json();
        return Array.isArray(data.groups) ? data.groups : [];
    } catch {
        return [];
    }
}

function getDupGroupKey(group) {
    return (group.items || []).map(i => i.id).sort((a, b) => a - b).join('-');
}

window.showTodosModal = async function () {
    if (!isGuestbookAdmin(window.currentUser)) return;
    if (todosModal) {
        closeAuthModal(todosModal);
    }
    const modal = document.createElement('div');
    modal.className = 'auth-modal';
    modal.id = 'todos-modal';
    todosModal = modal;
    todosCurrentSort = 'hot';
    todosDismissedDupKeys = new Set();
    todosDupSelections = new Map();
    todosDupCollapsed = window.innerWidth <= 768;
    modal.innerHTML = `
        <div class="auth-box" style="max-width:760px;">
            <div class="admin-modal-header">
                <h2 class="auth-title"><i class="fas fa-tasks u-margin-right-small"></i>待办事项</h2>
                <div class="admin-logs-toolbar">
                    <div class="custom-select-container" id="todo-status-dropdown">
                        <button class="custom-select-trigger secondary-btn" type="button">
                            <span class="selected-text">待处理</span>
                            <i class="fas fa-chevron-down"></i>
                        </button>
                        <div class="custom-select-options dropdown-menu">
                            <div class="dropdown-item selected" data-value="pending">待处理</div>
                            <div class="dropdown-item" data-value="archived">已归档</div>
                            <div class="dropdown-item" data-value="resolved">已解决</div>
                            <div class="dropdown-item" data-value="all">全部</div>
                        </div>
                        <input type="hidden" id="todo-status-filter" value="pending">
                    </div>
                    <div class="todo-sort-toggle" role="group" aria-label="排序方式">
                        <button type="button" class="todo-sort-btn active" data-sort="hot" title="按求资源人数与活跃度排序">热度</button>
                        <button type="button" class="todo-sort-btn" data-sort="time" title="按创建时间倒序">最新</button>
                    </div>
                    <button type="button" id="todo-organize-btn" class="todo-organize-btn" title="自动清理孤儿与过期待办、扫描库中已有资源并触发 AI 复检销账">
                        <i class="fas fa-magic"></i><span>智能整理</span>
                    </button>
                    <button id="todo-refresh-btn" class="admin-log-refresh-btn" title="刷新"><i class="fas fa-sync-alt"></i></button>
                </div>
                <button id="close-todos-modal" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button>
            </div>
            <div id="todos-dup-container" style="display:none;"></div>
            <div id="todos-content" class="admin-scrollable-container">
                ${renderPrismLoaderMarkup({ icon: 'fas fa-list-check', text: '正在同步待办清单', ghostRows: 2 })}
            </div>
            <div id="todos-pagination" class="pagination-controls" style="margin-top:0.8rem;"></div>
        </div>
    `;
    document.body.appendChild(modal);
    const closeTodosModal = () => {
        closeAuthModal(modal);
        if (todosModal === modal) todosModal = null;
    };
    modal.querySelector('#close-todos-modal').addEventListener('click', closeTodosModal);
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closeTodosModal });
    }

    const contentEl = modal.querySelector('#todos-content');
    contentEl.addEventListener('click', (e) => {
        const resolveBtn = e.target.closest('.todo-resolve-btn');
        if (resolveBtn) {
            resolveTodoFromModal(parseInt(resolveBtn.dataset.todoId), modal);
            return;
        }
        const archiveBtn = e.target.closest('.todo-archive-btn');
        if (archiveBtn) {
            archiveTodoFromModal(parseInt(archiveBtn.dataset.todoId), modal);
            return;
        }
        const deleteBtn = e.target.closest('.todo-delete-btn');
        if (deleteBtn) {
            deleteTodoFromModal(parseInt(deleteBtn.dataset.todoId), modal);
            return;
        }
        const reopenBtn = e.target.closest('.todo-reopen-btn');
        if (reopenBtn) {
            reopenTodoFromModal(parseInt(reopenBtn.dataset.todoId), modal);
        }
    });

    const dupContainer = modal.querySelector('#todos-dup-container');
    dupContainer.addEventListener('change', (e) => {
        const checkbox = e.target.closest('.todo-dup-check');
        if (!checkbox) return;
        const groupEl = checkbox.closest('.todo-dup-group');
        const groupKey = groupEl?.dataset.groupKey;
        const itemId = parseInt(checkbox.value);
        if (!groupKey || !itemId) return;
        const state = ensureDupGroupState(groupKey);
        if (!state) return;
        if (checkbox.checked) {
            state.selectedIds.add(itemId);
            if (!state.selectedIds.has(state.targetId)) state.targetId = itemId;
        } else {
            state.selectedIds.delete(itemId);
            if (state.targetId === itemId) {
                state.targetId = [...state.selectedIds][0] || null;
            }
        }
        syncDupGroupDom(groupEl, state);
    });
    dupContainer.addEventListener('click', (e) => {
        const toggleBtn = e.target.closest('.todo-dup-header-btn');
        if (toggleBtn) {
            todosDupCollapsed = !todosDupCollapsed;
            toggleBtn.setAttribute('aria-expanded', String(!todosDupCollapsed));
            const panel = dupContainer.querySelector('.todo-dup-panel');
            const body = panel?.querySelector('.todo-dup-body');
            if (panel) {
                const token = ++todosDupBodyAnimToken;
                const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
                if (!body || prefersReduced) {
                    panel.classList.toggle('is-collapsed', todosDupCollapsed);
                    body?.classList.remove('is-entering', 'is-collapsing');
                } else if (todosDupCollapsed) {
                    body.classList.remove('is-entering');
                    body.classList.add('is-collapsing');
                    panel.classList.add('is-collapsed');
                    let doneFlag = false;
                    const finishCollapse = () => {
                        if (doneFlag) return;
                        doneFlag = true;
                        body.removeEventListener('transitionend', onCollapseEnd);
                        if (token === todosDupBodyAnimToken) {
                            body.classList.remove('is-collapsing');
                        }
                    };
                    const onCollapseEnd = (ev) => {
                        if (ev.target === body && ev.propertyName === 'opacity') {
                            finishCollapse();
                        }
                    };
                    body.addEventListener('transitionend', onCollapseEnd);
                    setTimeout(finishCollapse, 240);
                } else {
                    body.classList.remove('is-collapsing');
                    body.classList.add('is-entering');
                    panel.classList.remove('is-collapsed');
                    requestAnimationFrame(() => {
                        requestAnimationFrame(() => {
                            if (token === todosDupBodyAnimToken && !todosDupCollapsed) {
                                body.classList.remove('is-entering');
                            }
                        });
                    });
                }
            }
            return;
        }
        const primaryBtn = e.target.closest('.todo-dup-primary-btn');
        if (primaryBtn) {
            e.preventDefault();
            e.stopPropagation();
            const groupEl = primaryBtn.closest('.todo-dup-group');
            const groupKey = groupEl?.dataset.groupKey;
            const itemId = parseInt(primaryBtn.dataset.itemId);
            if (!groupKey || !itemId) return;
            const state = ensureDupGroupState(groupKey);
            if (!state) return;
            state.selectedIds.add(itemId);
            state.targetId = itemId;
            syncDupGroupDom(groupEl, state);
            return;
        }
        const mergeBtn = e.target.closest('.todo-dup-merge-btn');
        if (mergeBtn) {
            const groupEl = mergeBtn.closest('.todo-dup-group');
            const groupKey = groupEl?.dataset.groupKey;
            mergeDuplicateGroup(groupKey, groupEl, modal, mergeBtn);
            return;
        }
        const ignoreBtn = e.target.closest('.todo-dup-ignore-btn');
        if (ignoreBtn) {
            const groupEl = ignoreBtn.closest('.todo-dup-group');
            const key = ignoreBtn.dataset.groupKey;
            if (!key) return;
            animateRemoveDupGroup(groupEl, modal, () => {
                todosDismissedDupKeys.add(key);
                todosDupSelections.delete(key);
            });
        }
    });

    modal.querySelectorAll('.todo-sort-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const nextSort = btn.dataset.sort;
            if (nextSort === todosCurrentSort) return;
            todosCurrentSort = nextSort;
            modal.querySelectorAll('.todo-sort-btn').forEach(b => b.classList.toggle('active', b.dataset.sort === nextSort));
            loadTodosIntoModal(modal, true);
        });
    });

    modal.querySelector('#todo-organize-btn').addEventListener('click', () => runAiOrganizeTodos(modal));

    const dropdown = modal.querySelector('#todo-status-dropdown');
    const trigger = dropdown.querySelector('.custom-select-trigger');
    const optionsMenu = dropdown.querySelector('.custom-select-options');
    const hiddenInput = dropdown.querySelector('#todo-status-filter');
    const items = dropdown.querySelectorAll('.dropdown-item');
    const arrow = trigger.querySelector('.fa-chevron-down');

    trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = optionsMenu.classList.contains('show');
        document.querySelectorAll('.dropdown-menu.show').forEach(m => {
            if (m !== optionsMenu) m.classList.remove('show');
        });
        document.querySelectorAll('.custom-select-trigger.active').forEach(t => {
            if (t !== trigger) t.classList.remove('active');
        });
        if (!isOpen) {
            const rect = trigger.getBoundingClientRect();
            optionsMenu.style.position = 'fixed';
            optionsMenu.style.top = (rect.bottom + 4) + 'px';
            optionsMenu.style.left = rect.left + 'px';
            optionsMenu.style.width = rect.width + 'px';
            optionsMenu.style.zIndex = '10001';
            requestAnimationFrame(() => optionsMenu.classList.add('show'));
            arrow.style.transform = 'rotate(180deg)';
            trigger.classList.add('active');
        } else {
            optionsMenu.classList.remove('show');
            arrow.style.transform = 'rotate(0deg)';
            trigger.classList.remove('active');
        }
    });
    items.forEach(item => {
        item.addEventListener('click', (e) => {
            e.stopPropagation();
            const value = item.dataset.value;
            const text = item.textContent;
            hiddenInput.value = value;
            trigger.querySelector('.selected-text').textContent = text;
            items.forEach(i => i.classList.toggle('selected', i.dataset.value === value));
            optionsMenu.classList.remove('show');
            arrow.style.transform = 'rotate(0deg)';
            trigger.classList.remove('active');
            loadTodosIntoModal(modal, true);
        });
    });
    const onOutsideClick = (e) => {
        if (!modal.isConnected) {
            document.removeEventListener('click', onOutsideClick);
            return;
        }
        if (!dropdown.contains(e.target) && !optionsMenu.contains(e.target)) {
            optionsMenu.classList.remove('show');
            if (arrow) arrow.style.transform = 'rotate(0deg)';
            trigger.classList.remove('active');
        }
    };
    document.addEventListener('click', onOutsideClick);

    modal.querySelector('#todo-refresh-btn').addEventListener('click', () => {
        loadTodosIntoModal(modal, true);
        refreshDuplicateSuggestions(modal);
    });

    loadTodosIntoModal(modal, true);
    refreshDuplicateSuggestions(modal);
};

function ensureDupGroupState(groupKey) {
    const group = todosDuplicateGroups.find(g => getDupGroupKey(g) === groupKey);
    if (!group) return null;
    if (!todosDupSelections.has(groupKey)) {
        const selectedIds = new Set((group.items || []).map(i => i.id));
        todosDupSelections.set(groupKey, {
            selectedIds,
            targetId: group.suggestedTargetId || (group.items?.[0]?.id ?? null)
        });
    }
    return todosDupSelections.get(groupKey);
}

function syncDupGroupDom(groupEl, state) {
    if (!groupEl || !state) return;
    groupEl.querySelectorAll('.todo-dup-choice').forEach(label => {
        const itemId = parseInt(label.dataset.itemId);
        const isSelected = state.selectedIds.has(itemId);
        const isTarget = isSelected && state.targetId === itemId;
        label.classList.toggle('is-selected', isSelected);
        label.classList.toggle('is-target', isTarget);
        const cb = label.querySelector('.todo-dup-check');
        if (cb) cb.checked = isSelected;
        const pBtn = label.querySelector('.todo-dup-primary-btn');
        if (pBtn) {
            pBtn.classList.toggle('active', isTarget);
            pBtn.textContent = isTarget ? '主' : '设主';
            pBtn.title = isTarget ? '合并后保留此名称' : '点击设为合并后保留的主名称';
        }
    });
    const mergeBtn = groupEl.querySelector('.todo-dup-merge-btn');
    if (mergeBtn) {
        const count = state.selectedIds.size;
        mergeBtn.disabled = count < 2 || !state.targetId;
        mergeBtn.textContent = count >= 2 ? `合并选中项 (${count})` : '至少选 2 项';
    }
}

function buildDupGroupHtml(g, key) {
    const state = ensureDupGroupState(key);
    const count = state.selectedIds.size;
    const choices = g.items.map(item => {
        const isSelected = state.selectedIds.has(item.id);
        const isTarget = isSelected && state.targetId === item.id;
        return `
        <label class="todo-dup-choice${isSelected ? ' is-selected' : ''}${isTarget ? ' is-target' : ''}" data-item-id="${item.id}">
            <input type="checkbox" class="request-checkbox todo-dup-check" value="${item.id}" ${isSelected ? 'checked' : ''}>
            <span class="todo-dup-label-text">${escapeHtml(item.category)} (${item.guestbook_count})</span>
            <button type="button" class="todo-dup-primary-btn${isTarget ? ' active' : ''}" data-item-id="${item.id}" title="${isTarget ? '合并后保留此名称' : '点击设为合并后保留的主名称'}">${isTarget ? '主' : '设主'}</button>
        </label>
    `;
    }).join('');
    return `
        <div class="todo-dup-group" data-group-key="${key}">
            <div class="todo-dup-group-inner">
                <div class="todo-dup-items">${choices}</div>
                <div class="todo-dup-actions">
                    <button type="button" class="primary-btn small todo-dup-merge-btn" ${count < 2 || !state.targetId ? 'disabled' : ''}>${count >= 2 ? `合并选中项 (${count})` : '至少选 2 项'}</button>
                    <button type="button" class="secondary-btn small todo-dup-ignore-btn" data-group-key="${key}">忽略</button>
                </div>
            </div>
        </div>
    `;
}

function getDupVisibleItems(modal) {
    const statusFilter = modal?.querySelector('#todo-status-filter')?.value || 'pending';
    if (statusFilter !== 'pending' && statusFilter !== 'all') return [];
    return todosDuplicateGroups
        .map(g => ({ g, key: getDupGroupKey(g) }))
        .filter(x => !todosDismissedDupKeys.has(x.key));
}

function getDupRenderedSig(visible) {
    return `${visible.length}:${visible.slice(0, 5).map(x => x.key).join('|')}`;
}

function finishRemoveDupContainer(container, wrapper) {
    if (!container || !wrapper || container.querySelector('.todo-dup-wrapper') !== wrapper) return;
    todosDupBodyAnimToken++;
    container.classList.remove('is-removing');
    container.style.display = 'none';
    container.innerHTML = '';
}

function dismissDuplicatePanel(container, wrapper, onAfter) {
    if (!container) {
        onAfter?.();
        return;
    }
    if (!wrapper) {
        todosDupBodyAnimToken++;
        container.classList.remove('is-removing');
        container.style.display = 'none';
        container.innerHTML = '';
        onAfter?.();
        return;
    }
    if (wrapper.classList.contains('is-removing')) {
        if (onAfter) setTimeout(onAfter, 280);
        return;
    }

    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
        finishRemoveDupContainer(container, wrapper);
        onAfter?.();
        return;
    }

    wrapper.classList.remove('is-entering');
    container.classList.add('is-removing');
    wrapper.classList.add('is-removing');

    let finished = false;
    const done = () => {
        if (finished) return;
        finished = true;
        wrapper.removeEventListener('transitionend', onEnd);
        finishRemoveDupContainer(container, wrapper);
        onAfter?.();
    };
    const onEnd = (e) => {
        if (e.target === wrapper && e.propertyName === 'opacity') {
            done();
        }
    };
    wrapper.addEventListener('transitionend', onEnd);
    setTimeout(done, 280);
}

function animateRemoveDupGroup(groupEl, modal, onCommit, onAfter) {
    if (!groupEl) {
        onCommit();
        renderDuplicatePanel(modal);
        onAfter?.();
        return;
    }
    if (groupEl.dataset.removing === '1') return;
    groupEl.dataset.removing = '1';

    onCommit();

    const container = modal.querySelector('#todos-dup-container');
    if (!container) {
        onAfter?.();
        return;
    }
    const wrapper = container.querySelector('.todo-dup-wrapper');
    const visible = getDupVisibleItems(modal);
    const remainingCount = visible.length;
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (remainingCount === 0) {
        dismissDuplicatePanel(container, wrapper, onAfter);
        return;
    }

    if (wrapper) {
        wrapper.dataset.renderedSig = getDupRenderedSig(visible);
    }

    const titleSpan = container.querySelector('.todo-dup-title-text');
    if (titleSpan) {
        titleSpan.textContent = `发现 ${remainingCount} 组疑似重复待办${remainingCount > 5 ? '（前 5 组）' : ''}`;
    }

    groupEl.classList.add('is-removing');
    let groupFinished = false;
    const finishGroup = () => {
        if (groupFinished) return;
        groupFinished = true;
        groupEl.removeEventListener('transitionend', onGroupEnd);
        if (!groupEl.isConnected || (wrapper && wrapper.classList.contains('is-removing'))) {
            onAfter?.();
            return;
        }
        groupEl.remove();

        const bodyInner = container.querySelector('.todo-dup-body-inner');
        if (bodyInner) {
            const currentVisible = getDupVisibleItems(modal);
            if (wrapper) {
                wrapper.dataset.renderedSig = getDupRenderedSig(currentVisible);
            }
            const renderedKeys = new Set(
                [...bodyInner.querySelectorAll('.todo-dup-group')].map(el => el.dataset.groupKey)
            );
            const needCount = Math.min(5, currentVisible.length) - renderedKeys.size;
            if (needCount > 0) {
                const nextItems = currentVisible.filter(x => !renderedKeys.has(x.key)).slice(0, needCount);
                for (const { g, key } of nextItems) {
                    const wrap = document.createElement('div');
                    wrap.innerHTML = buildDupGroupHtml(g, key);
                    const newEl = wrap.firstElementChild;
                    if (!newEl) continue;
                    newEl.classList.add('is-entering');
                    bodyInner.appendChild(newEl);
                    requestAnimationFrame(() => {
                        requestAnimationFrame(() => newEl.classList.remove('is-entering'));
                    });
                }
            }
        }
        onAfter?.();
    };
    const onGroupEnd = (e) => {
        if (e.target === groupEl && e.propertyName === 'opacity') {
            finishGroup();
        }
    };
    if (prefersReduced) {
        finishGroup();
    } else {
        groupEl.addEventListener('transitionend', onGroupEnd);
        setTimeout(finishGroup, 240);
    }
}

async function refreshDuplicateSuggestions(modal) {
    if (!modal || !modal.isConnected) return;
    todosDuplicateGroups = await fetchDuplicateTodoGroups();
    renderDuplicatePanel(modal);
}

function buildDupPanelInnerHtml(visible) {
    const groupsHtml = visible.slice(0, 5).map(({ g, key }) => buildDupGroupHtml(g, key)).join('');
    return `
        <div class="todo-dup-panel${todosDupCollapsed ? ' is-collapsed' : ''}">
            <div class="todo-dup-header">
                <button type="button" class="todo-dup-header-btn" aria-expanded="${!todosDupCollapsed}">
                    <i class="fas fa-compress-arrows-alt"></i>
                    <span class="todo-dup-title-text">发现 ${visible.length} 组疑似重复待办${visible.length > 5 ? '（前 5 组）' : ''}</span>
                    <i class="fas fa-chevron-down todo-dup-toggle-icon"></i>
                </button>
            </div>
            <div class="todo-dup-body">
                <div class="todo-dup-body-inner">
                    ${groupsHtml}
                </div>
            </div>
        </div>
    `;
}

function renderDuplicatePanel(modal) {
    const container = modal.querySelector('#todos-dup-container');
    if (!container) return;
    const visible = getDupVisibleItems(modal);
    const existingWrapper = container.querySelector('.todo-dup-wrapper');

    if (visible.length === 0) {
        if (existingWrapper && container.style.display !== 'none') {
            dismissDuplicatePanel(container, existingWrapper);
        } else {
            todosDupBodyAnimToken++;
            container.classList.remove('is-removing');
            container.style.display = 'none';
            container.innerHTML = '';
        }
        return;
    }

    const nextSig = getDupRenderedSig(visible);
    const isVisibleAndActive = existingWrapper && !existingWrapper.classList.contains('is-removing') && container.style.display !== 'none';

    if (isVisibleAndActive) {
        if (existingWrapper.dataset.renderedSig === nextSig) {
            return;
        }
        const wrapperInner = existingWrapper.querySelector('.todo-dup-wrapper-inner');
        if (wrapperInner) {
            todosDupBodyAnimToken++;
            existingWrapper.dataset.renderedSig = nextSig;
            wrapperInner.innerHTML = buildDupPanelInnerHtml(visible);
            return;
        }
    }

    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    todosDupBodyAnimToken++;
    container.classList.remove('is-removing');
    container.style.display = 'block';
    container.innerHTML = `
        <div class="todo-dup-wrapper${prefersReduced ? '' : ' is-entering'}" data-rendered-sig="${nextSig}">
            <div class="todo-dup-wrapper-inner">
                ${buildDupPanelInnerHtml(visible)}
            </div>
        </div>
    `;

    if (prefersReduced) {
        return;
    }

    const wrapper = container.querySelector('.todo-dup-wrapper');
    if (!wrapper) return;

    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            if (container.querySelector('.todo-dup-wrapper') !== wrapper || wrapper.classList.contains('is-removing')) {
                return;
            }
            wrapper.classList.remove('is-entering');
        });
    });
}

async function mergeDuplicateGroup(groupKey, groupEl, modal, btn) {
    const group = todosDuplicateGroups.find(g => getDupGroupKey(g) === groupKey);
    const state = ensureDupGroupState(groupKey);
    if (!group || !state) return;
    const selectedArr = [...state.selectedIds];
    if (selectedArr.length < 2) {
        showNotification('请至少勾选 2 项进行合并', 'warning');
        return;
    }
    const targetId = state.selectedIds.has(state.targetId) ? state.targetId : selectedArr[0];
    const sourceIds = selectedArr.filter(id => id !== targetId);
    if (sourceIds.length === 0) return;
    if (btn) { btn.disabled = true; btn.style.opacity = '0.6'; }
    try {
        const token = localStorage.getItem('authToken');
        const res = await fetch(TODOS_API_URL, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ id: targetId, action: 'merge', source_ids: sourceIds })
        });
        const data = await res.json();
        if (res.ok) {
            showNotification(`已合并 ${data.mergedCount || sourceIds.length} 条重复待办`, 'success');
            animateRemoveDupGroup(groupEl, modal, () => {
                todosDupSelections.delete(groupKey);
                todosDuplicateGroups = todosDuplicateGroups.filter(g => getDupGroupKey(g) !== groupKey);
            }, () => {
                if (modal.isConnected) loadTodosIntoModal(modal, true, true);
            });
        } else {
            showNotification(data.error || '合并失败', 'error');
        }
    } catch (e) {
        console.error('合并待办失败:', e);
        showNotification('合并出错', 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.style.opacity = ''; }
    }
}

async function runAiOrganizeTodos(modal) {
    const btn = modal.querySelector('#todo-organize-btn');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>整理中</span>';
    }
    try {
        const token = localStorage.getItem('authToken');
        const res = await fetch(TODOS_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ action: 'ai_organize' })
        });
        const data = await res.json();
        if (res.ok) {
            const parts = [];
            if (data.orphans_removed > 0) parts.push(`清理孤儿 ${data.orphans_removed} 条`);
            if (data.archived_count > 0) parts.push(`归档过期 ${data.archived_count} 条`);
            if (data.queued_messages > 0) parts.push(`入队 AI 复检 ${data.queued_messages} 条留言`);
            const dupCount = Array.isArray(data.duplicate_groups) ? data.duplicate_groups.length : 0;
            if (dupCount > 0) parts.push(`发现 ${dupCount} 组疑似重复`);
            showNotification(parts.length > 0 ? `整理完成：${parts.join('，')}` : '整理完成，暂无过期或可自动复检项', 'success');
            todosDuplicateGroups = Array.isArray(data.duplicate_groups) ? data.duplicate_groups : [];
            todosDismissedDupKeys.clear();
            todosDupSelections.clear();
            todosDupCollapsed = false;
            renderDuplicatePanel(modal);
            loadTodosIntoModal(modal, true);
        } else {
            showNotification(data.error || '智能整理失败', 'error');
        }
    } catch (e) {
        console.error('智能整理失败:', e);
        showNotification('智能整理出错', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fas fa-magic"></i><span>智能整理</span>';
        }
    }
}

function buildTodoHtml(todo, index) {
    const isResolved = todo.status === 'resolved';
    const isArchived = todo.status === 'archived';
    const msgCount = todo.guestbook_count != null ? todo.guestbook_count : (todo.messages ? todo.messages.length : 0);
    const statusBadge = isResolved
        ? '<span class="status-badge resolved"><i class="fas fa-check"></i> 已解决</span>'
        : isArchived
            ? '<span class="status-badge archived"><i class="fas fa-box-archive"></i> 已归档</span>'
            : '<span class="status-badge auditing"><i class="fas fa-clock"></i> 待处理</span>';
    const countBadge = (!isResolved && !isArchived && msgCount >= 2)
        ? `<span class="todo-hot-badge"><i class="fas fa-fire"></i> ${msgCount} 人求</span>`
        : msgCount > 0
            ? `<span class="admin-log-action" data-category="info" style="margin-left:6px;">${msgCount} 条留言</span>`
            : '';
    const dateStr = formatServerDateTime(todo.active_at || todo.last_requested_at || todo.created_at);
    const aliases = Array.isArray(todo.aliases) ? todo.aliases : [];
    const aliasesHtml = aliases.length > 0
        ? `<div class="todo-aliases-line"><i class="fas fa-tags"></i> 别名：${escapeHtml(aliases.join('、'))}</div>`
        : '';
    const msgsHtml = (todo.messages && todo.messages.length > 0)
        ? todo.messages.map(m => {
            const nick = escapeHtml(m.nickname || '匿名用户');
            const content = escapeHtml((m.content || '').substring(0, 80));
            const gBadge = m.guestbook_status === 'resolved'
                ? '<span class="status-badge resolved" style="font-size:0.7rem;padding:1px 5px;"><i class="fas fa-check"></i></span>'
                : m.guestbook_status === 'rejected'
                    ? '<span class="status-badge rejected" style="font-size:0.7rem;padding:1px 5px;"><i class="fas fa-times"></i></span>'
                    : '<span class="status-badge auditing" style="font-size:0.7rem;padding:1px 5px;"><i class="fas fa-clock"></i></span>';
            return `<div class="admin-log-user-info">${gBadge} <strong>${nick}</strong>: ${content}${m.content && m.content.length > 80 ? '...' : ''}</div>`;
        }).join('')
        : '';
    const descHtml = todo.description ? `<div class="admin-log-details"><strong>备注：</strong>${escapeHtml(todo.description)}</div>` : '';
    const resolvedHtml = isResolved && todo.resolved_at
        ? `<div class="admin-log-user-info"><i class="fas fa-user-check" style="color:var(--success, #52c41a);"></i> 解决于 ${formatServerDateTime(todo.resolved_at)}</div>`
        : '';
    const actionBtns = (isResolved || isArchived)
        ? `<div class="request-actions">
                <button class="secondary-btn small todo-reopen-btn" data-todo-id="${todo.id}"><i class="fas fa-undo"></i> ${isArchived ? '恢复待处理' : '重新打开'}</button>
                <button class="secondary-btn small todo-delete-btn todo-danger-btn" data-todo-id="${todo.id}"><i class="fas fa-trash"></i> 删除</button>
            </div>`
        : `<div class="request-actions">
                <button class="primary-btn small todo-resolve-btn" data-todo-id="${todo.id}"><i class="fas fa-check"></i> 解决</button>
                <button class="secondary-btn small todo-archive-btn" data-todo-id="${todo.id}"><i class="fas fa-box-archive"></i> 归档</button>
                <button class="secondary-btn small todo-delete-btn todo-danger-btn" data-todo-id="${todo.id}"><i class="fas fa-trash"></i> 删除</button>
            </div>`;
    return `
        <div class="request-item" data-todo-id="${todo.id}" data-index="${index}">
            <div class="request-header todo-header-row">
                <div class="todo-header-tags">
                    <span class="request-type"><i class="fas fa-folder-open todo-folder-icon"></i>${escapeHtml(todo.category)}</span>
                    ${countBadge}
                    ${statusBadge}
                </div>
                <span class="admin-log-timestamp">${dateStr}</span>
            </div>
            ${aliasesHtml}
            ${descHtml}
            ${msgsHtml}
            ${resolvedHtml}
            ${actionBtns}
        </div>
    `;
}

function scheduleTodosRender(container, startIndex, modal) {
    const token = todosRenderToken;
    todosRenderQueue = (function step(i) {
        if (todosRenderToken !== token || !container.isConnected) return;
        const end = Math.min(i + TODOS_RENDER_CHUNK, todosData.length);
        const frag = document.createDocumentFragment();
        for (; i < end; i++) {
            const wrap = document.createElement('div');
            wrap.innerHTML = buildTodoHtml(todosData[i], i);
            while (wrap.firstChild) frag.appendChild(wrap.firstChild);
        }
        container.appendChild(frag);
        if (i < todosData.length) {
            requestAnimationFrame(() => step(i));
        } else {
            todosRenderQueue = null;
            const paginationEl = modal.querySelector('#todos-pagination');
            todosLoadingMore = false;
            renderTodosPagination(paginationEl, modal);
            refreshTodoDotFromData();
        }
        return null;
    })(startIndex);
}

async function loadTodosIntoModal(modal, reset = false, silent = false) {
    const container = modal.querySelector('#todos-content');
    const paginationEl = modal.querySelector('#todos-pagination');
    const statusFilter = modal.querySelector('#todo-status-filter');
    const status = statusFilter ? statusFilter.value : 'pending';

    todosRenderToken++;
    todosRenderQueue = null;

    if (reset) {
        todosData = [];
        todosNextCursor = null;
        todosHasMore = false;
        todosCurrentStatus = status;
        if (!silent) {
            container.innerHTML = renderPrismLoaderMarkup({ icon: 'fas fa-list-check', text: '正在同步待办清单', ghostRows: 2 });
            paginationEl.innerHTML = '';
        }
    } else {
        if (todosLoadingMore || !todosHasMore || status !== todosCurrentStatus) return;
        todosLoadingMore = true;
        const loadMoreBtn = paginationEl.querySelector('.todo-load-more-btn');
        if (loadMoreBtn) {
            loadMoreBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>加载中...</span>';
            loadMoreBtn.dataset.loading = 'true';
        }
    }

    try {
        const result = await fetchTodos(status, reset ? null : todosNextCursor, todosCurrentSort);
        if (reset) {
            todosData = result.todos;
        } else {
            todosData = todosData.concat(result.todos);
        }
        todosNextCursor = result.nextCursor;
        todosHasMore = result.hasMore;
        todosCurrentStatus = status;
        if (!silent) renderDuplicatePanel(modal);
    } catch (e) {
        if (reset) container.innerHTML = '<div class="admin-error-state">加载失败，请重试</div>';
        todosLoadingMore = false;
        return;
    }

    if (todosData.length === 0) {
        const emptyIcon = status === 'resolved' ? 'fas fa-check-circle' : status === 'archived' ? 'fas fa-box-archive' : 'fas fa-clipboard-list';
        const emptyText = status === 'resolved' ? '暂无已解决的待办' : status === 'archived' ? '暂无已归档的待办' : status === 'pending' ? '暂无待处理的待办' : '暂无待办事项';
        container.innerHTML = `<div class="admin-empty-state-padded"><div class="admin-empty-state-icon"><i class="${emptyIcon}"></i></div>${emptyText}</div>`;
        paginationEl.innerHTML = '';
        refreshTodoDotFromData();
        return;
    }

    container.innerHTML = '';
    scheduleTodosRender(container, 0, modal);
}

function renderTodosPagination(paginationEl, modal) {
    if (!todosHasMore) {
        paginationEl.innerHTML = '';
        return;
    }
    paginationEl.innerHTML = `<button class="todo-load-more-btn" data-loading="false"><i class="fas fa-angle-double-down"></i><span>加载更多</span></button>`;
    paginationEl.querySelector('.todo-load-more-btn').addEventListener('click', function() {
        if (this.dataset.loading === 'true') return;
        this.innerHTML = '<i class="fas fa-spinner fa-spin"></i><span>加载中...</span>';
        this.dataset.loading = 'true';
        loadTodosIntoModal(modal, false);
    });
}

async function archiveTodoFromModal(todoId, modal) {
    const btn = modal.querySelector(`.todo-archive-btn[data-todo-id="${todoId}"]`);
    if (btn) { btn.disabled = true; btn.style.opacity = '0.6'; }
    try {
        const token = localStorage.getItem('authToken');
        const response = await fetch(TODOS_API_URL, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ id: todoId, action: 'archive' })
        });
        const data = await response.json();
        if (response.ok) {
            showNotification('待办已归档', 'success');
            loadTodosIntoModal(modal, true);
            refreshDuplicateSuggestions(modal);
        } else {
            showNotification(data.error || '归档失败', 'error');
        }
    } catch (e) {
        console.error('归档待办失败:', e);
        showNotification('操作出错', 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.style.opacity = ''; }
    }
}

async function resolveTodoFromModal(todoId, modal) {
    const confirmed = await showConfirmation({
        title: '解决待办',
        message: '确定要标记此待办为已解决吗？<br><br>关联的所有留言也将被标记为已解决。',
        confirmText: '确认解决',
        confirmClass: 'confirm-btn-primary'
    });
    if (!confirmed) return;
    const btn = modal.querySelector(`.todo-resolve-btn[data-todo-id="${todoId}"]`);
    if (btn) { btn.disabled = true; btn.style.opacity = '0.6'; }
    try {
        const token = localStorage.getItem('authToken');
        const response = await fetch(TODOS_API_URL, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ id: todoId, action: 'resolve' })
        });
        const data = await response.json();
        if (response.ok) {
            showNotification('待办已解决，关联留言已标记为已解决', 'success');
            loadTodosIntoModal(modal, true);
            refreshGuestbook();
        } else {
            showNotification(data.error || '操作失败', 'error');
        }
    } catch (e) {
        console.error('解决待办失败:', e);
        showNotification('操作出错', 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.style.opacity = ''; }
    }
}

async function deleteTodoFromModal(todoId, modal) {
    const confirmed = await showConfirmation({
        title: '删除待办',
        message: '确定要删除此待办吗？仅删除待办记录，不影响关联留言。',
        confirmText: '删除',
        confirmClass: 'confirm-btn-danger'
    });
    if (!confirmed) return;
    const btn = modal.querySelector(`.todo-delete-btn[data-todo-id="${todoId}"]`);
    if (btn) { btn.disabled = true; btn.style.opacity = '0.6'; }
    try {
        const token = localStorage.getItem('authToken');
        const response = await fetch(`${TODOS_API_URL}?id=${todoId}`, {
            method: 'DELETE',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await response.json();
        if (response.ok) {
            showNotification('待办已删除', 'success');
            loadTodosIntoModal(modal, true);
        } else {
            showNotification(data.error || '删除失败', 'error');
        }
    } catch (e) {
        console.error('删除待办失败:', e);
        showNotification('操作出错', 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.style.opacity = ''; }
    }
}

async function reopenTodoFromModal(todoId, modal) {
    const btn = modal.querySelector(`.todo-reopen-btn[data-todo-id="${todoId}"]`);
    if (btn) { btn.disabled = true; btn.style.opacity = '0.6'; }
    try {
        const token = localStorage.getItem('authToken');
        const response = await fetch(TODOS_API_URL, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ id: todoId, action: 'unresolve' })
        });
        const data = await response.json();
        if (response.ok) {
            showNotification('待办已重新打开', 'success');
            loadTodosIntoModal(modal, true);
        } else {
            showNotification(data.error || '操作失败', 'error');
        }
    } catch (e) {
        console.error('重新打开待办失败:', e);
        showNotification('操作出错', 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.style.opacity = ''; }
    }
}

function initTodoPanel() {
    const sidebarEntry = document.getElementById('todo-sidebar-entry');
    if (!sidebarEntry) return;
    if (!isGuestbookAdmin(window.currentUser)) {
        sidebarEntry.style.display = 'none';
        return;
    }
    sidebarEntry.style.display = 'flex';
    updateTodoBadge();
}

function refreshTodoDotFromData() {
    const dotEl = document.getElementById('todo-sidebar-dot');
    if (!dotEl) return;
    const hasPending = todosCurrentStatus === 'pending' && todosData.length > 0;
    dotEl.style.display = hasPending ? 'block' : 'none';
}

async function updateTodoBadge() {
    const dotEl = document.getElementById('todo-sidebar-dot');
    const sidebarEntry = document.getElementById('todo-sidebar-entry');
    if (!dotEl || !sidebarEntry) return;
    try {
        const token = localStorage.getItem('authToken');
        if (!token) return;
        const response = await fetch(`${TODOS_API_URL}?action=pending_exists`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (response.ok) {
            const data = await response.json();
            if (data.has_pending) {
                dotEl.style.display = 'block';
                const hot = data.hot_count || 0;
                const total = data.pending_count || 0;
                sidebarEntry.title = hot > 0 ? `待办事项（${hot} 项热门 / 共 ${total} 项）` : `待办事项（共 ${total} 项）`;
            } else {
                dotEl.style.display = 'none';
                sidebarEntry.title = '待办事项';
            }
        }
    } catch (e) {
        console.error('更新待办计数失败:', e);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    initTodoPanel();
});