function isGuestbookAdmin(user) {
    return user && (user.role === 'admin' || user.role === 'super_admin');
}
function isGuestbookSuperAdmin(user) {
    return user && user.role === 'super_admin';
}
function isGbActionPending(id, action) {
    return guestbookActionPending.has(`${id}_${action}`);
}
function setGbActionPending(id, action) {
    guestbookActionPending.add(`${id}_${action}`);
}
function clearGbActionPending(id, action) {
    guestbookActionPending.delete(`${id}_${action}`);
}
function getAvatarColor(name) {
    const colors = [
        'linear-gradient(135deg, #FF9A9E 0%, #FECFEF 100%)',
        'linear-gradient(135deg, #a18cd1 0%, #fbc2eb 100%)',
        'linear-gradient(135deg, #84fab0 0%, #8fd3f4 100%)',
        'linear-gradient(135deg, #fccb90 0%, #d57eeb 100%)',
        'linear-gradient(135deg, #e0c3fc 0%, #8ec5fc 100%)',
        'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)',
        'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)',
        'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)',
        'linear-gradient(135deg, #fa709a 0%, #fee140 100%)',
        'linear-gradient(135deg, #30cfd0 0%, #330867 100%)',
        'linear-gradient(135deg, #a8edea 0%, #fed6e3 100%)',
        'linear-gradient(135deg, #f5af19 0%, #f12711 100%)',
        'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
        'linear-gradient(135deg, #ff6a88 0%, #ff99ac 100%)',
        'linear-gradient(135deg, #0ba360 0%, #3cba92 100%)',
        'linear-gradient(135deg, #f093fb 0%, #4facfe 100%)',
        'linear-gradient(135deg, #f83600 0%, #f9d423 100%)',
        'linear-gradient(135deg, #b224ef 0%, #7579ff 100%)',
        'linear-gradient(135deg, #42e695 0%, #3bb2b8 100%)',
        'linear-gradient(135deg, #f5a623 0%, #f76b1c 100%)',
        'linear-gradient(135deg, #7367f0 0%, #ce9ffc 100%)',
        'linear-gradient(135deg, #48c6ef 0%, #6f86d6 100%)',
        'linear-gradient(135deg, #fe5196 0%, #f77062 100%)',
        'linear-gradient(135deg, #02aab0 0%, #00cdac 100%)'
    ];
    let hash = 0;
    for (let i = 0; i < name.length; i++) { hash = name.charCodeAt(i) + ((hash << 5) - hash); }
    return colors[Math.abs(hash) % colors.length];
}
function getAvatarChars(name) {
    if (!name) return '?';
    if (name.length === 1) return name.toUpperCase();
    return name.substring(0, 2).toUpperCase();
}
window.navigateToPath = function (path) {
    const fileExplorer = document.getElementById('breadcrumb-nav');
    if (fileExplorer) fileExplorer.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (typeof fetchAndDisplayFiles === 'function') {
        let cleanPath = path.replace(/\/+/g, '/').replace(/^\/|\/$/g, '');
        fetchAndDisplayFiles(cleanPath ? cleanPath + '/' : '/');
        showNotification(`正在跳转到目录：${cleanPath || '根目录'}`, 'info');
    } else {
        showNotification('无法导航到目录', 'error');
    }
};
function refreshGuestbook() {
    guestbookCursorStack = [];
    guestbookPageIndex = -1;
    pinnedGuestbookMessages = [];
    _pinnedCarouselBound = false;
    guestbookLoadInitial();
    requestAnimationFrame(() => initPinnedCarouselObserver());
}
function prependMessageToCache(message) {
    if (!message) return;
    if (message.is_pinned) {
        const pi = pinnedGuestbookMessages.findIndex(m => m.id === message.id);
        if (pi !== -1) {
            for (const k of Object.keys(message)) {
                if (message[k] !== undefined) pinnedGuestbookMessages[pi][k] = message[k];
            }
        } else {
            pinnedGuestbookMessages.unshift(message);
        }
        renderPinnedGuestbook();
        return;
    }
    const page = guestbookCursorStack[0];
    if (!page || !page.messages) { refreshGuestbook(); return; }
    let existingFound = false;
    for (let pi = 0; pi < guestbookCursorStack.length; pi++) {
        const p = guestbookCursorStack[pi];
        if (!p || !p.messages) continue;
        const idx = p.messages.findIndex(m => m.id === message.id);
        if (idx !== -1) {
            for (const k of Object.keys(message)) {
                if (message[k] !== undefined) p.messages[idx][k] = message[k];
            }
            existingFound = true;
            if (pi === guestbookPageIndex) {
                renderGuestbook(p.messages);
                if (pi === 0) renderGuestbookPagination(p.hasMore, false);
            }
        }
    }
    if (existingFound) return;
    let insertIdx = 0;
    for (let i = 0; i < page.messages.length; i++) {
        if (!page.messages[i].is_pinned) { insertIdx = i; break; }
        insertIdx = i + 1;
    }
    page.messages.splice(insertIdx, 0, message);
    if (page.messages.length > GUESTBOOK_PER_PAGE) page.messages.pop();
    if (guestbookPageIndex === 0) {
        renderGuestbook(page.messages);
        renderGuestbookPagination(page.hasMore, false);
    }
}
function appendReplyToCache(parentId, reply) {
    if (!reply) return;
    const { msg, isPinned } = findParentMessage(parentId);
    if (!msg) { refreshGuestbook(); return; }
    if (!msg.replies) msg.replies = [];
    if (msg.replies.some(r => r.id === reply.id)) return;
    msg.replies.push(reply);
    msg.replies.sort((a, b) => {
        const ta = a.created_at ? String(a.created_at) : '';
        const tb = b.created_at ? String(b.created_at) : '';
        return ta < tb ? -1 : ta > tb ? 1 : 0;
    });
    if (msg.replyMeta) msg.replyMeta.total = (msg.replyMeta.total || msg.replies.length) + 1;
    if (isPinned) renderPinnedGuestbook();
    else {
        const cur = guestbookCursorStack[guestbookPageIndex];
        if (cur && cur.messages) renderGuestbook(cur.messages);
    }
}
function isGuestbookInCache(id) {
    if (pinnedGuestbookMessages.some(m => m.id === id)) return true;
    for (const msg of pinnedGuestbookMessages) {
        if (msg.replies && msg.replies.some(r => r.id === id)) return true;
    }
    for (const page of guestbookCursorStack) {
        if (!page.messages) continue;
        if (page.messages.some(m => m.id === id)) return true;
        for (const m of page.messages) {
            if (m.replies && m.replies.some(r => r.id === id)) return true;
        }
    }
    return false;
}
function togglePinnedInCache(id, isPinned) {
    const alreadyPinned = pinnedGuestbookMessages.some(m => m.id === id);
    if (isPinned && alreadyPinned) return;
    if (!isPinned && !alreadyPinned) {
        const inList = guestbookCursorStack.some(p => p.messages && p.messages.some(m => m.id === id));
        if (inList) return;
    }
    if (isPinned) {
        let moved = null;
        for (const page of guestbookCursorStack) {
            if (!page.messages) continue;
            const mi = page.messages.findIndex(m => m.id === id);
            if (mi !== -1) { moved = page.messages.splice(mi, 1)[0]; break; }
        }
        if (!moved) { refreshGuestbook(); return; }
        moved.is_pinned = 1;
        pinnedGuestbookMessages.unshift(moved);
    } else {
        const pi = pinnedGuestbookMessages.findIndex(m => m.id === id);
        if (pi === -1) { refreshGuestbook(); return; }
        const moved = pinnedGuestbookMessages.splice(pi, 1)[0];
        moved.is_pinned = 0;
        const page = guestbookCursorStack[0];
        if (page && page.messages) {
            if (page.messages.length >= GUESTBOOK_PER_PAGE) page.messages.pop();
            page.messages.unshift(moved);
        }
    }
    renderPinnedGuestbook();
    const cur = guestbookCursorStack[guestbookPageIndex];
    if (cur && cur.messages) renderGuestbook(cur.messages);
}
function updateGuestbookCache(id, updates, skipRender = false) {
    if (updates.hasOwnProperty('is_pinned')) {
        togglePinnedInCache(id, updates.is_pinned === 1);
        return;
    }
    let foundPinned = false;
    let foundList = false;
    for (const msg of pinnedGuestbookMessages) {
        if (msg.id === id) {
            Object.assign(msg, updates);
            foundPinned = true;
        }
        if (msg.replies) {
            const ri = msg.replies.findIndex(r => r.id === id);
            if (ri !== -1) { Object.assign(msg.replies[ri], updates); foundPinned = true; }
        }
    }
    if (foundPinned && !skipRender) renderPinnedGuestbook();
    for (const page of guestbookCursorStack) {
        if (!page.messages) continue;
        const mi = page.messages.findIndex(m => m.id === id);
        if (mi !== -1) { page.messages[mi] = { ...page.messages[mi], ...updates }; foundList = true; }
        for (const m of page.messages) {
            if (m.replies) {
                const ri = m.replies.findIndex(r => r.id === id);
                if (ri !== -1) { m.replies[ri] = { ...m.replies[ri], ...updates }; foundList = true; }
            }
        }
    }
    if (skipRender) return;
    if (!foundPinned && !foundList) return;
    if (foundList) {
        const cur = guestbookCursorStack[guestbookPageIndex];
        if (cur && cur.messages) renderGuestbook(cur.messages);
    }
}
function findParentMessage(parentId) {
    const pinned = pinnedGuestbookMessages.find(m => m.id === parentId);
    if (pinned) return { msg: pinned, isPinned: true };
    for (const page of guestbookCursorStack) {
        if (!page.messages) continue;
        const m = page.messages.find(x => x.id === parentId);
        if (m) return { msg: m, isPinned: false };
    }
    return { msg: null, isPinned: false };
}
function appendRepliesToCache(parentId, newReplies, nextCursor, hasMore, total) {
    const { msg, isPinned } = findParentMessage(parentId);
    if (!msg) return false;
    if (!msg.replies) msg.replies = [];
    const existingIds = new Set(msg.replies.map(r => r.id));
    for (const r of newReplies) {
        if (!existingIds.has(r.id)) {
            msg.replies.push(r);
            existingIds.add(r.id);
        }
    }
    msg.replies.sort((a, b) => {
        const ta = a.created_at ? String(a.created_at) : '';
        const tb = b.created_at ? String(b.created_at) : '';
        return ta < tb ? -1 : ta > tb ? 1 : 0;
    });
    msg.replyMeta = {
        hasMore: !!hasMore,
        replyCursor: nextCursor || null,
        total: total != null ? total : (msg.replyMeta ? msg.replyMeta.total : msg.replies.length)
    };
    return true;
}
function appendRepliesToDom(parentId) {
    const { msg } = findParentMessage(parentId);
    if (!msg) return;
    const repliesContainer = document.getElementById(`replies-${parentId}`);
    if (!repliesContainer) return;
    const ctx = {
        isAdmin: isGuestbookAdmin(window.currentUser),
        currentUserId: window.currentUser ? window.currentUser.id : null
    };
    const html = msg.replies.map(r => renderGuestbookReply(r, ctx)).join('');
    const meta = msg.replyMeta;
    let loadMoreHtml = '';
    if (meta && meta.hasMore) {
        const remaining = (meta.total != null ? meta.total : 0) - msg.replies.length;
        const remainingText = remaining > 0 ? `（还有 ${remaining} 条）` : '';
        loadMoreHtml = `<button class="guestbook-replies-load-more" onclick="loadMoreReplies(${parentId})"><i class="fas fa-chevron-down"></i> 加载更多回复${remainingText}</button>`;
    }
    repliesContainer.innerHTML = html + loadMoreHtml;
}
function removeFromGuestbookCache(id) {
    let found = false;
    const pi = pinnedGuestbookMessages.findIndex(m => m.id === id);
    if (pi !== -1) {
        pinnedGuestbookMessages.splice(pi, 1);
        found = true;
        renderPinnedGuestbook();
    }
    if (!found) {
        for (const msg of pinnedGuestbookMessages) {
            if (msg.replies) {
                const ri = msg.replies.findIndex(r => r.id === id);
                if (ri !== -1) {
                    msg.replies.splice(ri, 1);
                    found = true;
                    renderPinnedGuestbook();
                    break;
                }
            }
        }
    }
    if (!found) {
        for (const page of guestbookCursorStack) {
            if (!page.messages) continue;
            const mi = page.messages.findIndex(m => m.id === id);
            if (mi !== -1) { page.messages.splice(mi, 1); found = true; break; }
            for (const m of page.messages) {
                if (m.replies) {
                    const ri = m.replies.findIndex(r => r.id === id);
                    if (ri !== -1) { m.replies.splice(ri, 1); found = true; break; }
                }
            }
            if (found) break;
        }
    }
    const cur = guestbookCursorStack[guestbookPageIndex];
    if (cur && cur.messages) renderGuestbook(cur.messages);
}

