function shortenIpForDisplay(ip) {
    if (!ip) return '';
    const raw = String(ip).trim();
    const mapped = raw.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i);
    if (mapped) return mapped[1];
    if (raw.indexOf(':') === -1) return raw;
    const parts = raw.split(':').filter(Boolean);
    if (parts.length < 6) return raw;
    return parts.slice(0, 2).join(':') + '…' + parts.slice(-2).join(':');
}

async function showMaintenanceModal() {
    const modal = document.createElement('div');
    modal.className = 'auth-modal';
    modal.innerHTML = `
        <div class="auth-box maintenance-modal-box">
            <button id="close-modal" class="close-modal-btn" aria-label="关闭">
                <i class="fas fa-times"></i>
            </button>
            <h2 class="auth-title"><i class="fas fa-hard-hat"></i> 维护模式管理</h2>
            <div id="maintenance-loading" class="maintenance-modal-loading">
                ${renderPrismLoaderMarkup({ icon: 'fas fa-hard-hat', text: '正在读取维护状态', size: 'sm', accent: 'warning' })}
            </div>
            <div id="maintenance-content" class="maintenance-modal-content">
                <div class="form-group">
                    <label>当前状态</label>
                    <div id="current-status" class="maintenance-status-display"></div>
                </div>
                <div class="form-group">
                    <label for="prompt-input">维护提示信息</label>
                    <textarea id="prompt-input" class="form-control" rows="3" placeholder="输入维护期间显示给用户的提示信息"></textarea>
                </div>
                <div class="maintenance-actions">
                    <button id="toggle-maintenance-btn" class="primary-btn"></button>
                    <button id="update-msg-btn" class="secondary-btn">
                        <i class="fas fa-save"></i> 仅更新信息
                    </button>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    const closeBtn = modal.querySelector('#close-modal');
    const closeMaintenanceModal = () => closeAuthModal(modal);
    closeBtn.onclick = closeMaintenanceModal;
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closeMaintenanceModal });
    }
    const loadingDiv = modal.querySelector('#maintenance-loading');
    const contentDiv = modal.querySelector('#maintenance-content');
    const statusDiv = modal.querySelector('#current-status');
    const msgInput = modal.querySelector('#prompt-input');
    const toggleBtn = modal.querySelector('#toggle-maintenance-btn');
    const updateMsgBtn = modal.querySelector('#update-msg-btn');
    let currentStatus = false;
    try {
        const response = await fetch(API_ENDPOINTS.maintenance, {
            method: 'GET',
            cache: 'no-store',
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });
        const data = await response.json();
        if (data.success) {
            currentStatus = (data.real_maintenance !== undefined) ? data.real_maintenance : data.maintenance;
            msgInput.value = data.message || '';
            updateStatusDisplay();
        }
        loadingDiv.style.display = 'none';
        contentDiv.style.display = 'block';
    } catch (error) {
        loadingDiv.innerHTML = '<p class="maintenance-error"><i class="fas fa-exclamation-circle"></i> 加载失败，请重试</p>';
        console.error('加载维护状态失败:', error);
    }
    function updateStatusDisplay() {
        if (currentStatus) {
            statusDiv.className = 'maintenance-status-display status-on';
            statusDiv.innerHTML = '<i class="fas fa-exclamation-triangle status-icon-warning"></i> <strong class="status-text-warning">维护模式已开启</strong><br><small>普通用户将无法访问网站</small>';
            toggleBtn.innerHTML = '<i class="fas fa-play"></i> 关闭维护';
            toggleBtn.className = 'success-btn';
        } else {
            statusDiv.className = 'maintenance-status-display status-off';
            statusDiv.innerHTML = '<i class="fas fa-check-circle status-icon-success"></i> <strong class="status-text-success">网站正常运行中</strong><br><small>用户可以正常访问</small>';
            toggleBtn.innerHTML = '<i class="fas fa-pause"></i> 开启维护';
            toggleBtn.className = 'primary-btn';
        }
    }
    async function setMaintenance(enabled, message) {
        const btn = enabled !== currentStatus ? toggleBtn : updateMsgBtn;
        const originalContent = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 处理中...';
        try {
            const response = await fetch(API_ENDPOINTS.maintenance, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                    maintenance: enabled,
                    message: message
                })
            });
            const data = await response.json();
            if (data.success) {
                currentStatus = enabled;
                updateStatusDisplay();
                showNotification(data.message, 'success');
            } else {
                showNotification(data.error || '操作失败', 'error');
            }
        } catch (error) {
            showNotification('请求失败: ' + error.message, 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = originalContent;
            updateStatusDisplay();
        }
    }
    toggleBtn.onclick = async () => {
        const newStatus = !currentStatus;
        const action = newStatus ? '开启' : '关闭';
        const confirmed = await showConfirmation({
            title: `${action}维护模式`,
            message: newStatus
                ? '开启后，普通用户将无法访问网站，只能看到维护提示页面。<br><br>确定要开启维护吗？'
                : '关闭后，网站将恢复正常访问。<br><br>确定要关闭维护模式吗？',
            confirmText: `确认${action}`
        });
        if (confirmed) {
            await setMaintenance(newStatus, msgInput.value.trim());
        }
    };
    updateMsgBtn.onclick = async () => {
        const message = msgInput.value.trim();
        if (!message) {
            showNotification('请输入维护提示信息', 'warning');
            return;
        }
        await setMaintenance(currentStatus, message);
    };
}
async function showAdminLogsModal() {
    const modal = document.createElement('div');
    modal.className = 'auth-modal admin-logs-modal';
    modal.innerHTML = `
        <div class="auth-box">
             <div class="admin-modal-header">
                <h2 class="auth-title"><i class="fas fa-clipboard-list u-margin-right-small"></i>操作日志</h2>
                 <div class="admin-logs-toolbar">
                     <div class="custom-select-container" id="log-filter-dropdown">
                         <button class="custom-select-trigger" type="button">
                             <span class="selected-text">全部操作</span>
                             <i class="fas fa-chevron-down"></i>
                         </button>
                         <div class="custom-select-options dropdown-menu">
                             <div class="dropdown-item selected" data-value="">全部操作</div>
                             <div class="dropdown-item" data-value="announcement">公告</div>
                             <div class="dropdown-item" data-value="guestbook">留言</div>
                             <div class="dropdown-item" data-value="user">用户</div>
                              <div class="dropdown-item" data-value="file">文件</div>
                              <div class="dropdown-item" data-value="file_boost">评论</div>
                              <div class="dropdown-item" data-value="admin_request">管理请求</div>
                               <div class="dropdown-item" data-value="oauth_client">OAuth</div>
                               <div class="dropdown-item" data-value="system">系统</div>
                             <div class="dropdown-item" data-value="ai_">AI 自动</div>
                         </div>
                         <input type="hidden" id="log-filter-action" value="">
                     </div>
                     <button id="logs-refresh-btn" class="admin-log-refresh-btn" title="刷新"><i class="fas fa-sync-alt"></i></button>
                     ${currentUser && currentUser.role === 'super_admin' ? '<button id="logs-cleanup-btn" class="admin-log-cleanup-btn" title="清理3天前的日志"><i class="fas fa-trash-alt"></i></button>' : ''}
                </div>
                <button id="close-modal" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button>
            </div>
            <div id="logs-container" class="admin-scrollable-container">
                ${renderPrismLoaderMarkup({ icon: 'fas fa-clipboard-list', text: '正在加载操作日志', ghostRows: 2 })}
            </div>
            <div id="logs-pagination" class="pagination-controls logs-pagination"></div>
        </div>
    `;
    document.body.appendChild(modal);
    const closeBtn = modal.querySelector('#close-modal');
    const closeLogsModal = () => closeAuthModal(modal);
    closeBtn.onclick = closeLogsModal;
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closeLogsModal });
    }
    let currentPage = 1;
    let allLogsCache = [];
    let allLogsCursor = null;
    let hasMoreLogs = true;
    let isLoadingMore = false;
    let currentFilter = '';
    const LOGS_PER_PAGE = 20;
    const MAX_LOGS_CACHE = 200;
    const filterDropdown = modal.querySelector('#log-filter-dropdown');
    const filterHiddenInput = modal.querySelector('#log-filter-action');
    const refreshBtn = modal.querySelector('#logs-refresh-btn');
    const applyFilter = (value) => {
        currentFilter = value;
        filterHiddenInput.value = value;
        const triggerText = filterDropdown.querySelector('.selected-text');
        const items = filterDropdown.querySelectorAll('.dropdown-item');
        items.forEach(item => item.classList.toggle('selected', item.dataset.value === value));
        if (triggerText) {
            const selectedItem = filterDropdown.querySelector('.dropdown-item.selected');
            if (selectedItem) triggerText.textContent = selectedItem.textContent;
        }
        currentPage = 1;
        resetAndReload();
    };
    const resetAndReload = async () => {
        allLogsCache = [];
        allLogsCursor = null;
        hasMoreLogs = true;
        currentPage = 1;
        await loadLogs();
        renderLogs();
    };
    if (filterDropdown) {
        const trigger = filterDropdown.querySelector('.custom-select-trigger');
        const optionsMenu = filterDropdown.querySelector('.custom-select-options');
        const items = filterDropdown.querySelectorAll('.dropdown-item');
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
                requestAnimationFrame(() => {
                    optionsMenu.classList.add('show');
                });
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
                applyFilter(item.dataset.value);
                optionsMenu.classList.remove('show');
                trigger.classList.remove('active');
                arrow.style.transform = 'rotate(0deg)';
            });
        });
        document.addEventListener('click', (e) => {
            if (!filterDropdown.contains(e.target) && !optionsMenu.contains(e.target)) {
                optionsMenu.classList.remove('show');
                arrow.style.transform = 'rotate(0deg)';
                trigger.classList.remove('active');
            }
        });
    }
    refreshBtn.addEventListener('click', resetAndReload);
    const cleanupBtn = modal.querySelector('#logs-cleanup-btn');
    if (cleanupBtn) {
        cleanupBtn.addEventListener('click', async () => {
            if (isLoadingMore) return;
            if (currentUser && currentUser.role !== 'super_admin') {
                showNotification('只有超级管理员可以清理审计日志', 'warning');
                return;
            }
            const confirmed = await showConfirmation({
                title: '清理审计日志',
                message: '确定清理3天前的所有审计日志吗？<br><br>此操作不可撤销。',
                confirmText: '确认清理',
                confirmClass: 'danger'
            });
            if (!confirmed) return;
            isLoadingMore = true;
            try {
                const res = await fetch(`${API_BASE}/api/admin-logs`, {
                    method: 'DELETE',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                const data = await res.json();
                if (data.success) {
                    showNotification(data.message || '清理成功', 'success');
                } else {
                    showNotification(data.error || '清理失败', 'error');
                }
            } catch (e) {
                showNotification('清理出错', 'error');
            }
            isLoadingMore = false;
            await resetAndReload();
        });
    }
    const renderLogs = () => {
        const container = modal.querySelector('#logs-container');
        const pagination = modal.querySelector('#logs-pagination');
        if (allLogsCache.length === 0) {
            container.innerHTML = '<div class="admin-empty-state">暂无日志</div>';
            pagination.innerHTML = '';
            return;
        }
        const startIndex = (currentPage - 1) * LOGS_PER_PAGE;
        const endIndex = startIndex + LOGS_PER_PAGE;
        const logsToShow = allLogsCache.slice(startIndex, endIndex);
        container.innerHTML = logsToShow.map(log => {
            let detailsHtml = '';
            try {
                const raw = log.details;
                const details = raw && raw !== 'null' && raw !== null ? JSON.parse(raw) : null;
                if (details) {
                const originalContent = details.snapshot_content || details.content;
                if (originalContent) {
                    const truncated = originalContent.length > 200 ? originalContent.substring(0, 200) + '...' : originalContent;
                    detailsHtml += `<div class="admin-log-details"><strong>原始内容:</strong> ${escapeHtml(truncated)}</div>`;
                }
                if (details.resource_paths && details.resource_paths.length > 0) {
                    detailsHtml += `<div class="admin-log-resource-path">资源路径: ${escapeHtml(details.resource_paths.join('、'))}</div>`;
                } else if (details.resource_path) {
                    detailsHtml += `<div class="admin-log-resource-path">资源路径: ${escapeHtml(details.resource_path)}</div>`;
                }
                if (details.created_todos && details.created_todos.length > 0) {
                    detailsHtml += `<div class="admin-log-user-info">已建待办: ${escapeHtml(details.created_todos.join('、'))}</div>`;
                }
                if (details.nickname) {
                    detailsHtml += `<div class="admin-log-user-info">目标用户: ${escapeHtml(details.nickname)} (ID: ${details.user_id || 'N/A'})</div>`;
                }
                if (details.reject_reason && !log.reason?.includes(details.reject_reason)) {
                    detailsHtml += `<div class="admin-log-user-info">驳回原因: ${escapeHtml(details.reject_reason)}</div>`;
                }
                if (details.resolve_note) {
                    detailsHtml += `<div class="admin-log-user-info">解决备注: ${escapeHtml(details.resolve_note)}</div>`;
                }
                if (details.reply && !log.reason?.includes(details.reply)) {
                    detailsHtml += `<div class="admin-log-user-info">审计备注: ${escapeHtml(details.reply)}</div>`;
                }
                if (details.note && !log.reason?.includes(details.note)) {
                    detailsHtml += `<div class="admin-log-user-info">用户备注: ${escapeHtml(details.note)}</div>`;
                }
                if (details.review_note) {
                    detailsHtml += `<div class="admin-log-user-info">审批备注: ${escapeHtml(details.review_note)}</div>`;
                }
                if (details.title) {
                    detailsHtml += `<div class="admin-log-user-info">公告标题: ${escapeHtml(details.title)}</div>`;
                }
                if (details.key) {
                    detailsHtml += `<div class="admin-log-user-info">路径: ${escapeHtml(details.key)}</div>`;
                }
                if (details.deleted_count) {
                    detailsHtml += `<div class="admin-log-user-info">删除数量: ${details.deleted_count}</div>`;
                }
                if (details.new_url) {
                    detailsHtml += `<div class="admin-log-user-info">新链接: ${escapeHtml(details.new_url)}</div>`;
                }
                if (details.url && !details.new_url) {
                    detailsHtml += `<div class="admin-log-user-info">链接地址: ${escapeHtml(details.url)}</div>`;
                }
                if (details.parent_path && !details.resource_path && !(details.resource_paths && details.resource_paths.length > 0)) {
                    detailsHtml += `<div class="admin-log-user-info">所属目录: ${escapeHtml(details.parent_path)}</div>`;
                }
                if (details.target_email) {
                    detailsHtml += `<div class="admin-log-user-info">目标邮箱: ${escapeHtml(details.target_email)}</div>`;
                }
                if (details.request_type) {
                    const requestTypeLabels = { ban_user: '封禁用户', unban_user: '解封用户', delete_files: '删除文件' };
                    detailsHtml += `<div class="admin-log-user-info">请求类型: ${requestTypeLabels[details.request_type] || escapeHtml(details.request_type)}</div>`;
                }
                if (details.old_key && details.new_key) {
                    detailsHtml += `<div class="admin-log-user-info">${details.child_count != null ? '文件夹操作' : '重命名/移动'}: ${escapeHtml(details.old_key)} → ${escapeHtml(details.new_key)}</div>`;
                }
                if (details.child_count != null && !details.old_key) {
                    detailsHtml += `<div class="admin-log-user-info">子项数量: ${details.child_count}</div>`;
                }
                if (details.count) {
                    const countLabel = log.action === 'batch_delete_start' ? '待删除文件数' : '上传文件数';
                    detailsHtml += `<div class="admin-log-user-info">${countLabel}: ${details.count}${details.names ? ` (${escapeHtml(details.names)})` : ''}</div>`;
                }
                if (details.target_id) {
                    detailsHtml += `<div class="admin-log-user-info">目标ID: ${escapeHtml(details.target_id)}</div>`;
                }
                if (details.client_name && details.client_id) {
                    detailsHtml += `<div class="admin-log-user-info"><i class="fas fa-key"></i> 客户端: ${escapeHtml(details.client_name)} (<code>${escapeHtml(details.client_id)}</code>)</div>`;
                }
                if (details.is_active !== undefined && !details.client_name) {
                    detailsHtml += `<div class="admin-log-user-info">状态: ${details.is_active ? '启用' : '禁用'}</div>`;
                }
                if (details.revoked_count != null) {
                    detailsHtml += `<div class="admin-log-user-info">撤销令牌数: ${details.revoked_count}</div>`;
                }
                if (details.scope && details.nickname) {
                    detailsHtml += `<div class="admin-log-user-info">授权用户: ${escapeHtml(details.nickname)} (${escapeHtml(details.email || '')})</div>`;
                    detailsHtml += `<div class="admin-log-user-info">授权范围: ${escapeHtml(details.scope)}</div>`;
                }
                if (details.entry_id && !details.target_email) {
                    detailsHtml += `<div class="admin-log-user-info">留言ID: ${details.entry_id}</div>`;
                }
                if (details.deleted_files != null) {
                    detailsHtml += `<div class="admin-log-user-info">删除文件: ${details.deleted_files}, 删除目录: ${details.deleted_dirs}, 删除向量: ${details.deleted_vectors}</div>`;
                }
                if (details.processed != null && details.deleted_files == null) {
                    detailsHtml += `<div class="admin-log-user-info">处理: ${details.processed}文件, ${details.dirs || 0}目录</div>`;
                }
                if (details.retried != null) {
                    detailsHtml += `<div class="admin-log-user-info">重试成功: ${details.retried}, 仍失败: ${details.still_failed || details.stillFailed || 0}</div>`;
                }
                if (details.indexed != null) {
                    detailsHtml += `<div class="admin-log-user-info">已索引: ${details.indexed}/${details.total}${details.completed ? ' (完成)' : ''}</div>`;
                }
                }
            } catch (e) {
                if (log.details && log.details !== 'null') {
                    detailsHtml = `<div class="admin-log-user-info">${escapeHtml(log.details)}</div>`;
                }
            }
            const actionClass = `action-${(log.action || '').replace(/_/g, '-')}`;
            const ACTION_CATEGORIES = {
                create_announcement: 'success', update_announcement: 'info', delete_announcement: 'danger',
                delete_guestbook: 'danger', edit_guestbook: 'info', hide: 'warning', unhide: 'success',
                pin: 'success', unpin: 'neutral', resolve: 'success', unresolve: 'neutral',
                reject: 'warning', unreject: 'warning', ban_user: 'danger', unban_user: 'success',
                promote_admin: 'success', demote_admin: 'neutral', approve_request: 'success',
                reject_request: 'warning', update_link_url: 'info', update_description: 'info',
                rename_file: 'info', rename_folder: 'info', move_file: 'info', move_folder: 'info',
                delete_folder: 'danger', delete_file: 'danger', delete_link: 'danger',
                create_file: 'success', create_link: 'success', delete_boost: 'danger',
                enable_maintenance: 'info', disable_maintenance: 'info', cleanup_logs: 'neutral',
                batch_delete_start: 'danger', keep_pending: 'warning',
                sync_start: 'neutral', sync_cleanup_start: 'neutral',
                sync_init: 'neutral', sync_process: 'neutral', sync_cleanup: 'neutral',
                sync_repair: 'neutral', reindex: 'neutral', reindex_async: 'neutral',
                retry_failed: 'neutral', retry_file_tasks: 'neutral',
                clear_failures: 'neutral', clear_file_task_failures: 'neutral',
                ai_reject: 'warning', ai_ban_user: 'danger',
                ai_delete: 'danger', ai_resolve: 'success',
                resolve_todo: 'success', unresolve_todo: 'neutral', delete_todo: 'danger', merge_todo: 'info',
                oauth_client_create: 'success', oauth_client_delete: 'danger',
                oauth_client_update: 'info', oauth_client_toggle: 'neutral',
                oauth_client_reset_secret: 'warning', oauth_revoke_tokens: 'warning',
            };
            const category = ACTION_CATEGORIES[log.action] || 'neutral';
            const date = formatServerDateTime(log.created_at);
            const operatorHtml = log.operator
                ? `<span class="admin-log-operator"><i class="fas fa-user-circle"></i> ${escapeHtml(log.operator.nickname)}</span>`
                : `<span class="admin-log-operator operator-ai"><i class="fas fa-robot"></i> 系统自动</span>`;
            const targetInfo = log.target_type && log.target_id && log.target_type !== 'oauth_client'
                ? `<span class="admin-log-target">${log.target_type}#${log.target_id}</span>`
                : '';
            return `
                    <div class="admin-log-entry">
                        <div class="admin-log-entry-header">
                            ${operatorHtml}
                            <span class="admin-log-action ${actionClass}" data-category="${category}">${escapeHtml(log.label || log.action)}</span>
                            ${targetInfo}
                            <span class="admin-log-timestamp">${date}</span>
                        </div>
                        ${log.reason && log.reason !== log.label ? `<div class="admin-log-reason"><i class="fas fa-info-circle"></i> ${escapeHtml(log.reason)}</div>` : ''}
                        ${detailsHtml}
                    </div>
                `;
        }).join('');
        const totalLoaded = allLogsCache.length;
        const canGoNext = (currentPage * LOGS_PER_PAGE) < totalLoaded || hasMoreLogs;
        let paginationHtml = '';
        if (currentPage > 1) paginationHtml += `<button class="pagination-button" id="logs-prev-page"><i class="fas fa-chevron-left"></i> <span class="pagination-btn-text">上一页</span></button>`;
        paginationHtml += `<span class="pagination-info">第 ${currentPage} 页${hasMoreLogs ? `（已加载 ${totalLoaded} 条）` : `（共 ${totalLoaded} 条）`}</span>`;
        if (canGoNext) paginationHtml += `<button class="pagination-button" id="logs-next-page"><span class="pagination-btn-text">下一页</span> <i class="fas fa-chevron-right"></i></button>`;
        pagination.innerHTML = paginationHtml;
        const nextBtn = pagination.querySelector('#logs-next-page');
        const prevBtn = pagination.querySelector('#logs-prev-page');
        if (nextBtn) nextBtn.onclick = async () => {
            if (isLoadingMore) return;
            if ((currentPage * LOGS_PER_PAGE) >= totalLoaded && hasMoreLogs) {
                isLoadingMore = true;
                const loaded = await loadLogs();
                isLoadingMore = false;
                if (loaded) { currentPage++; renderLogs(); }
            } else {
                currentPage++;
                renderLogs();
            }
        };
        if (prevBtn) prevBtn.onclick = () => { currentPage--; renderLogs(); };
    };
    const loadLogs = async () => {
        const container = modal.querySelector('#logs-container');
        container.innerHTML = renderPrismLoaderMarkup({ icon: 'fas fa-clipboard-list', text: '正在加载操作日志', ghostRows: 2 });
        try {
            let url = `${API_BASE}/api/admin-logs?limit=${LOGS_PER_PAGE}`;
            if (currentFilter) url += `&filter=${encodeURIComponent(currentFilter)}`;
            if (allLogsCursor) url += `&cursor=${encodeURIComponent(allLogsCursor)}`;
            const res = await fetch(url, { headers: { 'Authorization': `Bearer ${token}` } });
            const data = await res.json();
            if (!data.success) throw new Error(data.error);
            const newItems = data.data || [];
            allLogsCursor = data.nextCursor;
            hasMoreLogs = data.hasMore;
            allLogsCache = allLogsCache.concat(newItems);
            if (allLogsCache.length > MAX_LOGS_CACHE) {
                const excess = allLogsCache.length - MAX_LOGS_CACHE;
                allLogsCache.splice(0, excess);
                currentPage = Math.max(1, currentPage - Math.ceil(excess / LOGS_PER_PAGE));
            }
            return newItems.length > 0;
        } catch (e) {
            container.innerHTML = `<div class="admin-error-state">加载失败: ${e.message}</div>`;
            return false;
        }
    };
    loadLogs().then(() => renderLogs());
}
async function showAdminManagementModal(initialTab = 'roles') {
    const modal = document.createElement('div');
    modal.className = 'auth-modal banned-users-modal';
    modal.innerHTML = `
        <div class="auth-box">
            <div class="admin-modal-header">
                <h2 class="auth-title"><i class="fas fa-user-shield u-margin-right-small"></i>用户管理</h2>
                <button id="close-modal" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button>
            </div>
            <div class="admin-tabs">
                <button class="admin-tab${initialTab === 'roles' ? ' active' : ''}" data-tab="roles"><i class="fas fa-user-shield"></i> 权限管理</button>
                <button class="admin-tab${initialTab === 'banned' ? ' active' : ''}" data-tab="banned"><i class="fas fa-user-lock"></i> 封禁用户</button>
            </div>
            <div id="admin-tab-content" class="admin-tab-content"></div>
        </div>
    `;
    document.body.appendChild(modal);
    const closeAdminMgmtModal = () => closeAuthModal(modal);
    modal.querySelector('#close-modal').onclick = closeAdminMgmtModal;
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closeAdminMgmtModal });
    }
    const tabContent = modal.querySelector('#admin-tab-content');
    const tabs = modal.querySelectorAll('.admin-tab');
    let loadedTabs = {};
    function switchTab(tabName) {
        tabs.forEach(t => t.classList.toggle('active', t.dataset.tab === tabName));
        if (tabName === 'roles') {
            loadRolesTab();
        } else if (tabName === 'banned') {
            loadBannedTab();
        }
    }
    tabs.forEach(tab => tab.addEventListener('click', () => switchTab(tab.dataset.tab)));
    function loadRolesTab() {
        tabContent.innerHTML = `
            <div class="admin-section">
                <div class="admin-section-title"><i class="fas fa-search"></i> 搜索用户</div>
                <div class="role-search-bar">
                    <div class="input-with-icon" style="flex:1;">
                        <i class="fas fa-search"></i>
                        <input type="text" id="user-search-input" class="form-control" placeholder="输入邮箱前缀搜索用户..." style="padding-left:2.5rem;">
                    </div>
                    <button id="user-search-btn" class="primary-btn"><i class="fas fa-search"></i> 搜索</button>
                </div>
                <div id="search-results" class="admin-search-results" style="display:none;"></div>
                <div id="search-results-more" class="load-more-container" style="display:none;"></div>
            </div>
            <div class="admin-section">
                <div class="admin-section-title"><i class="fas fa-users-cog"></i> 管理员列表</div>
                <div id="admin-list-container" class="admin-list-container">
                    ${renderPrismLoaderMarkup({ icon: 'fas fa-users-cog', text: '正在加载管理员列表', size: 'sm', ghostRows: 2 })}
                </div>
                <div id="admin-list-more" class="load-more-container"></div>
            </div>
        `;
        const searchInput = tabContent.querySelector('#user-search-input');
        const searchBtn = tabContent.querySelector('#user-search-btn');
        const searchResults = tabContent.querySelector('#search-results');
        const searchResultsMore = tabContent.querySelector('#search-results-more');
        const adminListContainer = tabContent.querySelector('#admin-list-container');
        const adminListMore = tabContent.querySelector('#admin-list-more');

        let adminCache = [];
        let adminCursor = null;
        let hasMoreAdmins = true;
        let isLoadingAdmins = false;

        const hideSearchResults = () => {
            searchResults.style.display = 'none';
            searchResultsMore.style.display = 'none';
            searchResultsMore.innerHTML = '';
        };

        const renderAdminList = () => {
            renderUserList(adminListContainer, adminCache, true);
            adminListMore.innerHTML = '';
            if (hasMoreAdmins) {
                const moreBtn = document.createElement('button');
                moreBtn.className = 'load-more-button';
                moreBtn.innerHTML = '<i class="fas fa-chevron-down"></i> 加载更多';
                moreBtn.onclick = async () => {
                    if (moreBtn.classList.contains('loading')) return;
                    moreBtn.classList.add('loading');
                    moreBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 加载中...';
                    await loadAdmins(false);
                };
                adminListMore.appendChild(moreBtn);
            }
        };

        const loadAdmins = async (reset = true) => {
            if (isLoadingAdmins) return;
            if (reset) {
                adminCache = [];
                adminCursor = null;
                hasMoreAdmins = true;
                adminListContainer.innerHTML = renderPrismLoaderMarkup({ icon: 'fas fa-users-cog', text: '正在加载管理员列表', size: 'sm', ghostRows: 2 });
                adminListMore.innerHTML = '';
            } else if (!hasMoreAdmins) {
                return;
            }
            isLoadingAdmins = true;
            try {
                let url = `${API_ENDPOINTS.userRole}?action=admins`;
                if (adminCursor) url += `&cursor=${encodeURIComponent(adminCursor)}`;
                const res = await fetch(url, {
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                const data = await res.json();
                if (!data.success) throw new Error(data.error);
                adminCache = adminCache.concat(data.users || []);
                adminCursor = data.nextCursor;
                hasMoreAdmins = data.hasMore;
                renderAdminList();
            } catch (e) {
                if (reset) adminListContainer.innerHTML = `<div class="admin-error-state">加载失败: ${e.message}</div>`;
                else {
                    const loadMoreBtn = adminListMore.querySelector('.load-more-button');
                    if (loadMoreBtn) {
                        loadMoreBtn.classList.remove('loading');
                        loadMoreBtn.innerHTML = '<i class="fas fa-chevron-down"></i> 加载更多';
                    }
                }
            }
            isLoadingAdmins = false;
        };

        function renderUserList(container, users, showDemote) {
            if (!users || users.length === 0) {
                container.innerHTML = '<div class="admin-empty-state" style="padding:1.5rem 1rem;">未找到用户</div>';
                return;
            }
            container.innerHTML = users.map(user => {
                const roleLabel = user.role === 'super_admin'
                    ? '<span class="status-badge resolved"><i class="fas fa-crown"></i> 超级管理员</span>'
                    : user.role === 'admin'
                        ? '<span class="status-badge auditing"><i class="fas fa-user-shield"></i> 管理员</span>'
                        : '<span class="status-badge"><i class="fas fa-user"></i> 普通用户</span>';
                const bannedLabel = user.is_banned
                    ? ' <span class="status-badge rejected" style="font-size:0.75rem;"><i class="fas fa-ban"></i> 封禁</span>'
                    : '';
                const avatarBannedLabel = user.avatar_banned
                    ? ' <span class="status-badge rejected" style="font-size:0.75rem;"><i class="fas fa-user-slash"></i> 禁头像</span>'
                    : '';
                const actionBtn = user.role === 'super_admin' ? '' : (() => {
                    let btns = '';
                    if (showDemote && user.role === 'admin') {
                        btns += `<button class="secondary-btn small demote-btn" data-user-id="${user.id}" data-nickname="${escapeHtml(user.nickname || user.email)}"><i class="fas fa-arrow-down"></i> 降权</button>`;
                    } else if (user.role === 'user') {
                        btns += `<button class="primary-btn small promote-btn" data-user-id="${user.id}" data-nickname="${escapeHtml(user.nickname || user.email)}"><i class="fas fa-arrow-up"></i> 升权</button>`;
                    }
                    if (user.avatar_key) {
                        btns += `<button class="secondary-btn small reset-avatar-btn" data-user-id="${user.id}" data-nickname="${escapeHtml(user.nickname || user.email)}"><i class="fas fa-undo"></i> 清头像</button>`;
                    }
                    if (user.avatar_banned) {
                        btns += `<button class="primary-btn small unban-avatar-btn" data-user-id="${user.id}" data-nickname="${escapeHtml(user.nickname || user.email)}"><i class="fas fa-image"></i> 解禁头像</button>`;
                    } else if (user.role === 'user') {
                        btns += `<button class="secondary-btn small ban-avatar-btn" data-user-id="${user.id}" data-nickname="${escapeHtml(user.nickname || user.email)}"><i class="fas fa-user-slash"></i> 禁头像</button>`;
                    }
                    if (user.is_banned) {
                        btns += `<button class="primary-btn small unban-role-btn" data-user-id="${user.id}" data-nickname="${escapeHtml(user.nickname || user.email)}"><i class="fas fa-user-check"></i> 解封</button>`;
                    } else if (user.role === 'user') {
                        btns += `<button class="secondary-btn small ban-role-btn" data-user-id="${user.id}" data-nickname="${escapeHtml(user.nickname || user.email)}"><i class="fas fa-ban"></i> 封禁</button>`;
                    }
                    return btns;
                })();
                return `
                    <div class="role-user-item">
                        <div class="banned-user-info">
                            <div class="banned-user-nickname">${escapeHtml(user.nickname || '未设置昵称')} ${roleLabel}${bannedLabel}${avatarBannedLabel}</div>
                            <div class="banned-user-email">${escapeHtml(user.email)}${user.school_id ? ` · ${escapeHtml(user.school_id)}` : ''}</div>
                        </div>
                        <div class="banned-user-action">${actionBtn}</div>
                    </div>
                `;
            }).join('');
            container.querySelectorAll('.promote-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const userId = btn.dataset.userId;
                    const nickname = btn.dataset.nickname;
                    const confirmed = await showConfirmation({
                        title: '确认升权',
                        message: `确定将 <strong>${nickname}</strong> 提升为管理员吗？`,
                        confirmText: '确认升权',
                        confirmClass: 'confirm-btn-primary'
                    });
                    if (!confirmed) return;
                    btn.disabled = true;
                    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                    try {
                        const res = await fetch(API_ENDPOINTS.userRole, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                            body: JSON.stringify({ user_id: parseInt(userId), action: 'promote' })
                        });
                        const result = await res.json();
                        if (result.success) {
                            showNotification('已提升为管理员', 'success');
                            loadAdmins();
                            hideSearchResults();
                            searchInput.value = '';
                        } else {
                            throw new Error(result.error || '操作失败');
                        }
                    } catch (err) {
                        showNotification(err.message, 'error');
                        btn.disabled = false;
                        btn.innerHTML = '<i class="fas fa-arrow-up"></i> 升权';
                    }
                });
            });
            container.querySelectorAll('.demote-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const userId = btn.dataset.userId;
                    const nickname = btn.dataset.nickname;
                    const confirmed = await showConfirmation({
                        title: '确认降权',
                        message: `确定将管理员 <strong>${nickname}</strong> 降为普通用户吗？`,
                        confirmText: '确认降权',
                        confirmClass: 'danger'
                    });
                    if (!confirmed) return;
                    btn.disabled = true;
                    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                    try {
                        const res = await fetch(API_ENDPOINTS.userRole, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                            body: JSON.stringify({ user_id: parseInt(userId), action: 'demote' })
                        });
                        const result = await res.json();
                        if (result.success) {
                            showNotification('已降为普通用户', 'success');
                            loadAdmins();
                            hideSearchResults();
                            searchInput.value = '';
                        } else {
                            throw new Error(result.error || '操作失败');
                        }
                    } catch (err) {
                        showNotification(err.message, 'error');
                        btn.disabled = false;
                        btn.innerHTML = '<i class="fas fa-arrow-down"></i> 降权';
                    }
                });
            });
            container.querySelectorAll('.ban-role-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const userId = btn.dataset.userId;
                    const nickname = btn.dataset.nickname;
                    const confirmed = await showConfirmation({
                        title: '确认封禁',
                        message: `确定要封禁用户 <strong>${nickname}</strong> 吗？封禁后该用户将无法登录和使用系统。`,
                        confirmText: '确认封禁',
                        confirmClass: 'danger'
                    });
                    if (!confirmed) return;
                    btn.disabled = true;
                    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                    try {
                        const res = await fetch(API_ENDPOINTS.adminManagement, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                            body: JSON.stringify({ action: 'ban', user_id: parseInt(userId) })
                        });
                        const result = await res.json();
                        if (result.success) {
                            showNotification('已封禁该用户', 'success');
                            loadAdmins();
                            hideSearchResults();
                            searchInput.value = '';
                        } else {
                            throw new Error(result.error || '操作失败');
                        }
                    } catch (err) {
                        showNotification(err.message, 'error');
                        btn.disabled = false;
                        btn.innerHTML = '<i class="fas fa-ban"></i> 封禁';
                    }
                });
            });
            container.querySelectorAll('.unban-role-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const userId = btn.dataset.userId;
                    const nickname = btn.dataset.nickname;
                    const confirmed = await showConfirmation({
                        title: '确认解封',
                        message: `确定要解封用户 <strong>${nickname}</strong> 吗？`,
                        confirmText: '确认解封',
                        confirmClass: 'confirm-btn-primary'
                    });
                    if (!confirmed) return;
                    btn.disabled = true;
                    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                    try {
                        const res = await fetch(API_ENDPOINTS.adminManagement, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                            body: JSON.stringify({ action: 'unban', user_id: parseInt(userId) })
                        });
                        const result = await res.json();
                        if (result.success) {
                            showNotification('已解封该用户', 'success');
                            loadAdmins();
                            hideSearchResults();
                            searchInput.value = '';
                        } else {
                            throw new Error(result.error || '操作失败');
                        }
                    } catch (err) {
                        showNotification(err.message, 'error');
                        btn.disabled = false;
                        btn.innerHTML = '<i class="fas fa-user-check"></i> 解封';
                    }
                });
            });
            const bindAvatarAdminBtn = (selector, action, title, messageTpl, confirmText, confirmClass, successMsg, restoreHtml) => {
                container.querySelectorAll(selector).forEach(btn => {
                    btn.addEventListener('click', async () => {
                        const userId = btn.dataset.userId;
                        const nickname = btn.dataset.nickname;
                        const confirmed = await showConfirmation({
                            title,
                            message: messageTpl(nickname),
                            confirmText,
                            confirmClass
                        });
                        if (!confirmed) return;
                        btn.disabled = true;
                        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                        try {
                            const res = await fetch(API_ENDPOINTS.adminManagement, {
                                method: 'PUT',
                                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                                body: JSON.stringify({ action, user_id: parseInt(userId) })
                            });
                            const result = await res.json();
                            if (result.success) {
                                showNotification(successMsg, 'success');
                                loadAdmins();
                                hideSearchResults();
                                searchInput.value = '';
                            } else {
                                throw new Error(result.error || '操作失败');
                            }
                        } catch (err) {
                            showNotification(err.message, 'error');
                            btn.disabled = false;
                            btn.innerHTML = restoreHtml;
                        }
                    });
                });
            };
            bindAvatarAdminBtn('.reset-avatar-btn', 'reset_avatar', '确认重置头像', n => `确定要清空 <strong>${n}</strong> 的自定义头像吗？`, '确认清空', 'danger', '已重置该用户头像', '<i class="fas fa-undo"></i> 清头像');
            bindAvatarAdminBtn('.ban-avatar-btn', 'ban_avatar', '确认禁止上传头像', n => `确定清空 <strong>${n}</strong> 的头像并禁止其继续上传头像吗？`, '确认限制', 'danger', '已禁止该用户上传头像', '<i class="fas fa-user-slash"></i> 禁头像');
            bindAvatarAdminBtn('.unban-avatar-btn', 'unban_avatar', '确认解除头像限制', n => `确定恢复 <strong>${n}</strong> 的头像上传权限吗？`, '确认恢复', 'confirm-btn-primary', '已恢复该用户头像权限', '<i class="fas fa-image"></i> 解禁头像');
        }

        let searchCache = [];
        let searchCursor = null;
        let searchHasMore = false;
        let searchKeyword = '';
        const renderSearchResults = () => {
            renderUserList(searchResults, searchCache, true);
            searchResultsMore.innerHTML = '';
            if (searchHasMore) {
                searchResultsMore.style.display = '';
                const loadMoreBtn = document.createElement('button');
                loadMoreBtn.className = 'load-more-button';
                loadMoreBtn.innerHTML = '<i class="fas fa-chevron-down"></i> 加载更多';
                loadMoreBtn.addEventListener('click', async () => {
                    loadMoreBtn.classList.add('loading');
                    loadMoreBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 加载中...';
                    await doSearch(true);
                });
                searchResultsMore.appendChild(loadMoreBtn);
            } else {
                searchResultsMore.style.display = 'none';
            }
        };
        const doSearch = async (append = false) => {
            const keyword = searchInput.value.trim();
            if (keyword.length < 4) {
                showNotification('请输入至少4个字符的邮箱前缀', 'warning');
                return;
            }
            if (!append) {
                searchKeyword = keyword;
                searchCache = [];
                searchCursor = null;
                searchHasMore = false;
                searchResults.style.display = 'block';
                searchResults.innerHTML = renderPrismLoaderMarkup({ icon: 'fas fa-search', text: '正在搜索用户', size: 'sm', accent: 'search' });
                searchResultsMore.style.display = 'none';
                searchResultsMore.innerHTML = '';
            }
            try {
                let url = `${API_ENDPOINTS.userRole}?action=search&keyword=${encodeURIComponent(searchKeyword)}&limit=20`;
                if (append && searchCursor) url += `&cursor=${encodeURIComponent(searchCursor)}`;
                const res = await fetch(url, {
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                const data = await res.json();
                if (!data.success) throw new Error(data.error);
                searchCache = searchCache.concat(data.users || []);
                searchCursor = data.nextCursor || null;
                searchHasMore = !!data.hasMore && !!searchCursor;
                renderSearchResults();
            } catch (e) {
                if (!append) {
                    searchResults.innerHTML = `<div class="admin-error-state">搜索失败: ${e.message}</div>`;
                    searchResultsMore.style.display = 'none';
                    searchResultsMore.innerHTML = '';
                } else {
                    const loadMoreBtn = searchResultsMore.querySelector('.load-more-button');
                    if (loadMoreBtn) {
                        loadMoreBtn.classList.remove('loading');
                        loadMoreBtn.innerHTML = '<i class="fas fa-chevron-down"></i> 加载更多';
                    }
                }
            }
        };

        searchBtn.addEventListener('click', () => doSearch());
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') doSearch();
        });
        loadAdmins();
    }
    function loadBannedTab() {
        tabContent.innerHTML = `
            <div class="admin-section">
                <div id="banned-users-container" class="admin-scrollable-container">${renderPrismLoaderMarkup({ icon: 'fas fa-user-slash', text: '正在加载封禁列表', accent: 'danger', ghostRows: 2 })}</div>
                <div id="banned-users-more" class="load-more-container"></div>
            </div>
        `;
        const container = tabContent.querySelector('#banned-users-container');
        const bannedMore = tabContent.querySelector('#banned-users-more');
        let bannedCursor = null;
        let bannedHasMore = false;
        let isLoadingBanned = false;
        const renderBannedItems = (users, append) => {
            const itemsHtml = users.map(user => {
                const nickname = user.nickname || '未设置昵称';
                const email = escapeHtml(user.email);
                const createdAt = user.created_at ? formatServerDateTime(user.created_at) : '未知';
                return `
                    <div class="banned-user-item">
                        <div class="banned-user-info">
                            <div class="banned-user-nickname">${escapeHtml(nickname)}</div>
                            <div class="banned-user-email">${email}</div>
                            <div class="banned-user-date">注册于: ${createdAt}</div>
                        </div>
                        <div class="banned-user-action">
                            <button class="primary-btn small unban-btn" data-user-id="${user.id}">
                                <i class="fas fa-user-check"></i> 解封
                            </button>
                        </div>
                    </div>
                `;
            }).join('');
            if (append) {
                container.insertAdjacentHTML('beforeend', itemsHtml);
            } else {
                container.innerHTML = itemsHtml;
            }
            bannedMore.innerHTML = '';
            if (bannedHasMore) {
                const loadMoreBtn = document.createElement('button');
                loadMoreBtn.className = 'load-more-button';
                loadMoreBtn.innerHTML = '<i class="fas fa-chevron-down"></i> 加载更多';
                loadMoreBtn.addEventListener('click', async () => {
                    loadMoreBtn.classList.add('loading');
                    loadMoreBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 加载中...';
                    await loadBannedUsers(true);
                });
                bannedMore.appendChild(loadMoreBtn);
            }
            container.querySelectorAll('.unban-btn').forEach(btn => {
                btn.addEventListener('click', async () => {
                    const userId = btn.dataset.userId;
                    const userItem = btn.closest('.banned-user-item');
                    btn.disabled = true;
                    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                    try {
                        const res = await fetch(API_ENDPOINTS.adminManagement, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                            body: JSON.stringify({ action: 'unban', user_id: parseInt(userId) })
                        });
                        const data = await res.json();
                        if (data.success) {
                            userItem.style.transition = 'opacity 0.3s, transform 0.3s';
                            userItem.style.opacity = '0';
                            userItem.style.transform = 'translateX(20px)';
                            setTimeout(() => {
                                userItem.remove();
                                if (container.querySelectorAll('.banned-user-item').length === 0) {
                                    container.innerHTML = '<div class="admin-empty-state-padded"><div class="admin-empty-state-icon"><i class="fas fa-check-circle"></i></div>暂无被封禁的用户</div>';
                                }
                            }, 300);
                            showNotification('用户已解封', 'success');
                        } else {
                            throw new Error(data.error || '解封失败');
                        }
                    } catch (err) {
                        btn.disabled = false;
                        btn.innerHTML = '<i class="fas fa-user-check"></i> 解封';
                        showNotification('解封失败: ' + err.message, 'error');
                    }
                });
            });
        };
        const loadBannedUsers = async (append = false) => {
            if (isLoadingBanned) return;
            if (!append) {
                container.innerHTML = renderPrismLoaderMarkup({ icon: 'fas fa-user-slash', text: '正在加载封禁列表', accent: 'danger', ghostRows: 2 });
                bannedMore.innerHTML = '';
                bannedCursor = null;
                bannedHasMore = false;
            }
            isLoadingBanned = true;
            try {
                let url = `${API_ENDPOINTS.adminManagement}?action=banned_users&limit=20`;
                if (append && bannedCursor) url += `&cursor=${encodeURIComponent(bannedCursor)}`;
                const res = await fetch(url, {
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                const data = await res.json();
                if (!data.success) throw new Error(data.error);
                if (!data.users || data.users.length === 0) {
                    if (!append) {
                        container.innerHTML = '<div class="admin-empty-state-padded"><div class="admin-empty-state-icon"><i class="fas fa-check-circle"></i></div>暂无被封禁的用户</div>';
                    }
                    bannedHasMore = false;
                    bannedMore.innerHTML = '';
                } else {
                    bannedCursor = data.nextCursor || null;
                    bannedHasMore = !!data.hasMore && !!bannedCursor;
                    renderBannedItems(data.users, append);
                }
            } catch (e) {
                if (!append) {
                    container.innerHTML = `<div class="admin-error-state">加载失败: ${e.message}</div>`;
                } else {
                    const loadMoreBtn = bannedMore.querySelector('.load-more-button');
                    if (loadMoreBtn) {
                        loadMoreBtn.classList.remove('loading');
                        loadMoreBtn.innerHTML = '<i class="fas fa-chevron-down"></i> 加载更多';
                    }
                }
            }
            isLoadingBanned = false;
        };
        loadBannedUsers();
    }
    switchTab(initialTab);
}
async function showAdminRequestsModal(mode = 'all') {
    const modal = document.createElement('div');
    modal.className = 'auth-modal';
    modal.id = 'admin-requests-modal';
    const isSuperAdminUser = currentUser && currentUser.role === 'super_admin';
    const title = mode === 'mine' ? '我的审批请求' : '审批请求管理';
    const statusFilter = `
        <div class="custom-select-container" id="request-status-dropdown">
            <button class="custom-select-trigger secondary-btn" type="button">
                <span class="selected-text">${mode === 'mine' ? '全部' : '待审批'}</span>
                <i class="fas fa-chevron-down"></i>
            </button>
            <div class="custom-select-options dropdown-menu">
                <div class="dropdown-item" data-value="all">全部</div>
                <div class="dropdown-item" data-value="pending">待审批</div>
                <div class="dropdown-item" data-value="approved">已批准</div>
                <div class="dropdown-item" data-value="rejected">已拒绝</div>
            </div>
            <input type="hidden" id="request-status-filter" value="${mode === 'mine' ? 'all' : 'pending'}">
        </div>
    `;
    modal.innerHTML = `
        <div class="auth-box">
            <button id="close-requests-modal" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button>
            <h2 class="auth-title"><i class="fas fa-clipboard-check"></i> ${title}</h2>
            <div class="requests-header">
                ${statusFilter}
                <button id="refresh-requests-btn" class="secondary-btn">
                    <i class="fas fa-sync-alt"></i> 刷新
                </button>
            </div>
            <div id="requests-batch-toolbar" class="requests-batch-toolbar">
                <div class="batch-check-group">
                    <input type="checkbox" id="select-all-requests">
                    <label for="select-all-requests">全选</label>
                    <span id="batch-selected-count" class="batch-count"></span>
                </div>
                <div class="batch-actions">
                    <button id="batch-approve-btn" class="batch-action-btn approve"><i class="fas fa-check"></i> 批准</button>
                    <button id="batch-reject-btn" class="batch-action-btn reject"><i class="fas fa-times"></i> 拒绝</button>
                </div>
            </div>
            <div id="requests-list" class="requests-list"></div>
        </div>
    `;
    document.body.appendChild(modal);
    const dropdown = modal.querySelector('#request-status-dropdown');
    if (dropdown) {
        const trigger = dropdown.querySelector('.custom-select-trigger');
        const optionsMenu = dropdown.querySelector('.custom-select-options');
        const hiddenInput = dropdown.querySelector('#request-status-filter');
        const options = dropdown.querySelectorAll('.dropdown-item');
        const arrow = trigger.querySelector('.fa-chevron-down');
        trigger.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = optionsMenu.classList.contains('show');
            document.querySelectorAll('.dropdown-menu.show').forEach(m => {
                if (m !== optionsMenu) m.classList.remove('show');
            });
            if (!isOpen) {
                const rect = trigger.getBoundingClientRect();
                optionsMenu.style.position = 'fixed';
                optionsMenu.style.top = (rect.bottom + 4) + 'px';
                optionsMenu.style.left = rect.left + 'px';
                optionsMenu.style.width = rect.width + 'px';
                optionsMenu.style.zIndex = '10001';
                requestAnimationFrame(() => {
                    optionsMenu.classList.add('show');
                });
                arrow.style.transform = 'rotate(180deg)';
                trigger.classList.add('active');
            } else {
                optionsMenu.classList.remove('show');
                arrow.style.transform = 'rotate(0deg)';
                trigger.classList.remove('active');
            }
        });
        options.forEach(opt => {
            opt.addEventListener('click', (e) => {
                e.stopPropagation();
                const value = opt.dataset.value;
                const text = opt.textContent;
                hiddenInput.value = value;
                trigger.querySelector('.selected-text').textContent = text;
                optionsMenu.classList.remove('show');
                arrow.style.transform = 'rotate(0deg)';
                trigger.classList.remove('active');
                loadRequests();
            });
        });
        document.addEventListener('click', (e) => {
            if (!dropdown.contains(e.target) && !optionsMenu.contains(e.target)) {
                optionsMenu.classList.remove('show');
                arrow.style.transform = 'rotate(0deg)';
                trigger.classList.remove('active');
            }
        });
    }
    const closeModal = () => closeAuthModal(modal);
    modal.querySelector('#close-requests-modal').addEventListener('click', closeModal);
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closeModal });
    }
    const batchToolbar = modal.querySelector('#requests-batch-toolbar');
    const selectAllCheckbox = modal.querySelector('#select-all-requests');
    const selectedCountSpan = modal.querySelector('#batch-selected-count');
    const batchApproveBtn = modal.querySelector('#batch-approve-btn');
    const batchRejectBtn = modal.querySelector('#batch-reject-btn');
    let selectedRequestIds = new Set();
    const updateBatchToolbar = () => {
        const checkboxes = modal.querySelectorAll('.request-checkbox');
        const checkedCount = selectedRequestIds.size;
        if (checkboxes.length > 0 && modal.querySelector('#request-status-filter').value === 'pending') {
            batchToolbar.classList.add('visible');
        } else {
            batchToolbar.classList.remove('visible');
            selectedRequestIds.clear();
        }
        if (checkedCount > 0) {
            selectedCountSpan.textContent = `已选 ${checkedCount} 项`;
            batchApproveBtn.disabled = false;
            batchRejectBtn.disabled = false;
        } else {
            selectedCountSpan.textContent = '';
            batchApproveBtn.disabled = true;
            batchRejectBtn.disabled = true;
        }
        if (checkboxes.length > 0) {
            selectAllCheckbox.checked = checkedCount === checkboxes.length;
            selectAllCheckbox.indeterminate = checkedCount > 0 && checkedCount < checkboxes.length;
        } else {
            selectAllCheckbox.checked = false;
            selectAllCheckbox.indeterminate = false;
        }
    };
    selectAllCheckbox.addEventListener('change', () => {
        const checkboxes = modal.querySelectorAll('.request-checkbox');
        const isChecked = selectAllCheckbox.checked;
        checkboxes.forEach(cb => {
            cb.checked = isChecked;
            const id = cb.value;
            if (isChecked) selectedRequestIds.add(id);
            else selectedRequestIds.delete(id);
        });
        updateBatchToolbar();
    });
    const typeLabels = {
        'delete_file': '删除文件',
        'delete_folder': '删除文件夹',
        'ban_user': '封禁用户',
        'unban_user': '解封用户'
    };
    const statusLabels = {
        'pending': '<span class="status-badge auditing"><i class="fas fa-clock"></i> 待审批</span>',
        'approved': '<span class="status-badge resolved"><i class="fas fa-check"></i> 已批准</span>',
        'rejected': '<span class="status-badge rejected"><i class="fas fa-times"></i> 已拒绝</span>',
        'cancelled': '<span class="status-badge"><i class="fas fa-ban"></i> 已取消</span>'
    };
    const renderRequestItem = (req) => {
        const requestData = JSON.parse(req.request_data);
        const fileList = requestData.fileNames
            ? requestData.fileNames.slice(0, 5).map(n => `<li>${escapeHtml(n)}</li>`).join('')
            : '';
        const moreFiles = requestData.count > 5 ? `<li>...还有 ${requestData.count - 5} 个</li>` : '';
        let detailsHtml = '';
        if (req.request_type === 'ban_user' || req.request_type === 'unban_user') {
            detailsHtml = `
                <div class="ban-user-details">
                    <div><strong>用户昵称：</strong>${escapeHtml(requestData.nickname || '未知')}</div>
                    ${requestData.content_preview ? `<div><strong>留言预览：</strong>${escapeHtml(requestData.content_preview)}${requestData.content_preview.length >= 100 ? '...' : ''}</div>` : ''}
                    ${requestData.source ? `<div><strong>来源：</strong>${requestData.source === 'banned_users_list' ? '封禁用户列表' : '留言板'}</div>` : ''}
                </div>
            `;
        } else {
            detailsHtml = `<ul class="file-list-preview">${fileList}${moreFiles}</ul>`;
        }
        const actionButtons = isSuperAdminUser && req.status === 'pending' ? `
            <div class="request-actions">
                <button class="primary-btn approve-btn" data-id="${req.id}">
                    <i class="fas fa-check"></i> 批准
                </button>
                <button class="secondary-btn reject-btn" data-id="${req.id}">
                    <i class="fas fa-times"></i> 拒绝
                </button>
            </div>
        ` : '';
        const statusSelect = modal.querySelector('#request-status-filter');
        const currentFilter = statusSelect ? statusSelect.value : 'all';
        const showCheckbox = isSuperAdminUser && req.status === 'pending' && currentFilter === 'pending';
        return `
            <div class="request-item ${showCheckbox ? 'has-checkbox' : ''}" data-id="${req.id}">
                <div class="request-content-wrapper">
                    <div class="request-header">
                        ${showCheckbox ? `<div class="request-select"><input type="checkbox" class="request-checkbox" value="${req.id}"></div>` : ''}
                        <span class="request-type">${typeLabels[req.request_type] || req.request_type}</span>
                        ${statusLabels[req.status] || ''}
                    </div>
                    <div class="request-meta">
                        <span><i class="fas fa-user"></i> ${escapeHtml(req.requester_nickname || req.requester_email)}</span>
                        <span><i class="fas fa-clock"></i> ${formatDateLocal(req.created_at)}</span>
                    </div>
                    <div class="request-details">
                        ${detailsHtml}
                    </div>
                    ${req.review_note ? `<div class="review-note"><i class="fas fa-comment"></i> ${escapeHtml(req.review_note)}</div>` : ''}
                    ${req.reviewer_nickname ? `<div class="reviewer-info"><i class="fas fa-user-check"></i> 由 ${escapeHtml(req.reviewer_nickname)} 处理</div>` : ''}
                    ${actionButtons}
                </div>
            </div>
        `;
    };
    const bindItemEvents = (scope) => {
        scope.querySelectorAll('.request-checkbox').forEach(cb => {
            cb.addEventListener('change', (e) => {
                if (e.target.checked) selectedRequestIds.add(e.target.value);
                else selectedRequestIds.delete(e.target.value);
                updateBatchToolbar();
            });
        });
        scope.querySelectorAll('.approve-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const confirmed = await showConfirmation({
                    title: '确认批准',
                    message: '确定要批准此请求吗？',
                    confirmText: '批准',
                    confirmClass: 'confirm-btn-primary'
                });
                if (!confirmed) return;
                await handleRequestAction(btn.dataset.id, 'approve', () => loadRequests(false));
            });
        });
        scope.querySelectorAll('.reject-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                let note = null;
                try {
                    if (typeof window.showRejectPrompt === 'function') {
                        note = await window.showRejectPrompt({
                            title: '拒绝请求',
                            placeholder: '请输入拒绝原因（可选）',
                            confirmText: '拒绝',
                            showPresets: false
                        });
                    } else {
                        note = prompt('请输入拒绝原因（可选）:');
                    }
                } catch (e) { return; }
                if (note !== null) {
                    await handleRequestAction(btn.dataset.id, 'reject', () => loadRequests(false), note);
                }
            });
        });
    };
    let currentCursor = null;
    let currentHasMore = false;
    const loadRequests = async (append = false) => {
        const listContainer = modal.querySelector('#requests-list');
        if (!append) {
            listContainer.innerHTML = renderPrismLoaderMarkup({ icon: 'fas fa-inbox', text: '正在加载申请记录', ghostRows: 2 });
            selectedRequestIds.clear();
            currentCursor = null;
            currentHasMore = false;
        }
        updateBatchToolbar();
        const statusSelect = modal.querySelector('#request-status-filter');
        const status = statusSelect ? statusSelect.value : 'all';
        const mineParam = mode === 'mine' ? '&mine=true' : '';
        const cursorParam = append && currentCursor ? `&cursor=${encodeURIComponent(currentCursor)}` : '';
        const limitParam = '&limit=20';
        try {
            const response = await fetch(`${API_ENDPOINTS.adminManagement}?status=${status}${mineParam}${cursorParam}${limitParam}`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const data = await response.json();
            if (!data.success || !data.data || data.data.length === 0) {
                if (!append) {
                    listContainer.innerHTML = '<p class="empty-state-small">暂无审批请求</p>';
                    batchToolbar.classList.remove('visible');
                }
                currentHasMore = false;
                return;
            }
            const html = data.data.map(renderRequestItem).join('');
            if (append) {
                const loadMoreBtn = listContainer.querySelector('#load-more-requests');
                if (loadMoreBtn) loadMoreBtn.remove();
                listContainer.insertAdjacentHTML('beforeend', html);
            } else {
                listContainer.innerHTML = html;
            }
            currentCursor = data.nextCursor || null;
            currentHasMore = !!data.hasMore && !!currentCursor;
            if (currentHasMore) {
                listContainer.insertAdjacentHTML('beforeend', `
                    <div id="load-more-requests" class="load-more-container">
                        <button class="load-more-button"><i class="fas fa-chevron-down"></i> 加载更多</button>
                    </div>
                `);
                const loadMoreBtn = listContainer.querySelector('#load-more-requests .load-more-button');
                loadMoreBtn.addEventListener('click', async () => {
                    loadMoreBtn.classList.add('loading');
                    loadMoreBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 加载中...';
                    await loadRequests(true);
                });
            }
            bindItemEvents(listContainer);
            updateBatchToolbar();
        } catch (e) {
            console.error('加载审批请求失败:', e);
            if (!append) {
                listContainer.innerHTML = '<p class="error-message">加载失败，请稍后重试</p>';
            } else {
                const loadMoreBtn = listContainer.querySelector('#load-more-requests .load-more-button');
                if (loadMoreBtn) {
                    loadMoreBtn.classList.remove('loading');
                    loadMoreBtn.innerHTML = '<i class="fas fa-chevron-down"></i> 加载更多';
                }
            }
        }
    };
    batchApproveBtn.addEventListener('click', async () => {
        if (selectedRequestIds.size === 0) return;
        const confirmed = await showConfirmation({
            title: '批量批准',
            message: `确定要批准选中的 <strong>${selectedRequestIds.size}</strong> 个请求吗？`,
            confirmText: '批准',
            confirmClass: 'confirm-btn-primary'
        });
        if (!confirmed) return;
        await handleBatchAction(Array.from(selectedRequestIds), 'approve', loadRequests);
    });
    batchRejectBtn.addEventListener('click', async () => {
        if (selectedRequestIds.size === 0) return;
        let note = null;
        if (typeof window.showRejectPrompt === 'function') {
            try {
                note = await window.showRejectPrompt({
                    title: '批量拒绝请求',
                    placeholder: '请输入拒绝所有选中请求的原因（可选）',
                    confirmText: '批量拒绝',
                    showPresets: false
                });
            } catch (e) {
                return;
            }
        } else {
            note = prompt('请输入拒绝所有选中请求的原因（可选）：');
            if (note === null) return;
        }
        await handleBatchAction(Array.from(selectedRequestIds), 'reject', () => loadRequests(false), note);
    });
    modal.querySelector('#refresh-requests-btn').addEventListener('click', () => loadRequests(false));
    const statusSelect = modal.querySelector('#request-status-filter');
    if (statusSelect) {
        statusSelect.addEventListener('change', () => loadRequests(false));
    }
    await loadRequests(false);
}

