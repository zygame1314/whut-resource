const _authLazyBundlePromises = {};

function loadAuthBundle(assetKey, fallbackSrc, isLoaded) {
    if (typeof isLoaded === 'function' && isLoaded()) {
        return Promise.resolve();
    }
    if (_authLazyBundlePromises[assetKey]) {
        return _authLazyBundlePromises[assetKey];
    }
    const assets = window.__LAZY_ASSETS__ || {};
    const src = assets[assetKey] || fallbackSrc;
    if (!window.LazyLoader || typeof window.LazyLoader.loadScript !== 'function') {
        return Promise.reject(new Error('LazyLoader 未初始化'));
    }
    const promise = window.LazyLoader.loadScript(src).then(() => {
        if (typeof isLoaded === 'function' && !isLoaded()) {
            delete _authLazyBundlePromises[assetKey];
            throw new Error(`模块加载不完整: ${fallbackSrc}`);
        }
    }).catch((err) => {
        delete _authLazyBundlePromises[assetKey];
        throw err;
    });
    _authLazyBundlePromises[assetKey] = promise;
    return promise;
}

function loadAuthProfileModule() {
    return loadAuthBundle(
        'authProfileJs',
        'auth-profile.js',
        () => typeof showChangePasswordModal === 'function' && typeof showForgotPasswordModal === 'function'
    );
}

function loadAuthAdminModule() {
    return loadAuthBundle(
        'authAdminJs',
        'auth-admin.js',
        () => typeof fetchPendingRequestsCount === 'function' && typeof showAdminRequestsModal === 'function'
    );
}

function bindLazyAuthAction(btn, loader, invoke, errorMessage) {
    if (!btn) return;
    btn.addEventListener('click', async () => {
        if (btn.disabled || btn.dataset.lazyLoading === '1') return;
        btn.disabled = true;
        btn.dataset.lazyLoading = '1';
        try {
            await loader();
        } catch (err) {
            console.error(errorMessage, err);
            if (typeof showNotification === 'function') {
                showNotification(errorMessage, 'error');
            }
            return;
        } finally {
            btn.disabled = false;
            delete btn.dataset.lazyLoading;
        }
        invoke();
    });
}