function renderGuestbookLoaderMarkup(statusText = '正在同步留言动态') {
    const safeText = typeof escapeHtml === 'function' ? escapeHtml(statusText) : statusText;
    return `
        <div class="guestbook-loading gb-prism-loader">
            <div class="gb-loader-backdrop" aria-hidden="true">
                <div class="gb-loader-grid"></div>
                <div class="gb-loader-aura"></div>
            </div>
            <div class="gb-loader-stage" aria-hidden="true">
                <div class="gb-loader-ring"></div>
                <div class="gb-loader-bubbles">
                    <div class="gb-l-bubble b-back"><span></span><span></span></div>
                    <div class="gb-l-bubble b-front">
                        <i class="fas fa-comment-dots"></i>
                        <div class="gb-l-bars"><span></span><span></span></div>
                        <div class="gb-l-scan"></div>
                    </div>
                </div>
            </div>
            <div class="gb-loader-ghost" aria-hidden="true">
                <div class="gb-ghost-card g-1"><span class="gb-g-av"></span><span class="gb-g-lines"><i></i><i></i></span></div>
                <div class="gb-ghost-card g-2"><span class="gb-g-av"></span><span class="gb-g-lines"><i></i><i></i></span></div>
            </div>
            <div class="gb-loader-status">
                <span class="gb-loader-dot"></span>
                <span class="gb-loader-text">${safeText}</span>
                <span class="creative-loader-dots"></span>
            </div>
        </div>
    `;
}
