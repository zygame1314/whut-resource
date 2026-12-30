let _wsReconnectedOnce = false;
let _guestbookTodosPromise = null;

function loadGuestbookTodosModule() {
    if (typeof initTodoPanel === 'function' && window.showTodosModal && !window.showTodosModal.__isLazyStub) {
        return Promise.resolve();
    }
    if (_guestbookTodosPromise) {
        return _guestbookTodosPromise;
    }
    const assets = window.__LAZY_ASSETS__ || {};
    const src = assets.guestbookTodosJs || 'guestbook-todos.js';
    if (!window.LazyLoader || typeof window.LazyLoader.loadScript !== 'function') {
        return Promise.reject(new Error('LazyLoader 未初始化'));
    }
    _guestbookTodosPromise = window.LazyLoader.loadScript(src).then(() => {
        if (typeof initTodoPanel !== 'function' || !window.showTodosModal || window.showTodosModal.__isLazyStub) {
            _guestbookTodosPromise = null;
            throw new Error('待办模块加载不完整');
        }
    }).catch((err) => {
        _guestbookTodosPromise = null;
        throw err;
    });
    return _guestbookTodosPromise;
}

if (typeof window.showTodosModal !== 'function') {
    let _todosOpening = false;
    const lazyShowTodosModal = async function () {
        if (!isGuestbookAdmin(window.currentUser)) return;
        if (_todosOpening) return;
        const entry = document.getElementById('todo-sidebar-entry');
        _todosOpening = true;
        if (entry) entry.style.pointerEvents = 'none';
        try {
            await loadGuestbookTodosModule();
        } catch (err) {
            console.error('加载待办模块失败:', err);
            if (typeof showNotification === 'function') {
                showNotification('加载待办模块失败，请稍后重试', 'error');
            }
            return;
        } finally {
            _todosOpening = false;
            if (entry) entry.style.pointerEvents = '';
        }
        if (typeof window.showTodosModal === 'function' && !window.showTodosModal.__isLazyStub) {
            return window.showTodosModal();
        }
    };
    lazyShowTodosModal.__isLazyStub = true;
    window.showTodosModal = lazyShowTodosModal;
}

function initGuestbook() {
    if (guestbookForm) guestbookForm.addEventListener('submit', handleGuestbookSubmit);
    if (guestbookContentInput) {
        const charCurrent = document.getElementById('char-current');
        if (charCurrent) {
            const updateCharCount = () => { charCurrent.textContent = guestbookContentInput.value.length; };
            guestbookContentInput.addEventListener('input', updateCharCount);
            updateCharCount();
        }
    }
    const token = localStorage.getItem('authToken');
    if (!token) {
        refreshGuestbook();
    } else if (guestbookList) {
        guestbookList.innerHTML = renderGuestbookLoaderMarkup('正在同步留言动态');
    }
    if (guestbookList) {
        guestbookList.addEventListener('keydown', function (e) {
            if (e.key === 'Enter' && !e.shiftKey) {
                const replyInput = e.target.closest('.reply-form-wrapper')?.querySelector('textarea');
                if (replyInput && e.target === replyInput) {
                    e.preventDefault();
                    const formContainer = e.target.closest('.reply-form-container');
                    if (formContainer) {
                        const parentId = parseInt(formContainer.id.replace('reply-form-', ''));
                        if (parentId) submitReply(parentId);
                    }
                }
            }
        });
    }
}
document.addEventListener('DOMContentLoaded', () => {
    initGuestbook();
    document.addEventListener('siteWsStatus', (e) => {
        if (e.detail && e.detail.connected === true) {
            if (_wsReconnectedOnce && typeof refreshGuestbook === 'function') refreshGuestbook();
            _wsReconnectedOnce = true;
        }
    });
    document.addEventListener('authSuccess', () => {
        refreshGuestbook();
        if (isGuestbookAdmin(window.currentUser)) {
            loadGuestbookTodosModule()
                .then(() => {
                    if (typeof initTodoPanel === 'function') initTodoPanel();
                })
                .catch((err) => {
                    console.error('加载待办模块失败:', err);
                });
        } else {
            const sidebarEntry = document.getElementById('todo-sidebar-entry');
            if (sidebarEntry) sidebarEntry.style.display = 'none';
        }
        if (typeof initDownloadHistoryPanel === 'function') initDownloadHistoryPanel();
        if (typeof initFavoritesPanel === 'function') initFavoritesPanel();
    });
    document.addEventListener('siteGuestbookUpdate', (e) => {
        const d = e.detail;
        if (!d || !d.guestbookId) return;
        if (typeof updateGuestbookCache !== 'function') return;
        if (d.action === 'delete') {
            removeFromGuestbookCache(d.guestbookId);
        } else if (d.action === 'reply_added') {
            if (recentLocalReply(d.guestbookId)) return;
            if (d.reply) appendReplyToCache(d.guestbookId, d.reply);
            else refreshGuestbook();
        } else if (d.action === 'new_message') {
            if (d.message) {
                const selfId = window.currentUser ? window.currentUser.id : null;
                const isOwn = selfId != null && d.message.user_id === selfId;
                if (d.message.is_hidden === 1 && !isGuestbookAdmin(window.currentUser) && !isOwn) return;
                prependMessageToCache(d.message);
            }
            else refreshGuestbook();
        } else if (d.action === 'reject') {
            const selfId = window.currentUser ? window.currentUser.id : null;
            const isOwn = selfId != null && d.user_id === selfId;
            if (!isGuestbookAdmin(window.currentUser) && !isOwn) {
                removeFromGuestbookCache(d.guestbookId);
                return;
            }
            const rejectUpdates = { status: 'rejected', is_hidden: 1, reject_reason: d.reject_reason || null };
            if ('ai_handled' in d) rejectUpdates.ai_handled = d.ai_handled;
            updateGuestbookCache(d.guestbookId, rejectUpdates);
        } else {
            const selfId = window.currentUser ? window.currentUser.id : null;
            const isOwn = selfId != null && d.user_id === selfId;
            if (d.is_hidden === 1 && !isGuestbookAdmin(window.currentUser) && !isOwn) {
                removeFromGuestbookCache(d.guestbookId);
                return;
            }
            if (d.is_hidden === 0 && d.action === 'unhide' && !isGuestbookAdmin(window.currentUser)) {
                if (!isGuestbookInCache(d.guestbookId)) refreshGuestbook();
                return;
            }
            const updates = {};
            if (d.status != null) updates.status = d.status;
            if (d.is_hidden != null) updates.is_hidden = d.is_hidden;
            if (d.is_pinned != null) updates.is_pinned = d.is_pinned;
            if ('resolve_note' in d) updates.resolve_note = d.resolve_note;
            if ('reject_reason' in d) updates.reject_reason = d.reject_reason;
            if ('ai_handled' in d) updates.ai_handled = d.ai_handled;
            if ('content' in d) updates.content = d.content;
            if (Object.keys(updates).length > 0) updateGuestbookCache(d.guestbookId, updates);
        }
    });
});

const _localReplyLog = new Map();
function recentLocalReply(parentId) {
    const t = _localReplyLog.get(parentId);
    return t && (Date.now() - t < 5000);
}