function initPasswordToggles(container) {
    const toggles = container.querySelectorAll('.password-toggle');
    toggles.forEach(btn => {
        const targetId = btn.getAttribute('data-target');
        const input = container.querySelector(`#${targetId}`);
        const syncState = (visible) => {
            const label = visible ? '隐藏密码' : '显示密码';
            const iconClass = visible ? 'fas fa-eye-slash' : 'fas fa-eye';
            if (window.A11yControls) {
                window.A11yControls.setToggleButtonState(btn, {
                    pressed: visible,
                    ariaLabel: label,
                    title: label,
                    iconClass: iconClass
                });
            } else {
                btn.setAttribute('aria-pressed', visible ? 'true' : 'false');
                btn.setAttribute('aria-label', label);
                btn.title = label;
                const icon = btn.querySelector('i');
                if (icon) {
                    icon.className = iconClass;
                    icon.setAttribute('aria-hidden', 'true');
                }
            }
        };
        syncState(input ? input.type !== 'password' : false);
        btn.addEventListener('click', () => {
            if (!input) return;
            const willShow = input.type === 'password';
            input.type = willShow ? 'text' : 'password';
            syncState(willShow);
        });
    });
}
function updateAuthUI() {
    const authSection = document.getElementById('auth-section');
    const uploadLink = document.getElementById('upload-btn-link');
    const path = window.location.pathname;
    const isMainPage = path === '/' || path.endsWith('/index.html') || path.endsWith('/');
    if (currentUser) {
        const quotaDisplay = isAdmin(currentUser)
            ? '无限'
            : `${currentUser.quota_used || 0} / ${currentUser.quota_limit || 0} 次`;
        if (authSection) {
            let dropdownItems = '';
            if (isSuperAdmin(currentUser)) {
                dropdownItems += `
                    <div class="dropdown-section-label">管理工具</div>
                    <button id="admin-requests-btn" class="dropdown-item" title="审批请求">
                        <i class="fas fa-clipboard-check"></i> 审批请求
                        <span id="pending-requests-badge" class="badge u-hidden">0</span>
                    </button>
                    <button id="maintenance-toggle-btn" class="dropdown-item"><i class="fas fa-hard-hat"></i> 维护模式</button>
                    <button id="user-role-btn" class="dropdown-item"><i class="fas fa-users-cog"></i> 用户管理</button>
                    <button id="sync-btn" class="dropdown-item"><i class="fas fa-sync"></i> 同步R2文件</button>
                    <button id="vector-sync-btn" class="dropdown-item"><i class="fas fa-brain"></i> 同步向量索引</button>
                    <button id="admin-logs-btn" class="dropdown-item"><i class="fas fa-history"></i> 操作日志</button>
                    <button id="admin-risk-btn" class="dropdown-item"><i class="fas fa-shield-alt"></i> 风控审计</button>
                    <button id="oauth-clients-btn" class="dropdown-item"><i class="fas fa-key"></i> SSO客户端</button>
                    <div class="dropdown-divider"></div>
                `;
            } else if (isAdmin(currentUser)) {
                dropdownItems += `
                    <div class="dropdown-section-label">管理工具</div>
                    <button id="admin-logs-btn" class="dropdown-item"><i class="fas fa-history"></i> 操作日志</button>
                    <button id="admin-risk-btn" class="dropdown-item"><i class="fas fa-shield-alt"></i> 风控审计</button>
                    <button id="my-requests-btn" class="dropdown-item">
                        <i class="fas fa-tasks"></i> 我的审批请求
                        <span id="my-requests-badge" class="badge u-hidden">0</span>
                    </button>
                    <div class="dropdown-divider"></div>
                `;
            }
            dropdownItems += `
                    <div class="dropdown-section-label">账号设置</div>
                    <button id="change-avatar-btn" class="dropdown-item"><i class="fas fa-user-circle"></i> 更换头像</button>
                    <button id="change-nickname-btn" class="dropdown-item"><i class="fas fa-id-card"></i> 修改昵称</button>
                    <button id="change-pwd-btn" class="dropdown-item"><i class="fas fa-key"></i> 修改密码</button>
                    <button id="change-email-btn" class="dropdown-item"><i class="fas fa-envelope"></i> 修改邮箱</button>
                    <button id="manage-passkeys-btn" class="dropdown-item"><i class="fas fa-fingerprint"></i> 通行密钥管理</button>
                    <button id="manage-tokens-btn" class="dropdown-item"><i class="fas fa-terminal"></i> CLI 令牌</button>
                    <a href="terms.html" class="dropdown-item" target="_blank" rel="noopener"><i class="fas fa-file-signature"></i> 用户协议</a>
                    <a href="privacy.html" class="dropdown-item" target="_blank" rel="noopener"><i class="fas fa-user-shield"></i> 隐私政策</a>
            `;
            let dropdownHtml = '';
            if (isMainPage) {
                dropdownHtml = `
                <div class="dropdown-container" style="position:relative;">
                    <button id="admin-tools-toggle" class="secondary-btn" title="工具菜单">
                        <i class="fas fa-tools"></i> 管理
                        <i class="fas fa-chevron-down u-font-small u-margin-left-small"></i>
                    </button>
                    <span id="toggle-requests-badge" class="badge badge-dot u-hidden" style="position:absolute;top:-2px;right:-2px;pointer-events:none;margin:0;z-index:2;"></span>
                    <div id="admin-tools-menu" class="dropdown-menu">
                        ${dropdownItems}
                    </div>
                </div>`;
            }
            const navAvatarUrl = (typeof getAvatarUrl === 'function') ? getAvatarUrl(currentUser.avatar_key) : '';
            const navAvatarHtml = navAvatarUrl
                ? `<span class="nav-user-avatar"><i class="fas fa-user"></i><img src="${navAvatarUrl}" alt="" loading="lazy" decoding="async" onload="this.classList.add('is-loaded');this.parentElement.classList.add('has-avatar')" onerror="this.remove()"></span>`
                : `<i class="fas fa-user"></i>`;
            authSection.innerHTML = `
                <span class="user-info">
                    ${navAvatarHtml}
                    <span class="user-info-name" title="${escapeHtml(currentUser.nickname || currentUser.email)}">${escapeHtml(currentUser.nickname || currentUser.email)}</span>
                    <span class="quota"><span class="quota-text">(${quotaDisplay})</span></span>
                </span>
                ${dropdownHtml}
                <button id="logout-btn" class="secondary-btn"><i class="fas fa-sign-out-alt"></i> 退出</button>
            `;
            document.getElementById('logout-btn').addEventListener('click', logout);
            initQuotaPopup();
            if (isMainPage) {
                const toggleBtn = document.getElementById('admin-tools-toggle');
                const menu = document.getElementById('admin-tools-menu');
                if (toggleBtn && menu) {
                    toggleBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        menu.classList.toggle('show');
                        toggleBtn.classList.toggle('active');
                    });
                    if (window._adminMenuOutsideClick) {
                        document.removeEventListener('click', window._adminMenuOutsideClick);
                    }
                    window._adminMenuOutsideClick = (e) => {
                        if (!menu.isConnected || !toggleBtn.isConnected) {
                            document.removeEventListener('click', window._adminMenuOutsideClick);
                            window._adminMenuOutsideClick = null;
                            return;
                        }
                        if (menu.contains(e.target) || toggleBtn.contains(e.target)) {
                            return;
                        }
                        const openModalSelector = '.auth-modal:not(.closing), .confirmation-modal-overlay:not(.closing), .graph-modal-overlay.visible, [role="dialog"]';
                        if (e.target && typeof e.target.closest === 'function' && e.target.closest(openModalSelector)) {
                            return;
                        }
                        const hasOpenModal = Array.from(document.querySelectorAll(openModalSelector)).some(el => {
                            const cs = getComputedStyle(el);
                            return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
                        });
                        if (hasOpenModal) {
                            return;
                        }
                        menu.classList.remove('show');
                        toggleBtn.classList.remove('active');
                    };
                    document.addEventListener('click', window._adminMenuOutsideClick);
                }
                const profileLoadError = '加载账号设置模块失败，请稍后重试';
                const adminLoadError = '加载管理员模块失败，请稍后重试';
                bindLazyAuthAction(
                    document.getElementById('change-avatar-btn'),
                    loadAuthProfileModule,
                    () => { if (typeof showChangeAvatarModal === 'function') showChangeAvatarModal(); },
                    profileLoadError
                );
                bindLazyAuthAction(
                    document.getElementById('change-nickname-btn'),
                    loadAuthProfileModule,
                    () => showChangeNicknameModal(),
                    profileLoadError
                );
                bindLazyAuthAction(
                    document.getElementById('change-pwd-btn'),
                    loadAuthProfileModule,
                    () => showChangePasswordModal(),
                    profileLoadError
                );
                bindLazyAuthAction(
                    document.getElementById('change-email-btn'),
                    loadAuthProfileModule,
                    () => showChangeEmailModal(),
                    profileLoadError
                );
                bindLazyAuthAction(
                    document.getElementById('manage-passkeys-btn'),
                    loadAuthProfileModule,
                    () => showPasskeyManageModal(),
                    profileLoadError
                );
                bindLazyAuthAction(
                    document.getElementById('manage-tokens-btn'),
                    loadAuthProfileModule,
                    () => { if (typeof showPersonalTokensModal === 'function') showPersonalTokensModal(); },
                    profileLoadError
                );
                if (isAdmin(currentUser)) {
                    bindLazyAuthAction(
                        document.getElementById('admin-logs-btn'),
                        loadAuthAdminModule,
                        () => showAdminLogsModal(),
                        adminLoadError
                    );
                    bindLazyAuthAction(
                        document.getElementById('admin-risk-btn'),
                        loadAuthAdminModule,
                        () => showAdminRiskModal(),
                        adminLoadError
                    );
                    bindLazyAuthAction(
                        document.getElementById('my-requests-btn'),
                        loadAuthAdminModule,
                        () => showAdminRequestsModal('mine'),
                        adminLoadError
                    );
                }
                if (isSuperAdmin(currentUser)) {
                    bindLazyAuthAction(
                        document.getElementById('sync-btn'),
                        loadAuthAdminModule,
                        () => syncFiles(),
                        adminLoadError
                    );
                    bindLazyAuthAction(
                        document.getElementById('vector-sync-btn'),
                        loadAuthAdminModule,
                        () => syncVectorIndex(),
                        adminLoadError
                    );
                    bindLazyAuthAction(
                        document.getElementById('maintenance-toggle-btn'),
                        loadAuthAdminModule,
                        () => showMaintenanceModal(),
                        adminLoadError
                    );
                    bindLazyAuthAction(
                        document.getElementById('user-role-btn'),
                        loadAuthAdminModule,
                        () => showAdminManagementModal('roles'),
                        adminLoadError
                    );
                    bindLazyAuthAction(
                        document.getElementById('admin-requests-btn'),
                        loadAuthAdminModule,
                        () => showAdminRequestsModal('all'),
                        adminLoadError
                    );
                    bindLazyAuthAction(
                        document.getElementById('oauth-clients-btn'),
                        loadAuthAdminModule,
                        () => showOauthClientsModal(),
                        adminLoadError
                    );
                }
                if (isAdmin(currentUser)) {
                    loadAuthAdminModule()
                        .then(() => {
                            if (typeof fetchPendingRequestsCount === 'function') {
                                fetchPendingRequestsCount();
                            }
                        })
                        .catch((err) => {
                            console.error('加载管理员模块失败:', err);
                        });
                }
            }
        }
        if (uploadLink) {
            if (isAdmin(currentUser)) {
                uploadLink.style.display = 'inline-block';
            } else {
                uploadLink.style.display = 'none';
            }
        }
        const graphBtn = document.getElementById('open-graph-btn');
        const graphDivider = document.getElementById('graph-sidebar-divider');
        if (graphBtn) graphBtn.style.display = '';
        if (graphDivider) graphDivider.style.display = '';
    } else {
        if (authSection) {
            if (isMainPage) {
                authSection.innerHTML = `
                    <button id="login-btn" class="primary-btn"><i class="fas fa-sign-in-alt"></i> 登录</button>
                    <button id="register-btn" class="secondary-btn"><i class="fas fa-user-plus"></i> 注册</button>
                `;
                document.getElementById('login-btn').addEventListener('click', () => showAuthModal('login'));
                document.getElementById('register-btn').addEventListener('click', () => showAuthModal('register'));
            } else {
                authSection.innerHTML = '';
            }
        }
        if (uploadLink) uploadLink.style.display = 'none';
        const graphBtn = document.getElementById('open-graph-btn');
        const graphDivider = document.getElementById('graph-sidebar-divider');
        if (graphBtn) graphBtn.style.display = 'none';
        if (graphDivider) graphDivider.style.display = 'none';
    }
}
function updateQuotaDisplay(quotaUsed, quotaLimit) {
    if (!currentUser) return;
    if (quotaUsed !== undefined) currentUser.quota_used = quotaUsed;
    if (quotaLimit !== undefined) currentUser.quota_limit = quotaLimit;
    window.currentUser = currentUser;
    const quotaEl = document.querySelector('.user-info .quota');
    if (!quotaEl) return;
    const used = currentUser.quota_used || 0;
    const limit = currentUser.quota_limit || 0;
    if (isAdmin(currentUser)) {
        quotaEl.textContent = '(无限)';
    } else {
        let textNode = quotaEl.querySelector('.quota-text');
        if (!textNode) {
            quotaEl.textContent = '';
            textNode = document.createElement('span');
            textNode.className = 'quota-text';
            quotaEl.prepend(textNode);
        }
        textNode.textContent = `(${used} / ${limit} 次)`;
        quotaEl.style.color = '';
        quotaEl.title = currentUser.quota_capped
            ? '未完成校内认证账号每日限 8 次，认证后为 20 次'
            : '';
        const popup = document.getElementById('quota-popup');
        if (popup) {
            const pct = limit > 0 ? Math.min((used / limit) * 100, 100) : 0;
            const barColor = pct >= 90 ? '#e74c3c' : pct >= 70 ? '#f39c12' : '#007bff';
            popup.querySelector('.quota-popup-detail').innerHTML = `已用 <strong>${used}</strong> / <strong>${limit}</strong> 次`;
            popup.querySelector('.quota-popup-bar-fill').style.width = pct + '%';
            popup.querySelector('.quota-popup-bar-fill').style.background = barColor;
            const ssoNotice = popup.querySelector('.quota-popup-sso-tip');
            if (ssoNotice) ssoNotice.style.display = currentUser.quota_capped ? '' : 'none';
            const batchNotice = popup.querySelector('.quota-popup-batch-tip');
            if (batchNotice && currentUser.batch_limit !== undefined) {
                batchNotice.textContent = currentUser.batch_unlimited
                    ? '批量下载：管理员不限次数'
                    : `批量下载：剩余 ${currentUser.batch_remaining ?? 0} / ${currentUser.batch_limit} 次（同目录，每批 ≤ ${currentUser.batch_max_files ?? 10} 份，按 ⌈n/2⌉ 折算上限 5）`;
            }
        }
    }
}
let _quotaRefreshTimer = null;
function refreshQuotaFromServer() {
    if (_quotaRefreshTimer) return;
    if (!currentUser) return;
    const authToken = localStorage.getItem('authToken');
    if (!authToken) return;
    _quotaRefreshTimer = setTimeout(() => { _quotaRefreshTimer = null; }, 2000);
    fetch(AUTH_API_URL, {
        headers: { 'Authorization': `Bearer ${authToken}` }
    }).then(r => r.json()).then(data => {
        if (data.success && data.user) {
            currentUser.quota_capped = Boolean(data.user.quota_capped);
            if (data.user.school_id !== undefined) currentUser.school_id = data.user.school_id;
            if (data.user.batch_limit !== undefined) {
                currentUser.batch_used = data.user.batch_used;
                currentUser.batch_limit = data.user.batch_limit;
                currentUser.batch_max_files = data.user.batch_max_files;
                currentUser.batch_unlimited = Boolean(data.user.batch_unlimited);
                currentUser.batch_remaining = data.user.batch_remaining;
            }
            updateQuotaDisplay(data.user.quota_used, data.user.quota_limit);
        }
    }).catch(() => { });
}
function initQuotaPopup() {
    const quotaEl = document.querySelector('.user-info .quota');
    if (!quotaEl) return;
    let popup = document.getElementById('quota-popup');
    if (!popup) {
        const isAdminUser = isAdmin(currentUser);
        popup = document.createElement('div');
        popup.id = 'quota-popup';
        popup.className = 'quota-popup';
        if (isAdminUser) {
            popup.innerHTML = `
                <div class="quota-popup-title" style="text-align:center">
                    <span style="font-size:2rem;display:block;margin-bottom:4px">&#x221E;</span>
                    管理员无限下载
                </div>
                <div class="quota-popup-detail" style="text-align:center;color:var(--text-secondary)">你拥有无限下载权限，无需担心次数限制</div>
                <div class="quota-popup-setting">
                    <span class="quota-popup-setting-label">下载通知</span>
                    <label class="toggle-switch">
                        <input type="checkbox" id="download-log-toggle">
                        <span class="toggle-slider"></span>
                    </label>
                </div>
            `;
        } else {
            const used = currentUser.quota_used || 0;
            const limit = currentUser.quota_limit || 0;
            const pct = limit > 0 ? Math.min((used / limit) * 100, 100) : 0;
            const barColor = pct >= 90 ? '#e74c3c' : pct >= 70 ? '#f39c12' : '#007bff';
            const cappedStyle = currentUser.quota_capped ? '' : 'display:none;';
            const cappedRule = `<li class="quota-popup-sso-tip" style="color:var(--text-secondary);${cappedStyle}">未核验账号限 8 次/日，完成校内认证后为 20 次/日（<a href="#" id="quota-bind-sso-link" style="color:inherit;text-decoration:underline;">前往认证</a>）</li>`;
            const batchRuleText = currentUser.batch_limit !== undefined
                ? (currentUser.batch_unlimited
                    ? '批量下载：管理员不限次数'
                    : `批量下载：剩余 ${currentUser.batch_remaining ?? 0} / ${currentUser.batch_limit} 次（同目录，每批 ≤ ${currentUser.batch_max_files ?? 10} 份，按 ⌈n/2⌉ 折算上限 5）`)
                : '批量下载：仅限同目录，折算扣除下载额度';
            popup.innerHTML = `
                <div class="quota-popup-title">今日下载配额</div>
                <div class="quota-popup-detail">已用 <strong>${used}</strong> / <strong>${limit}</strong> 次</div>
                <div class="quota-popup-bar"><div class="quota-popup-bar-fill" style="width:${pct}%;background:${barColor}"></div></div>
                <ul class="quota-popup-rules">
                    <li>每次下载或预览扣除 1 次</li>
                    <li class="quota-popup-batch-tip">${batchRuleText}</li>
                    <li>30 秒内重复操作不扣次数</li>
                    <li>每日北京时间 00:00 自动重置</li>
                    ${cappedRule}
                </ul>
                <div class="quota-popup-setting">
                    <span class="quota-popup-setting-label">下载通知</span>
                    <label class="toggle-switch">
                        <input type="checkbox" id="download-log-toggle">
                        <span class="toggle-slider"></span>
                    </label>
                </div>
            `;
        }
        document.body.appendChild(popup);
        const bindSsoLink = document.getElementById('quota-bind-sso-link');
        if (bindSsoLink) {
            bindSsoLink.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                popup.classList.remove('visible');
                if (typeof showAuthModal === 'function') showAuthModal('sso-login');
            });
        }
        const downloadLogToggle = document.getElementById('download-log-toggle');
        if (downloadLogToggle) {
            downloadLogToggle.checked = typeof isDownloadLogEnabled === 'function' ? isDownloadLogEnabled() : true;
            downloadLogToggle.addEventListener('change', (e) => {
                if (typeof toggleDownloadLog === 'function') {
                    toggleDownloadLog(e.target.checked);
                }
            });
        }
    }
    function positionPopup() {
        const rect = quotaEl.getBoundingClientRect();
        popup.style.top = (rect.bottom + 8) + 'px';
        popup.style.right = (window.innerWidth - rect.right) + 'px';
    }
    const showPopup = () => {
        positionPopup();
        popup.classList.add('visible');
    };
    const hidePopup = () => {
        popup.classList.remove('visible');
    };
    const toggle = (e) => {
        e.stopPropagation();
        const isVisible = popup.classList.contains('visible');
        if (isVisible) {
            hidePopup();
        } else {
            showPopup();
        }
    };
    quotaEl.addEventListener('click', toggle);
    document.addEventListener('click', (e) => {
        if (!quotaEl.contains(e.target) && !popup.contains(e.target)) {
            hidePopup();
        }
    });
    popup.addEventListener('click', (e) => {
        e.stopPropagation();
    });
}
