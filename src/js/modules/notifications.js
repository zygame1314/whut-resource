(function () {
    'use strict';

    const BELL_BTN_ID = 'notification-bell-btn';
    const BADGE_ID = 'notification-badge';
    const PANEL_ID = 'notification-panel';
    const PAGE_SIZE = 20;

    const TYPE_META = {
        folder_update: { icon: 'fas fa-folder-plus', label: '文件夹更新' },
        guestbook_reply: { icon: 'fas fa-comment-dots', label: '留言回复' },
        announcement: { icon: 'fas fa-bullhorn', label: '公告' }
    };

    const state = {
        unread: false,
        items: [],
        nextCursor: null,
        isLoading: false,
        hasMore: true,
        panelOpen: false,
        disclosure: null
    };

    function authed() {
        return !!localStorage.getItem('authToken');
    }

    function authHeaders() {
        const token = localStorage.getItem('authToken');
        return token ? { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
    }

    function metaFor(type, icon) {
        if (icon) return { icon, label: TYPE_META[type]?.label || '通知' };
        return TYPE_META[type] || { icon: 'fas fa-bell', label: '通知' };
    }

    function ensureBell() {
        if (document.getElementById(BELL_BTN_ID)) return;
        const container = document.querySelector('.nav-icon-buttons');
        if (!container) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.id = BELL_BTN_ID;
        btn.className = 'icon-btn';
        btn.title = '通知';
        btn.setAttribute('aria-label', '通知');
        btn.setAttribute('aria-controls', PANEL_ID);
        btn.setAttribute('aria-expanded', 'false');
        btn.setAttribute('aria-haspopup', 'dialog');
        btn.innerHTML = '<i class="fas fa-bell" aria-hidden="true"></i><span id="' + BADGE_ID + '" class="notification-badge u-hidden"></span>';
        container.appendChild(btn);
        btn.addEventListener('click', togglePanel);
    }

    function setBadge(hasUnread) {
        state.unread = !!hasUnread;
        const badge = document.getElementById(BADGE_ID);
        if (badge) {
            badge.classList.toggle('u-hidden', !state.unread);
        }
        const mobileBadge = document.getElementById('mobile-menu-badge');
        if (mobileBadge) {
            mobileBadge.setAttribute('data-notif-unread', state.unread ? 'true' : 'false');
        }
    }

    function ensurePanel() {
        if (document.getElementById(PANEL_ID)) return document.getElementById(PANEL_ID);
        const panel = document.createElement('div');
        panel.id = PANEL_ID;
        panel.className = 'notification-panel';
        panel.setAttribute('role', 'region');
        panel.setAttribute('aria-label', '通知中心');
        panel.innerHTML = `
            <div class="notification-panel-header">
                <span class="notification-panel-title"><i class="fas fa-bell" aria-hidden="true"></i> 通知中心</span>
                <div class="notification-panel-actions">
                    <button type="button" class="notif-mark-all" title="全部标记为已读">全部已读</button>
                    <button type="button" class="notif-clear-all" title="清空全部通知">清空</button>
                </div>
            </div>
            <div class="notification-panel-body"></div>
            <div class="notification-panel-footer u-hidden">
                <button type="button" class="notif-load-more">加载更多</button>
            </div>
        `;
        document.body.appendChild(panel);
        panel.addEventListener('click', onPanelClick);
        const bell = document.getElementById(BELL_BTN_ID);
        if (bell && typeof window.A11yWidgets !== 'undefined' && typeof window.A11yWidgets.createDisclosure === 'function') {
            state.disclosure = window.A11yWidgets.createDisclosure({
                trigger: bell,
                panel: panel,
                openClass: 'open',
                hasPopup: 'dialog',
                bindTriggerClick: false,
                isOpen: () => state.panelOpen,
                onClose: () => {
                    state.panelOpen = false;
                }
            });
        } else {
            document.addEventListener('click', (e) => {
                if (!state.panelOpen) return;
                const bellEl = document.getElementById(BELL_BTN_ID);
                if (e.target.closest('#' + PANEL_ID) || (bellEl && e.target.closest('#' + BELL_BTN_ID))) return;
                closePanel(false);
            });
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && state.panelOpen) closePanel(true);
            });
        }
        return panel;
    }

    function togglePanel() {
        if (!authed()) {
            if (typeof showNotification === 'function') showNotification('请先登录后查看通知', 'info');
            if (typeof showAuthModal === 'function') showAuthModal('login');
            return;
        }
        if (state.panelOpen) closePanel(false);
        else openPanel();
    }

    function openPanel() {
        const panel = ensurePanel();
        state.panelOpen = true;
        const bell = document.getElementById(BELL_BTN_ID);
        if (bell) bell.setAttribute('aria-expanded', 'true');
        requestAnimationFrame(() => {
            panel.classList.add('open');
            if (state.disclosure) state.disclosure.sync();
        });
        renderLoading();
        loadInitial();
    }

    function renderLoading() {
        const body = document.querySelector('.notification-panel-body');
        if (!body) return;
        const item = '<div class="skeleton-dl-item"><div class="skeleton-dl-icon"></div><div class="skeleton-dl-text"></div><div class="skeleton-dl-time"></div></div>';
        body.innerHTML = `<div class="skeleton-dl-list">${item.repeat(5)}</div>`;
    }

    function closePanel(restoreFocus) {
        const panel = document.getElementById(PANEL_ID);
        if (panel) panel.classList.remove('open');
        state.panelOpen = false;
        const bell = document.getElementById(BELL_BTN_ID);
        if (bell) {
            bell.setAttribute('aria-expanded', 'false');
            if (restoreFocus) bell.focus();
        }
        if (state.disclosure) state.disclosure.sync();
    }

    async function loadInitial() {
        state.items = [];
        state.nextCursor = null;
        state.hasMore = true;
        await loadMore();
    }

    async function loadMore() {
        if (state.isLoading || !state.hasMore) return;
        const isFirstPage = !state.nextCursor;
        state.isLoading = true;
        updateLoadMore(isFirstPage);
        try {
            let url = `${API_ENDPOINTS.notifications}?limit=${PAGE_SIZE}`;
            if (state.nextCursor) url += `&cursor=${encodeURIComponent(state.nextCursor)}`;
            const res = await fetch(url, { headers: authHeaders() });
            const data = await res.json();
            if (data.success) {
                state.items = state.items.concat(data.notifications || []);
                state.nextCursor = data.next_cursor || null;
                state.hasMore = !!state.nextCursor;
                renderList();
                if (isFirstPage && state.unread) markAllRead();
            }
        } catch (e) { } finally {
            state.isLoading = false;
            updateLoadMore();
        }
    }

    function updateLoadMore(isFirstLoading) {
        const footer = document.querySelector('.notification-panel-footer');
        if (!footer) return;
        const showFooter = state.hasMore && !isFirstLoading && state.items.length > 0;
        footer.classList.toggle('u-hidden', !showFooter);
        const btn = footer.querySelector('.notif-load-more');
        if (btn) btn.textContent = state.isLoading ? '加载中...' : '加载更多';
        btn.disabled = state.isLoading;
    }

    function timeAgo(dateStr) {
        if (!dateStr) return '';
        return formatServerRelativeTime(dateStr, { space: true, dateOnly: true });
    }

    function renderList() {
        const body = document.querySelector('.notification-panel-body');
        if (!body) return;
        if (state.items.length === 0) {
            body.innerHTML = `<div class="notification-empty"><i class="fas fa-inbox"></i><p>暂无通知</p></div>`;
            return;
        }
        body.innerHTML = state.items.map(n => renderItem(n)).join('');
    }

    function escapeHtml(s) {
        if (s == null) return '';
        return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function navigateToGuestbook(id) {
        const section = document.getElementById('guestbook-section');
        if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
        const highlightEl = () => {
            const el = document.getElementById('gb-' + id);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                el.classList.add('notification-highlight');
                setTimeout(() => el.classList.remove('notification-highlight'), 2400);
            }
            return !!el;
        };
        if (highlightEl()) return;
        const currentFilterBtn = document.querySelector('.guestbook-filter-btn.active');
        const isMine = currentFilterBtn && currentFilterBtn.dataset.filter === 'mine';
        const switchToMine = () => {
            if (typeof window.changeGuestbookFilter === 'function' && !isMine) {
                window.changeGuestbookFilter('mine');
                if (typeof showNotification === 'function') {
                    showNotification('已切换到「我的留言」以定位该回复', 'info');
                }
            } else if (typeof window.refreshGuestbook === 'function') {
                window.refreshGuestbook();
            }
        };
        switchToMine();
        const check = (left) => {
            if (highlightEl()) return;
            if (left > 0) setTimeout(() => check(left - 1), 500);
        };
        check(10);
    }

    function renderItem(n) {
        const meta = metaFor(n.type, n.icon);
        const unread = !n.is_read;
        const link = n.link ? ` data-link="${escapeHtml(n.link)}"` : '';
        const safeTitle = escapeHtml(n.title);
        return `
            <div class="notification-item${unread ? ' unread' : ''}" data-id="${n.id}"${link}>
                <button type="button" class="notification-item-trigger">
                    <span class="notification-item-icon" aria-hidden="true"><i class="${meta.icon}"></i></span>
                    <span class="notification-item-content">
                        <span class="notification-item-title">${safeTitle}</span>
                        ${n.body ? `<span class="notification-item-body">${escapeHtml(n.body)}</span>` : ''}
                        <span class="notification-item-meta">
                            <span class="notification-item-type">${meta.label}</span>
                            <span class="notification-item-time">${timeAgo(n.created_at)}</span>
                        </span>
                    </span>
                </button>
                <button type="button" class="notification-item-del" title="删除" aria-label="删除通知：${safeTitle}"><i class="fas fa-times" aria-hidden="true"></i></button>
            </div>
        `;
    }

    async function onPanelClick(e) {
        const delBtn = e.target.closest('.notification-item-del');
        if (delBtn) {
            const item = delBtn.closest('.notification-item');
            if (item) await deleteOne(item.dataset.id, item);
            return;
        }
        const markAll = e.target.closest('.notif-mark-all');
        if (markAll) { await markAllRead(); return; }
        const clearAll = e.target.closest('.notif-clear-all');
        if (clearAll) { await clearAllNotifications(); return; }
        const loadMoreBtn = e.target.closest('.notif-load-more');
        if (loadMoreBtn) { await loadMore(); return; }
        const trigger = e.target.closest('.notification-item-trigger');
        const item = trigger ? trigger.closest('.notification-item') : null;
        if (item) {
            if (item.dataset.link) {
                const link = item.dataset.link;
                closePanel();
                if (link.startsWith('#gb-')) {
                    navigateToGuestbook(link.slice(4));
                } else if (link.startsWith('?') || link.startsWith('/?')) {
                    const searchStr = link.startsWith('/?') ? link.slice(1) : link;
                    const params = new URLSearchParams(searchStr);
                    const path = params.get('path') || '';
                    const highlight = params.get('highlight');
                    if (typeof fetchAndDisplayFiles === 'function') {
                        if (typeof searchInput !== 'undefined' && searchInput) searchInput.value = '';
                        if (typeof directoryCache !== 'undefined') delete directoryCache[path];
                        if (highlight && typeof highlightKey !== 'undefined') highlightKey = highlight;
                        fetchAndDisplayFiles(path, '', 1, true);
                    } else {
                        window.location.href = link;
                    }
                } else if (link.startsWith('#')) {
                    window.location.hash = link.slice(1);
                } else {
                    window.location.href = link;
                }
            }
            if (item.classList.contains('unread')) await markOneRead(item.dataset.id);
        }
    }

    async function markAllRead() {
        try {
            const res = await fetch(`${API_ENDPOINTS.notifications}?action=mark_read`, {
                method: 'POST', headers: authHeaders(), body: JSON.stringify({ all: true })
            });
            const data = await res.json();
            if (data.success) {
                setBadge(data.has_unread);
                state.items.forEach(i => i.is_read = true);
                document.querySelectorAll('.notification-item.unread').forEach(el => el.classList.remove('unread'));
            }
        } catch (e) { }
    }

    async function markOneRead(id) {
        try {
            const res = await fetch(`${API_ENDPOINTS.notifications}?action=mark_one_read`, {
                method: 'POST', headers: authHeaders(), body: JSON.stringify({ id: parseInt(id) })
            });
            const data = await res.json();
            if (data.success) {
                setBadge(data.has_unread);
                const item = state.items.find(i => String(i.id) === String(id));
                if (item) item.is_read = true;
                const el = document.querySelector('.notification-item.unread[data-id="' + CSS.escape(id) + '"]');
                if (el) el.classList.remove('unread');
            }
        } catch (e) { }
    }

    async function deleteOne(id, itemEl) {
        const el = itemEl || (document.querySelector('.notification-item[data-id="' + CSS.escape(String(id)) + '"]'));
        if (el) {
            el.classList.add('notification-item-removing');
            setTimeout(() => {
                state.items = state.items.filter(i => String(i.id) !== String(id));
                renderList();
            }, 250);
        } else {
            state.items = state.items.filter(i => String(i.id) !== String(id));
            renderList();
        }
        try {
            const res = await fetch(`${API_ENDPOINTS.notifications}?id=${encodeURIComponent(id)}`, {
                method: 'DELETE', headers: authHeaders()
            });
            const data = await res.json();
            if (data.success) {
                fetchUnreadCount();
            }
        } catch (e) { }
    }

    async function clearAllNotifications() {
        if (typeof showConfirmation === 'function') {
            const ok = await showConfirmation({
                title: '清空全部通知',
                message: '确定要清空所有通知吗？此操作不可恢复。',
                confirmText: '清空',
                cancelText: '取消'
            });
            if (!ok) return;
        }
        const items = document.querySelectorAll('.notification-item');
        items.forEach((it, i) => {
            setTimeout(() => it.classList.add('notification-item-removing'), i * 30);
        });
        setTimeout(() => {
            state.items = [];
            setBadge(false);
            renderList();
        }, items.length * 30 + 250);
        try {
            await fetch(`${API_ENDPOINTS.notifications}?all=true`, {
                method: 'DELETE', headers: authHeaders()
            });
        } catch (e) { }
    }

    function handleIncoming(notification) {
        if (!notification) return;
        setBadge(true);
        state.items.unshift(notification);
        if (state.items.length > PAGE_SIZE * 2) state.items = state.items.slice(0, PAGE_SIZE * 2);
        if (state.panelOpen) renderList();
        if (typeof showNotification === 'function') {
            showNotification(notification.title, 'info');
        }
    }

    function init() {
        if (!authed()) return;
        ensureBell();
    }

    document.addEventListener('authSuccess', init);
    document.addEventListener('authRestored', init);
    document.addEventListener('siteNotification', (e) => {
        if (e.detail && e.detail.notification) handleIncoming(e.detail.notification);
    });
    document.addEventListener('siteNotificationUnread', (e) => {
        if (!authed()) return;
        setBadge(e.detail && e.detail.has_unread);
    });
    if (authed()) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', init);
        } else {
            init();
        }
    }
})();