async function showOauthClientsModal() {
    const modal = document.createElement('div');
    modal.className = 'auth-modal oauth-manage-modal';
    modal.innerHTML = `
        <div class="auth-box">
            <div class="admin-modal-header">
                <h2 class="auth-title"><i class="fas fa-key u-margin-right-small"></i>SSO 客户端管理</h2>
                <div class="oauth-manage-toolbar">
                    <button id="oauth-create-btn" class="primary-btn small"><i class="fas fa-plus"></i> 新建</button>
                    <button id="oauth-refresh-btn" class="admin-log-refresh-btn" title="刷新"><i class="fas fa-sync-alt"></i></button>
                    <button id="oauth-cleanup-btn" class="admin-log-cleanup-btn" title="清理过期数据"><i class="fas fa-broom"></i></button>
                </div>
                <button id="close-modal" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button>
            </div>
            <div id="oauth-clients-list" class="admin-scrollable-container oauth-clients-list"></div>
            <div class="oauth-manage-footer">
                <button id="oauth-load-more-btn" class="secondary-btn small oauth-load-more-btn" style="display:none;"><i class="fas fa-chevron-down"></i> 加载更多</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    const closeOauthModal = () => closeAuthModal(modal);
    modal.querySelector('#close-modal').onclick = closeOauthModal;
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closeOauthModal });
    }
    const listEl = modal.querySelector('#oauth-clients-list');
    const loadMoreBtn = modal.querySelector('#oauth-load-more-btn');
    let currentCursor = null;
    function renderClientCards(clients) {
        const html = clients.map(c => `
            <div class="oauth-client-card">
                <div class="oauth-client-main">
                    <div class="oauth-client-header">
                        <div class="oauth-client-title">
                            <strong class="oauth-client-name">${escapeHtml(c.client_name)}</strong>
                            <span class="oauth-status-badge ${c.is_active ? 'oauth-status-active' : 'oauth-status-inactive'}">${c.is_active ? '● 启用' : '● 禁用'}</span>
                        </div>
                        <div class="oauth-client-actions">
                            <button class="icon-btn oauth-action-btn" data-action="detail" data-id="${escapeHtml(c.client_id)}" data-name="${escapeHtml(c.client_name)}" title="查看详情"><i class="fas fa-info-circle"></i></button>
                            <button class="icon-btn oauth-action-btn" data-action="edit" data-id="${escapeHtml(c.client_id)}" title="编辑信息"><i class="fas fa-pen"></i></button>
                            <button class="icon-btn oauth-action-btn" data-action="toggle" data-id="${escapeHtml(c.client_id)}" title="${c.is_active ? '禁用' : '启用'}"><i class="fas fa-${c.is_active ? 'pause' : 'play'}"></i></button>
                            <button class="icon-btn oauth-action-btn" data-action="secret" data-id="${escapeHtml(c.client_id)}" title="重置密钥"><i class="fas fa-key"></i></button>
                            <button class="icon-btn oauth-action-btn" data-action="revoke" data-id="${escapeHtml(c.client_id)}" title="撤销令牌"><i class="fas fa-ban"></i></button>
                            <button class="icon-btn danger oauth-action-btn" data-action="delete" data-id="${escapeHtml(c.client_id)}" title="删除"><i class="fas fa-trash"></i></button>
                        </div>
                    </div>
                    <div class="oauth-client-meta">
                        <div class="oauth-meta-row" data-label="Client ID"><i class="fas fa-fingerprint"></i><code class="oauth-code">${escapeHtml(c.client_id)}</code></div>
                        <div class="oauth-meta-row" data-label="回调地址"><i class="fas fa-link"></i><code class="oauth-code oauth-code-uri">${escapeHtml(c.redirect_uris)}</code></div>
                        ${c.description ? `<div class="oauth-meta-row" data-label="描述"><i class="fas fa-align-left"></i><span>${escapeHtml(c.description)}</span></div>` : ''}
                        <div class="oauth-meta-row" data-label="创建者"><i class="fas fa-user-shield"></i><span>${escapeHtml(c.created_by_name || '未知')} · ${formatServerDateTime(c.created_at, {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span></div>
                    </div>
                </div>
            </div>
        `).join('');
        const fragment = document.createElement('div');
        fragment.innerHTML = html;
        bindActionButtons(fragment);
        return fragment;
    }
    async function openClientEditModal(clientId) {
        const editModal = document.createElement('div');
        editModal.className = 'auth-modal';
        editModal.innerHTML = `
            <div class="auth-box oauth-edit-box">
                <button id="close-edit-modal" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button>
                <h2 class="auth-title"><i class="fas fa-pen"></i> 编辑客户端</h2>
                <form id="oauth-edit-form">
                    <div class="form-group">
                        <label>Client ID</label>
                        <div class="input-with-icon"><i class="fas fa-fingerprint"></i><input type="text" id="oauth-edit-client-id" class="form-control" readonly></div>
                        <div class="oauth-form-hint"><i class="fas fa-lock"></i> Client ID 与密钥只能重置</div>
                    </div>
                    <div class="form-group"><label>客户端名称 <span style="color:var(--accent-color);">*</span></label><div class="input-with-icon"><i class="fas fa-tag"></i><input type="text" id="oauth-edit-name" class="form-control" placeholder="如：XX社区、XX助手" required></div></div>
                    <div class="form-group"><label>回调地址 (Redirect URI) <span style="color:var(--accent-color);">*</span></label><textarea id="oauth-edit-uris" class="form-control" rows="3" placeholder="多个地址用英文逗号分隔&#10;如: https://example.com/callback, http://localhost:3000/auth" required></textarea><div class="oauth-form-hint"><i class="fas fa-info-circle"></i> 修改后旧授权请求将会失败</div></div>
                    <div class="form-group"><label>描述</label><div class="input-with-icon"><i class="fas fa-align-left"></i><input type="text" id="oauth-edit-description" class="form-control" placeholder="应用简介（可选）"></div></div>
                    <div class="form-group"><label>Logo URL</label><div class="input-with-icon"><i class="fas fa-image"></i><input type="url" id="oauth-edit-logo" class="form-control" placeholder="https://example.com/logo.png（可选）"></div></div>
                    <button type="submit" id="oauth-edit-submit" class="primary-btn full-width" disabled><i class="fas fa-spinner fa-spin"></i> 加载中...</button>
                </form>
            </div>
        `;
        document.body.appendChild(editModal);
        const closeEditModal = () => closeAuthModal(editModal);
        editModal.querySelector('#close-edit-modal').onclick = closeEditModal;
        if (window.AccessibleModal) {
            window.AccessibleModal.open(editModal, { onClose: closeEditModal });
        }
        const form = editModal.querySelector('#oauth-edit-form');
        const submitBtn = editModal.querySelector('#oauth-edit-submit');
        const nameInput = editModal.querySelector('#oauth-edit-name');
        const urisInput = editModal.querySelector('#oauth-edit-uris');
        const descInput = editModal.querySelector('#oauth-edit-description');
        const logoInput = editModal.querySelector('#oauth-edit-logo');
        const original = { client_name: '', redirect_uris: '', description: '', logo_url: '' };
        const resetSubmit = () => {
            submitBtn.disabled = false;
            submitBtn.innerHTML = '<i class="fas fa-check"></i> 保存修改';
        };
        try {
            const res = await fetch(`${API_ENDPOINTS.oauthAdmin}?action=detail&client_id=${encodeURIComponent(clientId)}`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const d = await res.json();
            if (!d.success) {
                closeAuthModal(editModal);
                showNotification(d.error, 'error');
                return;
            }
            const c = d.client;
            editModal.querySelector('#oauth-edit-client-id').value = c.client_id || clientId;
            original.client_name = c.client_name || '';
            original.redirect_uris = c.redirect_uris || '';
            original.description = c.description || '';
            original.logo_url = c.logo_url || '';
            nameInput.value = original.client_name;
            urisInput.value = original.redirect_uris;
            descInput.value = original.description;
            logoInput.value = original.logo_url;
            resetSubmit();
        } catch (e) {
            closeAuthModal(editModal);
            showNotification('加载客户端信息失败: ' + e.message, 'error');
            return;
        }
        form.onsubmit = async (e) => {
            e.preventDefault();
            const name = nameInput.value.trim();
            const uris = urisInput.value.trim();
            if (!name || !uris) { showNotification('请填写必填项', 'error'); return; }
            const desc = descInput.value.trim();
            const logo = logoInput.value.trim();
            const payload = { action: 'update', client_id: clientId };
            let changed = 0;
            if (name !== original.client_name) { payload.client_name = name; changed++; }
            if (uris !== original.redirect_uris) { payload.redirect_uris = uris; changed++; }
            if (desc !== original.description) { payload.description = desc; changed++; }
            if (logo !== original.logo_url) { payload.logo_url = logo; changed++; }
            if (changed === 0) { showNotification('未做任何修改', 'info'); return; }
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 保存中...';
            try {
                const res = await fetch(API_ENDPOINTS.oauthAdmin, {
                    method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                    body: JSON.stringify(payload)
                });
                const d = await res.json();
                if (d.success) {
                    closeAuthModal(editModal);
                    showNotification(d.message || '更新成功', 'success');
                    loadClients();
                } else {
                    showNotification(d.error, 'error');
                    resetSubmit();
                }
            } catch (err) {
                showNotification('保存失败: ' + err.message, 'error');
                resetSubmit();
            }
        };
    }
    function bindActionButtons(container) {
        container.querySelectorAll('.oauth-action-btn').forEach(btn => {
            btn.onclick = async () => {
                if (btn.disabled) return;
                btn.disabled = true;
                const action = btn.dataset.action;
                const clientId = btn.dataset.id;
                    if (action === 'detail') {
                        const clientName = btn.dataset.name;
                        const detailModal = document.createElement('div');
                        detailModal.className = 'auth-modal';
                        detailModal.innerHTML = `
                            <div class="auth-box oauth-detail-box">
                                <button id="close-detail-modal" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button>
                                <div class="oauth-detail-header">
                                    <h2 class="auth-title"><i class="fas fa-info-circle"></i> ${escapeHtml(clientName)}</h2>
                                    <span id="oauth-detail-status"></span>
                                </div>
                                <div id="oauth-detail-body" class="oauth-detail-loading">
                                    ${renderPrismLoaderMarkup({ icon: 'fas fa-plug', text: '正在加载客户端详情', size: 'sm' })}
                                </div>
                            </div>
                        `;
                        document.body.appendChild(detailModal);
                        const closeDetailModal = () => closeAuthModal(detailModal);
                        detailModal.querySelector('#close-detail-modal').onclick = closeDetailModal;
                        if (window.AccessibleModal) {
                            window.AccessibleModal.open(detailModal, { onClose: closeDetailModal });
                        }
                        const bodyEl = detailModal.querySelector('#oauth-detail-body');
                        try {
                            const res = await fetch(`${API_ENDPOINTS.oauthAdmin}?action=detail&client_id=${encodeURIComponent(clientId)}`, {
                                headers: { 'Authorization': `Bearer ${token}` }
                            });
                            const d = await res.json();
                            if (!d.success) {
                                closeAuthModal(detailModal);
                                showNotification(d.error, 'error');
                                return;
                            }
                            const authzStatusMap = {
                                success: { text: '已授权', cls: 'oauth-detail-active' },
                                pending: { text: '待兑换', cls: 'oauth-detail-pending' },
                                denied: { text: '已拒绝', cls: 'oauth-detail-denied' },
                                expired: { text: '已过期', cls: 'oauth-detail-expired' },
                                failed: { text: '失败', cls: 'oauth-detail-failed' }
                            };
                            const authzErrorMap = {
                                access_denied: '用户拒绝授权',
                                code_expired: '授权码过期',
                                invalid_client: '客户端校验失败',
                                redirect_uri_mismatch: '回调地址不匹配',
                                pkce_required: '缺少 code_verifier',
                                pkce_failed: 'PKCE 校验失败',
                                user_not_found: '用户不存在'
                            };
                            const authRows = (d.recentAuthorizations && d.recentAuthorizations.length > 0)
                                ? d.recentAuthorizations.map(a => {
                                    const st = authzStatusMap[a.status] || { text: a.status || '-', cls: 'oauth-detail-expired' };
                                    const note = a.error_code
                                        ? `<span class="oauth-detail-note-error" title="${escapeHtml(a.error_code)}">${escapeHtml(authzErrorMap[a.error_code] || a.error_code)}</span>`
                                        : (a.ip ? `<code class="oauth-detail-code oauth-detail-note-ip" title="${escapeHtml(a.ip)}">${escapeHtml(shortenIpForDisplay(a.ip))}</code>` : '-');
                                    const displayName = a.nickname || a.email || '-';
                                    const scopes = String(a.scope || '').split(/\s+/).filter(Boolean);
                                    const scopeHtml = scopes.length
                                        ? scopes.map(s => `<span class="oauth-detail-scope">${escapeHtml(s)}</span>`).join('')
                                        : '<span class="oauth-detail-scope">-</span>';
                                    return `
                                    <tr>
                                        <td data-label="用户"><span class="oauth-detail-user" title="${escapeHtml(displayName)}">${escapeHtml(displayName)}</span></td>
                                        <td data-label="Scope"><span class="oauth-detail-scopes">${scopeHtml}</span></td>
                                        <td data-label="状态"><span class="oauth-detail-status ${st.cls}">${st.text}</span></td>
                                        <td data-label="时间" class="oauth-detail-time">${formatServerDateTime(a.created_at, {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</td>
                                        <td data-label="备注">${note}</td>
                                    </tr>
                                `;
                                }).join('')
                                : '<tr class="oauth-detail-empty-row"><td colspan="5" class="oauth-detail-empty">暂无授权记录</td></tr>';
                            const c = d.client;
                            const statusEl = detailModal.querySelector('#oauth-detail-status');
                            if (statusEl) {
                                statusEl.className = `oauth-status-badge ${c.is_active ? 'oauth-status-active' : 'oauth-status-inactive'}`;
                                statusEl.textContent = c.is_active ? '● 启用' : '● 禁用';
                            }
                            bodyEl.classList.remove('oauth-detail-loading');
                            bodyEl.innerHTML = `
                                <div class="oauth-detail-info">
                                    <div class="oauth-meta-row"><i class="fas fa-fingerprint"></i><span class="oauth-detail-label">Client ID</span><code class="oauth-code">${escapeHtml(c.client_id)}</code></div>
                                    <div class="oauth-meta-row"><i class="fas fa-link"></i><span class="oauth-detail-label">回调地址</span><code class="oauth-code oauth-code-uri">${escapeHtml(c.redirect_uris)}</code></div>
                                    ${c.description ? `<div class="oauth-meta-row"><i class="fas fa-align-left"></i><span class="oauth-detail-label">描述</span><span>${escapeHtml(c.description)}</span></div>` : ''}
                                    ${c.logo_url ? `<div class="oauth-meta-row"><i class="fas fa-image"></i><span class="oauth-detail-label">Logo</span><code class="oauth-code oauth-code-uri">${escapeHtml(c.logo_url)}</code></div>` : ''}
                                </div>
                                <h3 class="oauth-detail-section-title"><i class="fas fa-history"></i> 最近授权记录 <span class="oauth-detail-badge">20</span></h3>
                                <div class="oauth-detail-table-wrap">
                                    <table class="oauth-detail-table">
                                        <thead><tr><th>用户</th><th>Scope</th><th>状态</th><th>时间</th><th>备注</th></tr></thead>
                                        <tbody>${authRows}</tbody>
                                    </table>
                                </div>
                            `;
                        } catch (e) {
                            closeAuthModal(detailModal);
                            showNotification('加载详情失败: ' + e.message, 'error');
                        }
                        finally { btn.disabled = false; }
                    } else if (action === 'edit') {
                        await openClientEditModal(clientId);
                        btn.disabled = false;
                    } else if (action === 'toggle') {
                        try {
                            const res = await fetch(API_ENDPOINTS.oauthAdmin, {
                                method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                                body: JSON.stringify({ action: 'toggle', client_id: clientId })
                            });
                            const d = await res.json();
                            if (d.success) { showNotification(d.is_active ? '客户端已启用' : '客户端已禁用', 'success'); loadClients(); }
                            else showNotification(d.error, 'error');
                        } catch (e) { showNotification('操作失败: ' + e.message, 'error'); }
                        finally { btn.disabled = false; }
                    } else if (action === 'secret') {
                        if (!await showConfirmation({ title: '重置密钥', message: '重置密钥后旧密钥将立即失效，所有使用该密钥的应用需要更新配置。<br><br>确认重置？', confirmText: '确认重置', confirmClass: 'danger' })) { btn.disabled = false; return; }
                        try {
                            const res = await fetch(API_ENDPOINTS.oauthAdmin, {
                                method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                                body: JSON.stringify({ action: 'reset_secret', client_id: clientId })
                            });
                            const d = await res.json();
                            if (d.success) {
                                const secModal = document.createElement('div');
                                secModal.className = 'auth-modal';
                                secModal.innerHTML = `<div class="auth-box" style="max-width:520px;"><button id="close-sec-modal" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button><h2 class="auth-title"><i class="fas fa-key"></i> 新密钥</h2><div class="oauth-warning-box"><i class="fas fa-exclamation-triangle"></i><p>请立即复制并妥善保管，此密钥仅展示一次！</p></div><div class="oauth-cred-box"><code class="oauth-secret-code">${escapeHtml(d.client_secret)}</code></div><button id="copy-sec-btn" class="primary-btn full-width"><i class="fas fa-copy"></i> 复制密钥</button></div></div>`;
                                document.body.appendChild(secModal);
                                const closeSecModal = () => closeAuthModal(secModal);
                                secModal.querySelector('#close-sec-modal').onclick = closeSecModal;
                                if (window.AccessibleModal) {
                                    window.AccessibleModal.open(secModal, { onClose: closeSecModal });
                                }
                                secModal.querySelector('#copy-sec-btn').onclick = () => { navigator.clipboard.writeText(d.client_secret); showNotification('已复制', 'success'); };
                            } else { showNotification(d.error, 'error'); }
                        } catch (e) { showNotification('操作失败: ' + e.message, 'error'); }
                        finally { btn.disabled = false; }
                    } else if (action === 'revoke') {
                        if (!await showConfirmation({ title: '撤销令牌', message: '确认撤销该客户端的所有活跃令牌？<br><br>所有已授权用户需要重新登录。', confirmText: '确认撤销', confirmClass: 'danger' })) { btn.disabled = false; return; }
                        try {
                            const res = await fetch(API_ENDPOINTS.oauthAdmin, {
                                method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                                body: JSON.stringify({ action: 'revoke_tokens', client_id: clientId })
                            });
                            const d = await res.json();
                            if (d.success) { showNotification(d.message, 'success'); loadClients(); }
                            else showNotification(d.error, 'error');
                        } catch (e) { showNotification('操作失败: ' + e.message, 'error'); }
                        finally { btn.disabled = false; }
                    } else if (action === 'delete') {
                        if (!await showConfirmation({ title: '删除客户端', message: '删除客户端将同时删除其所有授权码和令牌。<br><br>确认删除？', confirmText: '确认删除', confirmClass: 'danger' })) { btn.disabled = false; return; }
                        try {
                            const res = await fetch(API_ENDPOINTS.oauthAdmin, {
                                method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                                body: JSON.stringify({ action: 'delete', client_id: clientId })
                            });
                            const d = await res.json();
                            if (d.success) { showNotification('客户端已删除', 'success'); loadClients(); }
                            else showNotification(d.error, 'error');
                        } catch (e) { showNotification('操作失败: ' + e.message, 'error'); }
                        finally { btn.disabled = false; }
                    }
                };
            });
    }
    async function loadClients() {
        currentCursor = null;
        loadMoreBtn.style.display = 'none';
        listEl.innerHTML = `<div class="oauth-loading-state">${renderPrismLoaderMarkup({ icon: 'fas fa-cubes', text: '正在加载 OAuth 客户端', size: 'sm', ghostRows: 2 })}</div>`;
        try {
            const res = await fetch(`${API_ENDPOINTS.oauthAdmin}?action=list`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const data = await res.json();
            if (!data.success) {
                listEl.innerHTML = `<div class="oauth-error-state"><i class="fas fa-exclamation-circle"></i>${escapeHtml(data.error)}</div>`;
                return;
            }
            if (!data.clients || data.clients.length === 0) {
                listEl.innerHTML = '<div class="oauth-empty-state"><i class="fas fa-plug"></i><p>暂无 OAuth 客户端</p><span>点击“新建”创建第一个 OAuth2 应用（支持 Authorization Code + PKCE）</span></div>';
                return;
            }
            listEl.innerHTML = '';
            listEl.appendChild(renderClientCards(data.clients));
            currentCursor = data.next_cursor;
            loadMoreBtn.style.display = data.has_more ? '' : 'none';
        } catch (e) {
            listEl.innerHTML = `<div class="oauth-error-state"><i class="fas fa-exclamation-circle"></i>加载失败: ${escapeHtml(e.message)}</div>`;
        }
    }
    async function loadMoreClients() {
        if (!currentCursor) return;
        loadMoreBtn.disabled = true;
        loadMoreBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 加载中...';
        try {
            const res = await fetch(`${API_ENDPOINTS.oauthAdmin}?action=list&cursor=${encodeURIComponent(currentCursor)}`, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const data = await res.json();
            if (!data.success) { showNotification(data.error, 'error'); return; }
            if (data.clients && data.clients.length > 0) {
                listEl.appendChild(renderClientCards(data.clients));
            }
            currentCursor = data.next_cursor;
            loadMoreBtn.style.display = data.has_more ? '' : 'none';
        } catch (e) { showNotification('加载更多失败: ' + e.message, 'error'); }
        finally {
            loadMoreBtn.disabled = false;
            loadMoreBtn.innerHTML = '<i class="fas fa-chevron-down"></i> 加载更多';
        }
    }
    loadMoreBtn.onclick = loadMoreClients;
    modal.querySelector('#oauth-refresh-btn').onclick = loadClients;
    modal.querySelector('#oauth-cleanup-btn').onclick = async () => {
        const cleanupBtn = modal.querySelector('#oauth-cleanup-btn');
        if (cleanupBtn.disabled) return;
        const confirmed = await showConfirmation({
            title: '清理过期数据',
            message: '确定清理所有已过期的授权码和令牌吗？<br><br>此操作不可撤销，但不会影响有效数据。',
            confirmText: '确认清理',
            confirmClass: 'danger'
        });
        if (!confirmed) return;
        cleanupBtn.disabled = true;
        try {
            const res = await fetch(API_ENDPOINTS.oauthAdmin, {
                method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                body: JSON.stringify({ action: 'cleanup' })
            });
            const d = await res.json();
            showNotification(d.message || '清理完成', d.success ? 'success' : 'error');
        } catch (e) { showNotification('清理失败: ' + e.message, 'error'); }
        finally { cleanupBtn.disabled = false; }
    };
    modal.querySelector('#oauth-create-btn').onclick = () => {
        const createModal = document.createElement('div');
        createModal.className = 'auth-modal';
        createModal.innerHTML = `
            <div class="auth-box oauth-form-box">
                <button id="close-create-modal" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button>
                <h2 class="auth-title"><i class="fas fa-plus"></i> 新建客户端</h2>
                <form id="oauth-create-form">
                    <div class="form-group"><label>客户端名称 <span style="color:var(--accent-color);">*</span></label><div class="input-with-icon"><i class="fas fa-tag"></i><input type="text" id="oauth-client-name" class="form-control" placeholder="如：XX社区、XX助手" required></div></div>
                    <div class="form-group"><label>回调地址 (Redirect URI) <span style="color:var(--accent-color);">*</span></label><textarea id="oauth-redirect-uris" class="form-control" rows="3" placeholder="多个地址用英文逗号分隔&#10;如: https://example.com/callback, http://localhost:3000/auth" required></textarea><div class="oauth-form-hint"><i class="fas fa-info-circle"></i> 第三方应用接收授权码的 URL，支持多个</div></div>
                    <div class="form-group"><label>描述</label><div class="input-with-icon"><i class="fas fa-align-left"></i><input type="text" id="oauth-description" class="form-control" placeholder="应用简介（可选）"></div></div>
                    <div class="form-group"><label>Logo URL</label><div class="input-with-icon"><i class="fas fa-image"></i><input type="url" id="oauth-logo-url" class="form-control" placeholder="https://example.com/logo.png（可选）"></div></div>
                    <button type="submit" class="primary-btn full-width"><i class="fas fa-check"></i> 创建</button>
                </form>
            </div>`;
        document.body.appendChild(createModal);
        const closeCreateModal = () => closeAuthModal(createModal);
        createModal.querySelector('#close-create-modal').onclick = closeCreateModal;
        if (window.AccessibleModal) {
            window.AccessibleModal.open(createModal, { onClose: closeCreateModal });
        }
        createModal.querySelector('#oauth-create-form').onsubmit = async (e) => {
            e.preventDefault();
            const name = createModal.querySelector('#oauth-client-name').value.trim();
            const uris = createModal.querySelector('#oauth-redirect-uris').value.trim();
            const desc = createModal.querySelector('#oauth-description').value.trim();
            const logo = createModal.querySelector('#oauth-logo-url').value.trim();
            if (!name || !uris) { showNotification('请填写必填项', 'error'); return; }
            const btn = createModal.querySelector('button[type="submit"]');
            btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 创建中...';
            try {
                const res = await fetch(API_ENDPOINTS.oauthAdmin, {
                    method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                    body: JSON.stringify({ action: 'create', client_name: name, redirect_uris: uris, description: desc, logo_url: logo })
                });
                const d = await res.json();
                if (d.success) {
                    closeAuthModal(createModal);
                    const resultModal = document.createElement('div');
                    resultModal.className = 'auth-modal';
                    resultModal.innerHTML = `<div class="auth-box" style="max-width:520px;"><button id="close-result" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button><div class="oauth-success-header"><div class="oauth-success-icon"><i class="fas fa-check"></i></div><h2 class="oauth-success-title">客户端创建成功</h2></div><div class="oauth-warning-box"><i class="fas fa-exclamation-triangle"></i><p>请立即复制并妥善保管，client_secret 仅此一次展示！</p></div><div class="oauth-cred-result"><div class="oauth-cred-item"><div class="oauth-cred-label">Client ID</div><div class="oauth-cred-value">${escapeHtml(d.client.client_id)}</div></div><div class="oauth-cred-item"><div class="oauth-cred-label">Client Secret</div><div class="oauth-cred-value">${escapeHtml(d.client.client_secret)}</div></div></div><div class="oauth-cred-actions"><button id="copy-oauth-cred-btn" class="primary-btn full-width"><i class="fas fa-copy"></i> 复制凭证</button><button id="close-result2" class="secondary-btn full-width" style="margin-top:0.5rem;">关闭</button></div></div>`;
                    document.body.appendChild(resultModal);
                    const closeResultModal = () => closeAuthModal(resultModal);
                    resultModal.querySelector('#close-result').onclick = closeResultModal;
                    resultModal.querySelector('#close-result2').onclick = closeResultModal;
                    if (window.AccessibleModal) {
                        window.AccessibleModal.open(resultModal, { onClose: closeResultModal });
                    }
                    resultModal.querySelector('#copy-oauth-cred-btn').onclick = () => {
                        const cred = `Client ID: ${d.client.client_id}\nClient Secret: ${d.client.client_secret}`;
                        navigator.clipboard.writeText(cred);
                        showNotification('已复制到剪贴板', 'success');
                    };
                    loadClients();
                } else {
                    showNotification(d.error, 'error');
                    btn.disabled = false; btn.innerHTML = '<i class="fas fa-check"></i> 创建';
                }
            } catch (e) {
                showNotification('创建失败: ' + e.message, 'error');
                btn.disabled = false; btn.innerHTML = '<i class="fas fa-check"></i> 创建';
            }
        };
    };
    await loadClients();
}

async function showAdminRiskModal() {
    const modal = document.createElement('div');
    modal.className = 'auth-modal admin-risk-modal';
    modal.innerHTML = `
        <div class="auth-box">
            <div class="risk-modal-header">
                <div class="risk-header-title-wrap">
                    <div class="risk-header-icon"><i class="fas fa-shield-alt"></i></div>
                    <div class="risk-header-text">
                        <h2 class="auth-title">风控审计</h2>
                        <p class="risk-header-subtitle">跨账号换号、目录接力与异常扫库监测</p>
                    </div>
                </div>
                <div class="risk-header-actions">
                    <div class="risk-window-switch" role="group" aria-label="时间窗口">
                        <button type="button" class="risk-win-btn active" data-win="24h">近 24 小时</button>
                        <button type="button" class="risk-win-btn" data-win="7d">近 7 天</button>
                    </div>
                    <button type="button" id="risk-refresh-btn" class="risk-icon-btn" title="刷新数据">
                        <i class="fas fa-sync-alt"></i>
                    </button>
                    <button type="button" id="close-risk-modal" class="close-modal-btn" title="关闭" aria-label="关闭">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
            </div>

            <div id="risk-migration-banner" class="risk-migration-banner"></div>
            <div id="risk-summary" class="risk-kpi-grid"></div>

            <div class="risk-tabs" role="tablist">
                <button type="button" class="risk-tab-btn active" data-tab="devices" role="tab">
                    <i class="fas fa-laptop"></i>
                    <span>同设备多号</span>
                    <span class="risk-tab-badge" data-cnt="devices">0</span>
                </button>
                <button type="button" class="risk-tab-btn" data-tab="relays" role="tab">
                    <i class="fas fa-people-arrows"></i>
                    <span>目录接力</span>
                    <span class="risk-tab-badge" data-cnt="relays">0</span>
                </button>
                <button type="button" class="risk-tab-btn" data-tab="scanners" role="tab">
                    <i class="fas fa-crosshairs"></i>
                    <span>跨目录扫描</span>
                    <span class="risk-tab-badge" data-cnt="scanners">0</span>
                </button>
            </div>

            <div id="risk-rule-hint" class="risk-rule-hint"></div>

            <div id="risk-content" class="risk-content-area">
                <div class="risk-loading-state">${renderPrismLoaderMarkup({ icon: 'fas fa-shield-halved', text: '正在分析下载日志', accent: 'warning', ghostRows: 2 })}</div>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    const closeRiskModal = () => closeAuthModal(modal);
    modal.querySelector('#close-risk-modal').onclick = closeRiskModal;
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closeRiskModal });
    }

    let currentWindow = '24h';
    let currentTab = 'devices';
    let canBan = false;
    let migrationRequired = false;
    let migrationHint = '';
    let noCookieDownloads = null;

    const createEmptyTabState = () => ({
        loaded: false,
        loading: false,
        items: [],
        hasMore: false,
        nextCursor: null,
        error: null
    });
    let tabStates = {
        devices: createEmptyTabState(),
        relays: createEmptyTabState(),
        scanners: createEmptyTabState()
    };
    let requestSeq = 0;

    let currentThresholds = {
        deviceMinAccounts: 2,
        deviceMinDownloads: 12,
        relayUserMinDownloads: 12,
        relayDirMinUniqueFiles: 18,
        relayMinUniqueness: 0.85,
        scannerMinDownloads: 18,
        scannerMinDirs: 5,
        scannerUnverifiedMinDownloads: 8,
        scannerUnverifiedMinDirs: 4,
        scannerHighHighlight: 20
    };
    const getTabHint = (tabName) => {
        const t = currentThresholds;
        if (tabName === 'relays') {
            return `同一目录下存在 ≥ 2 个高用量账号（单号 ≥ ${t.relayUserMinDownloads} 次）、合计去重 ≥ ${t.relayDirMinUniqueFiles} 文件且去重率 ≥ ${Math.round((t.relayMinUniqueness || 0.85) * 100)}%（互不重叠分工扫库特征）。`;
        }
        if (tabName === 'scanners') {
            return `窗口内下载 ≥ ${t.scannerMinDownloads} 次且跨 ≥ ${t.scannerMinDirs} 个目录（未核验账号 ≥ ${t.scannerUnverifiedMinDownloads} 次且跨 ≥ ${t.scannerUnverifiedMinDirs ?? t.scannerMinDirs} 个目录），结合批量记录、设备数、IP 数与注册时间综合研判。`;
        }
        return `同一浏览器设备凭证（HttpOnly Cookie）下关联 ≥ ${t.deviceMinAccounts} 个普通账号且合计下载 ≥ ${t.deviceMinDownloads} 次；单号正常批量下载不会上榜。`;
    };
    const updateRuleHint = () => {
        const hintEl = modal.querySelector('#risk-rule-hint');
        if (hintEl) {
            hintEl.innerHTML = `<i class="fas fa-info-circle"></i><span>${escapeHtml(getTabHint(currentTab))}</span>`;
        }
    };

    const fmtTime = (raw) => {
        if (!raw) return '-';
        try {
            const iso = String(raw).includes('T') ? String(raw) : String(raw).replace(' ', 'T') + 'Z';
            const d = new Date(iso);
            if (Number.isNaN(d.getTime())) return String(raw);
            return d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
        } catch {
            return String(raw);
        }
    };

    const formatIps = (ips) => {
        if (!Array.isArray(ips) || ips.length === 0) return '-';
        return ips.map(ip => shortenIpForDisplay(ip)).join(', ');
    };

    const avatarLetter = (u) => {
        const src = String(u.nickname || u.email || '?').trim();
        return escapeHtml((src[0] || '?').toUpperCase());
    };

    const formatCountLabel = (st) => {
        if (!st || !st.loaded) return '—';
        return st.hasMore ? `${st.items.length}+` : String(st.items.length);
    };

    const markBannedLocally = (bannedIds) => {
        const idSet = new Set((bannedIds || []).map(Number));
        if (idSet.size === 0) return;
        for (const key of ['devices', 'relays']) {
            for (const group of tabStates[key].items) {
                for (const u of (group.users || [])) {
                    if (idSet.has(Number(u.id))) u.is_banned = true;
                }
            }
        }
        for (const u of tabStates.scanners.items) {
            if (idSet.has(Number(u.id))) u.is_banned = true;
        }
    };

    const switchTab = (tabName) => {
        currentTab = tabName;
        modal.querySelectorAll('.risk-tab-btn').forEach(b => {
            b.classList.toggle('active', b.dataset.tab === currentTab);
        });
        modal.querySelectorAll('.risk-kpi-card[data-jump-tab]').forEach(c => {
            c.classList.toggle('is-active', c.dataset.jumpTab === currentTab);
        });
        updateRuleHint();
        renderTab();
    };

    const batchBanUsers = async (userIds, reason, triggerBtn) => {
        const ids = [...new Set(userIds.map(n => parseInt(n, 10)).filter(n => Number.isFinite(n) && n > 0))];
        if (ids.length === 0) {
            showNotification('没有可封禁的普通用户', 'info');
            return;
        }
        const confirmed = await showConfirmation({
            title: ids.length === 1 ? '确认封禁用户' : `确认批量封禁 ${ids.length} 个账号`,
            message: `确定要封禁选中的 <strong>${ids.length}</strong> 个账号吗？<br><small>原因：${escapeHtml(reason)}</small>`,
            confirmText: '确认封禁',
            confirmClass: 'danger'
        });
        if (!confirmed) return;
        const oldHtml = triggerBtn.innerHTML;
        triggerBtn.disabled = true;
        triggerBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 处理中';
        try {
            const res = await fetch(API_ENDPOINTS.adminRisk, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                body: JSON.stringify({ action: 'batch_ban', user_ids: ids, reason })
            });
            const result = await res.json();
            if (!res.ok || !result.success) throw new Error(result.error || '封禁失败');
            showNotification(result.message || '封禁成功', 'success');
            markBannedLocally(result.bannedIds || ids);
            renderTab();
        } catch (err) {
            showNotification(err.message || '封禁失败', 'error');
            triggerBtn.disabled = false;
            triggerBtn.innerHTML = oldHtml;
        }
    };

    const renderSummary = () => {
        const dSt = tabStates.devices;
        const rSt = tabStates.relays;
        const sSt = tabStates.scanners;
        const dHasAlert = dSt.loaded && dSt.items.length > 0;
        const rHasAlert = rSt.loaded && rSt.items.length > 0;
        const sHasAlert = sSt.loaded && sSt.items.length > 0;

        const summaryEl = modal.querySelector('#risk-summary');
        summaryEl.innerHTML = `
            <div class="risk-kpi-card is-clickable risk-kpi-danger ${dHasAlert ? 'has-alert' : ''} ${currentTab === 'devices' ? 'is-active' : ''}" data-jump-tab="devices">
                <div class="risk-kpi-meta">
                    <div class="risk-kpi-label">同设备多号</div>
                    <div class="risk-kpi-value ${!dSt.loaded ? 'is-unloaded' : ''}">${formatCountLabel(dSt)}</div>
                </div>
                <div class="risk-kpi-icon"><i class="fas fa-laptop"></i></div>
            </div>
            <div class="risk-kpi-card is-clickable risk-kpi-danger ${rHasAlert ? 'has-alert' : ''} ${currentTab === 'relays' ? 'is-active' : ''}" data-jump-tab="relays">
                <div class="risk-kpi-meta">
                    <div class="risk-kpi-label">疑似目录接力</div>
                    <div class="risk-kpi-value ${!rSt.loaded ? 'is-unloaded' : ''}">${formatCountLabel(rSt)}</div>
                </div>
                <div class="risk-kpi-icon"><i class="fas fa-people-arrows"></i></div>
            </div>
            <div class="risk-kpi-card is-clickable risk-kpi-warning ${sHasAlert ? 'has-alert' : ''} ${currentTab === 'scanners' ? 'is-active' : ''}" data-jump-tab="scanners">
                <div class="risk-kpi-meta">
                    <div class="risk-kpi-label">跨目录满额号</div>
                    <div class="risk-kpi-value ${!sSt.loaded ? 'is-unloaded' : ''}">${formatCountLabel(sSt)}</div>
                </div>
                <div class="risk-kpi-icon"><i class="fas fa-crosshairs"></i></div>
            </div>
            <div class="risk-kpi-card risk-kpi-neutral">
                <div class="risk-kpi-meta">
                    <div class="risk-kpi-label">无 Cookie 下载</div>
                    <div class="risk-kpi-value ${noCookieDownloads === null ? 'is-unloaded' : ''}">${noCookieDownloads === null ? '—' : noCookieDownloads}</div>
                </div>
                <div class="risk-kpi-icon"><i class="fas fa-cookie-bite"></i></div>
            </div>
        `;
        summaryEl.querySelectorAll('[data-jump-tab]').forEach(card => {
            card.addEventListener('click', () => switchTab(card.dataset.jumpTab));
        });

        const setBadge = (key, st) => {
            const el = modal.querySelector(`[data-cnt="${key}"]`);
            if (!el) return;
            el.textContent = formatCountLabel(st);
            el.classList.toggle('has-items', st.loaded && st.items.length > 0);
        };
        setBadge('devices', dSt);
        setBadge('relays', rSt);
        setBadge('scanners', sSt);

        const banner = modal.querySelector('#risk-migration-banner');
        if (migrationRequired) {
            banner.classList.add('visible');
            banner.innerHTML = `<i class="fas fa-exclamation-triangle"></i><span>${escapeHtml(migrationHint || '需先执行 D1 迁移脚本')}</span>`;
        } else {
            banner.classList.remove('visible');
        }
    };

    const renderEmptyState = (title, desc) => `
        <div class="risk-empty-state">
            <div class="risk-empty-icon"><i class="fas fa-check-circle"></i></div>
            <div class="risk-empty-title">${escapeHtml(title)}</div>
            <div class="risk-empty-desc">${escapeHtml(desc)}</div>
        </div>
    `;

    const renderUserRow = (u, canBanFlag, reasonText) => {
        const bannedTag = u.is_banned
            ? '<span class="status-badge rejected" style="font-size:0.7rem;"><i class="fas fa-ban"></i> 已封禁</span>'
            : '';
        const banBtn = canBanFlag && !u.is_banned
            ? `<button type="button" class="risk-ban-btn risk-ban-one" data-uid="${u.id}" data-reason="${escapeHtml(reasonText)}"><i class="fas fa-ban"></i> 封禁</button>`
            : '';
        const chips = [
            `<span class="risk-chip"><i class="fas fa-download"></i>下载 ${u.download_count}（去重 ${u.unique_files}）</span>`
        ];
        if (u.unique_dirs) chips.push(`<span class="risk-chip"><i class="fas fa-folder"></i>${u.unique_dirs} 目录</span>`);
        if (u.ips && u.ips.length) chips.push(`<span class="risk-chip"><i class="fas fa-network-wired"></i>${escapeHtml(formatIps(u.ips))}</span>`);
        if (u.first_at && u.last_at) {
            chips.push(`<span class="risk-chip"><i class="fas fa-clock"></i>${escapeHtml(fmtTime(u.first_at))} ~ ${escapeHtml(fmtTime(u.last_at))}</span>`);
        } else if (u.last_at) {
            chips.push(`<span class="risk-chip"><i class="fas fa-clock"></i>最近 ${escapeHtml(fmtTime(u.last_at))}</span>`);
        }

        return `
            <div class="risk-member-row">
                <div class="risk-member-main">
                    <div class="risk-avatar ${u.is_banned ? 'is-banned' : ''}">${avatarLetter(u)}</div>
                    <div class="risk-member-info">
                        <div class="risk-member-name-line">
                            <span class="risk-member-nickname">${escapeHtml(u.nickname || u.email)}</span>
                            <span class="risk-member-account">${escapeHtml(u.email)}${u.school_id ? ` · ${escapeHtml(u.school_id)}` : ''}</span>
                            ${bannedTag}
                        </div>
                        <div class="risk-member-chips">${chips.join('')}</div>
                    </div>
                </div>
                ${banBtn ? `<div>${banBtn}</div>` : ''}
            </div>
        `;
    };

    const renderFooter = (st) => {
        if (!st.loaded || st.items.length === 0) return '';
        if (st.hasMore) {
            return `
                <div class="risk-load-more-wrap">
                    <button type="button" id="risk-load-more-btn" class="risk-load-more-btn" ${st.loading ? 'disabled' : ''}>
                        ${st.loading
                            ? '<i class="fas fa-spinner fa-spin"></i><span>加载中...</span>'
                            : `<i class="fas fa-chevron-down"></i><span>已加载 ${st.items.length} 项 · 加载更多</span>`}
                    </button>
                </div>
            `;
        }
        return `<div class="risk-load-more-wrap"><span class="risk-list-end">已显示全部 ${st.items.length} 项</span></div>`;
    };

    const renderTab = () => {
        const container = modal.querySelector('#risk-content');
        const st = tabStates[currentTab];
        if (!st) return;

        if (!st.loaded && st.loading) {
            container.innerHTML = `<div class="risk-loading-state">${renderPrismLoaderMarkup({ icon: 'fas fa-shield-halved', text: '正在分析下载日志', accent: 'warning', ghostRows: 2 })}</div>`;
            return;
        }
        if (st.error && st.items.length === 0) {
            container.innerHTML = `<div class="risk-error-state"><i class="fas fa-exclamation-circle" style="font-size:1.6rem;"></i><div>加载失败：${escapeHtml(st.error)}</div></div>`;
            return;
        }

        const list = st.items || [];
        let html = '';

        if (currentTab === 'devices') {
            if (list.length === 0) {
                html = renderEmptyState('未发现同设备多号异常', '当前时间窗口内没有设备在切换多个账号后高频下载，一切正常。');
            } else {
                html = list.map(dev => {
                    const unbannedIds = dev.users.filter(u => !u.is_banned).map(u => u.id);
                    const batchBtn = canBan && unbannedIds.length > 0
                        ? `<button type="button" class="risk-ban-btn is-solid risk-ban-group" data-uids="${unbannedIds.join(',')}" data-reason="风控审计：同设备多号接力 (${dev.device_id.slice(0, 8)})"><i class="fas fa-ban"></i> 封禁未封账号 (${unbannedIds.length})</button>`
                        : '';
                    return `
                        <div class="risk-group-card">
                            <div class="risk-group-header">
                                <div class="risk-group-title-block">
                                    <div class="risk-group-title">
                                        <i class="fas fa-laptop"></i>
                                        <span>共享设备</span>
                                        <span class="risk-code-id">#${escapeHtml(dev.device_id.slice(0, 10))}</span>
                                    </div>
                                    <div class="risk-pill-row">
                                        <span class="risk-pill is-danger">${dev.account_count} 个账号</span>
                                        <span class="risk-pill is-warning">共 ${dev.download_count} 次下载</span>
                                        <span class="risk-pill">去重 ${dev.unique_files} 文件</span>
                                        <span class="risk-pill">${dev.unique_dirs} 个目录</span>
                                        <span class="risk-pill">${dev.ip_count} 个 IP</span>
                                    </div>
                                </div>
                                ${batchBtn ? `<div>${batchBtn}</div>` : ''}
                            </div>
                            <div class="risk-member-list">
                                ${dev.users.map(u => renderUserRow(u, canBan, `风控审计：同设备多号切换 (${dev.device_id.slice(0, 8)})`)).join('')}
                            </div>
                        </div>
                    `;
                }).join('');
            }
        } else if (currentTab === 'relays') {
            if (list.length === 0) {
                html = renderEmptyState('未发现目录跨号接力', '当前时间窗口内没有目录出现多个高用量账号互补分工扫库的现象。');
            } else {
                html = list.map(dir => {
                    const unbannedIds = dir.users.filter(u => !u.is_banned).map(u => u.id);
                    const ratioPct = Math.round((dir.uniqueness_ratio || 0) * 100);
                    const batchBtn = canBan && unbannedIds.length > 0
                        ? `<button type="button" class="risk-ban-btn is-solid risk-ban-group" data-uids="${unbannedIds.join(',')}" data-reason="风控审计：目录跨号接力爬取 (${dir.parent_path})"><i class="fas fa-ban"></i> 封禁该组 (${unbannedIds.length})</button>`
                        : '';
                    return `
                        <div class="risk-group-card">
                            <div class="risk-group-header">
                                <div class="risk-group-title-block">
                                    <div class="risk-group-title">
                                        <i class="fas fa-folder-open"></i>
                                        <span>${escapeHtml(dir.parent_path)}</span>
                                    </div>
                                    <div class="risk-pill-row">
                                        <span class="risk-pill is-danger">去重率 ${ratioPct}%</span>
                                        <span class="risk-pill is-warning">${dir.account_count} 个高用量号</span>
                                        <span class="risk-pill">共 ${dir.download_count} 次</span>
                                        <span class="risk-pill">去重 ${dir.unique_files} 文件</span>
                                    </div>
                                </div>
                                ${batchBtn ? `<div>${batchBtn}</div>` : ''}
                            </div>
                            <div class="risk-member-list">
                                ${dir.users.map(u => renderUserRow(u, canBan, `风控审计：目录跨号接力爬取 (${dir.parent_path})`)).join('')}
                            </div>
                        </div>
                    `;
                }).join('');
            }
        } else {
            if (list.length === 0) {
                html = renderEmptyState('未发现跨目录满额扫描', '当前时间窗口内没有账号高频横跨大量不相关目录拉取资料。');
            } else {
                html = list.map(u => {
                    const bannedTag = u.is_banned
                        ? '<span class="status-badge rejected" style="font-size:0.7rem;"><i class="fas fa-ban"></i> 已封禁</span>'
                        : '';
                    const unverifiedTag = u.is_unverified
                        ? '<span class="risk-pill" style="font-size:0.68rem;">未核验</span>'
                        : '';
                    const banBtn = canBan && !u.is_banned
                        ? `<button type="button" class="risk-ban-btn risk-ban-one" data-uid="${u.id}" data-reason="风控审计：跨多目录满额扫描"><i class="fas fa-ban"></i> 封禁</button>`
                        : '';
                    const highDl = u.download_count >= (currentThresholds.scannerHighHighlight || 16) || (u.is_unverified && u.download_count >= (currentThresholds.scannerUnverifiedMinDownloads || 7));
                    return `
                        <div class="risk-scanner-card">
                            <div class="risk-scanner-header">
                                <div class="risk-member-main">
                                    <div class="risk-avatar ${u.is_banned ? 'is-banned' : ''}">${avatarLetter(u)}</div>
                                    <div class="risk-member-info">
                                        <div class="risk-member-name-line">
                                            <span class="risk-member-nickname">${escapeHtml(u.nickname || u.email)}</span>
                                            ${unverifiedTag}
                                            ${bannedTag}
                                        </div>
                                        <div class="risk-member-account">${escapeHtml(u.email)}${u.school_id ? ` · ${escapeHtml(u.school_id)}` : ''}</div>
                                    </div>
                                </div>
                                ${banBtn ? `<div class="risk-scanner-action">${banBtn}</div>` : ''}
                            </div>
                            <div class="risk-scanner-stats">
                                <div class="risk-stat-cell ${highDl ? 'is-high' : ''}">
                                    <div class="risk-stat-val">${u.download_count}</div>
                                    <div class="risk-stat-lbl">总下载</div>
                                </div>
                                <div class="risk-stat-cell">
                                    <div class="risk-stat-val">${u.unique_files}</div>
                                    <div class="risk-stat-lbl">去重文件</div>
                                </div>
                                <div class="risk-stat-cell ${u.unique_dirs >= (currentThresholds.scannerMinDirs || 4) + 2 ? 'is-high' : ''}">
                                    <div class="risk-stat-val">${u.unique_dirs}</div>
                                    <div class="risk-stat-lbl">跨目录</div>
                                </div>
                                <div class="risk-stat-cell ${u.ip_count >= 3 ? 'is-warn' : ''}">
                                    <div class="risk-stat-val">${u.device_count}<span class="risk-stat-sep">/</span>${u.ip_count}</div>
                                    <div class="risk-stat-lbl">设备 / IP</div>
                                </div>
                            </div>
                            <div class="risk-scanner-footer">
                                <div class="risk-scanner-tags">
                                    ${u.batch_count ? `<span class="risk-pill is-warning"><i class="fas fa-layer-group"></i>批量 ${u.batch_count}次/${u.batch_files}份</span>` : ''}
                                    ${u.ips && u.ips.length ? `<span class="risk-pill" title="${escapeHtml(u.ips.join(', '))}"><i class="fas fa-network-wired"></i>${escapeHtml(formatIps(u.ips))}</span>` : ''}
                                    ${u.no_cookie_count ? `<span class="risk-pill is-danger"><i class="fas fa-cookie-bite"></i>无Cookie ${u.no_cookie_count}</span>` : ''}
                                </div>
                                <div class="risk-scanner-times">
                                    <span>注册 ${escapeHtml(fmtTime(u.created_at))}</span>
                                    <span>·</span>
                                    <span>最近 ${escapeHtml(fmtTime(u.last_at))}</span>
                                </div>
                            </div>
                        </div>
                    `;
                }).join('');
            }
        }

        container.innerHTML = html + renderFooter(st);
        container.querySelectorAll('.risk-ban-one').forEach(btn => {
            btn.addEventListener('click', () => batchBanUsers([btn.dataset.uid], btn.dataset.reason, btn));
        });
        container.querySelectorAll('.risk-ban-group').forEach(btn => {
            const ids = (btn.dataset.uids || '').split(',').filter(Boolean);
            btn.addEventListener('click', () => batchBanUsers(ids, btn.dataset.reason, btn));
        });
        const loadMoreBtn = container.querySelector('#risk-load-more-btn');
        if (loadMoreBtn) {
            loadMoreBtn.addEventListener('click', () => fetchNextPage(currentTab));
        }
    };

    const refreshBtn = modal.querySelector('#risk-refresh-btn');
    const loadAllFirstPages = async () => {
        const seq = ++requestSeq;
        const winSnapshot = currentWindow;
        noCookieDownloads = null;
        tabStates = {
            devices: { ...createEmptyTabState(), loading: true },
            relays: { ...createEmptyTabState(), loading: true },
            scanners: { ...createEmptyTabState(), loading: true }
        };
        refreshBtn.classList.add('is-loading');
        renderSummary();
        renderTab();

        try {
            const res = await fetch(`${API_ENDPOINTS.adminRisk}?window=${encodeURIComponent(winSnapshot)}`, {
                headers: { 'Authorization': `Bearer ${token}` },
                cache: 'no-store'
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || '加载失败');
            if (seq !== requestSeq || winSnapshot !== currentWindow) return;

            if (data.thresholds && typeof data.thresholds === 'object') {
                currentThresholds = { ...currentThresholds, ...data.thresholds };
                updateRuleHint();
            }
            canBan = !!data.canBan;
            migrationRequired = !!data.migrationRequired;
            migrationHint = data.migrationHint || '';
            noCookieDownloads = typeof data.noCookieDownloads === 'number' ? data.noCookieDownloads : 0;

            for (const key of ['devices', 'relays', 'scanners']) {
                const page = data.tabs && data.tabs[key] ? data.tabs[key] : {};
                tabStates[key] = {
                    loaded: true,
                    loading: false,
                    items: Array.isArray(page.items) ? page.items : [],
                    hasMore: !!page.hasMore,
                    nextCursor: page.nextCursor || null,
                    error: null
                };
            }
        } catch (err) {
            if (seq !== requestSeq || winSnapshot !== currentWindow) return;
            const msg = err.message || '加载失败';
            for (const key of ['devices', 'relays', 'scanners']) {
                tabStates[key].loading = false;
                tabStates[key].error = msg;
            }
        } finally {
            if (seq === requestSeq) {
                refreshBtn.classList.remove('is-loading');
                renderSummary();
                renderTab();
            }
        }
    };

    const fetchNextPage = async (tabName) => {
        const st = tabStates[tabName];
        if (!st || st.loading || !st.hasMore || !st.nextCursor) return;

        const winSnapshot = currentWindow;
        const seqSnapshot = requestSeq;
        st.loading = true;
        if (currentTab === tabName) renderTab();

        try {
            const params = new URLSearchParams({
                window: winSnapshot,
                tab: tabName,
                cursor: st.nextCursor
            });
            const res = await fetch(`${API_ENDPOINTS.adminRisk}?${params.toString()}`, {
                headers: { 'Authorization': `Bearer ${token}` },
                cache: 'no-store'
            });
            const data = await res.json();
            if (!res.ok || !data.success) throw new Error(data.error || '加载失败');
            if (seqSnapshot !== requestSeq || winSnapshot !== currentWindow) return;

            const incoming = Array.isArray(data.items) ? data.items : [];
            st.items = st.items.concat(incoming);
            st.hasMore = !!data.hasMore;
            st.nextCursor = data.nextCursor || null;
        } catch (err) {
            if (seqSnapshot !== requestSeq || winSnapshot !== currentWindow) return;
            showNotification('加载更多失败：' + (err.message || '未知错误'), 'error');
        } finally {
            st.loading = false;
            if (seqSnapshot === requestSeq && winSnapshot === currentWindow) {
                renderSummary();
                if (currentTab === tabName) renderTab();
            }
        }
    };

    modal.querySelectorAll('.risk-win-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            if (btn.dataset.win === currentWindow) return;
            currentWindow = btn.dataset.win;
            modal.querySelectorAll('.risk-win-btn').forEach(b => {
                b.classList.toggle('active', b.dataset.win === currentWindow);
            });
            loadAllFirstPages();
        });
    });
    modal.querySelectorAll('.risk-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    refreshBtn.addEventListener('click', loadAllFirstPages);

    updateRuleHint();

    await loadAllFirstPages();
}


