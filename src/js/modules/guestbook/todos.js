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
let todosDupCollapsed = false;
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
                <button id="close-todos-modal" class="close-modal-btn"><i class="fas fa-times"></i></button>
            </div>
            <div id="todos-dup-container" style="display:none;"></div>
            <div id="todos-content" class="admin-scrollable-container">
                <div class="loading-spinner"></div>
            </div>
            <div id="todos-pagination" class="pagination-controls" style="margin-top:0.8rem;"></div>
        </div>
    `;
    document.body.appendChild(modal);
    modal.querySelector('#close-todos-modal').addEventListener('click', () => {
        closeAuthModal(modal);
        todosModal = null;
    });
    modal.addEventListener('mousedown', (e) => {
        if (e.target === modal) {
            closeAuthModal(modal);
            todosModal = null;
        }
    });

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
    dupContainer.addEventListener('click', (e) => {
        const toggleBtn = e.target.closest('.todo-dup-header-btn');
        if (toggleBtn) {
            todosDupCollapsed = !todosDupCollapsed;
            toggleBtn.setAttribute('aria-expanded', String(!todosDupCollapsed));
            const panel = dupContainer.querySelector('.todo-dup-panel');
            if (panel) panel.classList.toggle('is-collapsed', todosDupCollapsed);
            return;
        }
        const mergeBtn = e.target.closest('.todo-dup-merge-btn');
        if (mergeBtn) {
            const groupIdx = parseInt(mergeBtn.dataset.groupIdx);
            mergeDuplicateGroup(groupIdx, modal, mergeBtn);
            return;
        }
        const ignoreBtn = e.target.closest('.todo-dup-ignore-btn');
        if (ignoreBtn) {
            const key = ignoreBtn.dataset.groupKey;
            if (key) todosDismissedDupKeys.add(key);
            renderDuplicatePanel(modal);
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
    document.addEventListener('click', (e) => {
        if (!dropdown.contains(e.target) && !optionsMenu.contains(e.target)) {
            optionsMenu.classList.remove('show');
            arrow.style.transform = 'rotate(0deg)';
            trigger.classList.remove('active');
        }
    }, { once: true });

    modal.querySelector('#todo-refresh-btn').addEventListener('click', () => {
        loadTodosIntoModal(modal, true);
        refreshDuplicateSuggestions(modal);
    });

    loadTodosIntoModal(modal, true);
    refreshDuplicateSuggestions(modal);
};

async function refreshDuplicateSuggestions(modal) {
    if (!modal || !modal.isConnected) return;
    todosDuplicateGroups = await fetchDuplicateTodoGroups();
    renderDuplicatePanel(modal);
}

function renderDuplicatePanel(modal) {
    const container = modal.querySelector('#todos-dup-container');
    if (!container) return;
    const statusFilter = modal.querySelector('#todo-status-filter')?.value || 'pending';
    const visible = (statusFilter === 'pending' || statusFilter === 'all')
        ? todosDuplicateGroups.map((g, idx) => ({ g, idx, key: getDupGroupKey(g) })).filter(x => !todosDismissedDupKeys.has(x.key))
        : [];
    if (visible.length === 0) {
        container.style.display = 'none';
        container.innerHTML = '';
        return;
    }
    const groupsHtml = visible.slice(0, 5).map(({ g, idx, key }) => {
        const choices = g.items.map(item => `
            <label class="todo-dup-choice">
                <input type="radio" name="dup-target-${idx}" value="${item.id}" ${item.id === g.suggestedTargetId ? 'checked' : ''}>
                <span>${escapeHtml(item.category)} (${item.guestbook_count})</span>
            </label>
        `).join('');
        return `
            <div class="todo-dup-group">
                <div class="todo-dup-items">${choices}</div>
                <div class="todo-dup-actions">
                    <button type="button" class="primary-btn small todo-dup-merge-btn" data-group-idx="${idx}">合并到选中项</button>
                    <button type="button" class="secondary-btn small todo-dup-ignore-btn" data-group-key="${key}">忽略</button>
                </div>
            </div>
        `;
    }).join('');
    container.style.display = 'block';
    container.innerHTML = `
        <div class="todo-dup-panel${todosDupCollapsed ? ' is-collapsed' : ''}">
            <div class="todo-dup-header">
                <button type="button" class="todo-dup-header-btn" aria-expanded="${!todosDupCollapsed}">
                    <i class="fas fa-compress-arrows-alt"></i>
                    <span>发现 ${visible.length} 组疑似重复待办${visible.length > 5 ? '（前 5 组）' : ''}</span>
                    <i class="fas fa-chevron-down todo-dup-toggle-icon"></i>
                </button>
            </div>
            <div class="todo-dup-body">${groupsHtml}</div>
        </div>
    `;
}

async function mergeDuplicateGroup(groupIdx, modal, btn) {
    const group = todosDuplicateGroups[groupIdx];
    if (!group) return;
    const selected = modal.querySelector(`input[name="dup-target-${groupIdx}"]:checked`);
    const targetId = selected ? parseInt(selected.value) : group.suggestedTargetId;
    const sourceIds = group.items.map(i => i.id).filter(id => id !== targetId);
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
            loadTodosIntoModal(modal, true);
            refreshDuplicateSuggestions(modal);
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

async function loadTodosIntoModal(modal, reset = false) {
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
        container.innerHTML = '<div class="loading-spinner"></div>';
        paginationEl.innerHTML = '';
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
        renderDuplicatePanel(modal);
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