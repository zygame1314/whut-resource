function showChangeNicknameModal() {
    const modal = document.createElement('div');
    modal.className = 'auth-modal';
    modal.innerHTML = `
        <div class="auth-box">
            <button id="close-modal" class="close-modal-btn" aria-label="关闭">
                <i class="fas fa-times"></i>
            </button>
            <h2 class="auth-title">修改昵称</h2>
            <form id="change-nickname-form">
                <div class="form-group">
                    <label>新昵称</label>
                    <div class="input-with-icon">
                        <i class="fas fa-signature"></i>
                        <input type="text" id="new-nickname" required class="form-control" placeholder="请输入新昵称" value="${escapeHtml(currentUser.nickname || '')}" maxlength="20">
                    </div>
                </div>
                <button type="submit" class="primary-btn full-width">确认修改</button>
            </form>
        </div>
    `;
    document.body.appendChild(modal);
    const closeBtn = modal.querySelector('#close-modal');
    const closeNicknameModal = () => closeAuthModal(modal);
    closeBtn.onclick = closeNicknameModal;
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closeNicknameModal });
    }
    const form = modal.querySelector('#change-nickname-form');
    form.onsubmit = async (e) => {
        e.preventDefault();
        const newNickname = document.getElementById('new-nickname').value.trim();
        if (!newNickname) {
            showNotification('昵称不能为空', 'error');
            return;
        }
        if (newNickname.length > 20) {
            showNotification('昵称过长', 'error');
            return;
        }
        try {
            const res = await fetch(AUTH_API_URL, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                    action: 'change-nickname',
                    newNickname
                })
            });
            const data = await res.json();
            if (data.success) {
                showNotification('昵称修改成功', 'success');
                currentUser.nickname = newNickname;
                updateAuthUI();
                closeAuthModal(modal);
            } else {
                showNotification(data.error || '修改失败', 'error');
            }
        } catch (err) {
            console.error(err);
            showNotification('网络错误', 'error');
        }
    };
}
function showForgotPasswordModal(prefillEmail = '') {
    const modal = document.createElement('div');
    modal.className = 'auth-modal';
    modal.innerHTML = `
        <div class="auth-box">
            <button id="close-modal" class="close-modal-btn" aria-label="关闭">
                <i class="fas fa-times"></i>
            </button>
            <h2 class="auth-title">找回密码</h2>
            <div id="reset-step-1">
                <form id="reset-form-step1">
                    <div class="form-group">
                        <label>邮箱 (@whut.edu.cn)</label>
                        <div class="input-with-icon">
                            <i class="fas fa-envelope"></i>
                            <input type="email" id="reset-email" required class="form-control" placeholder="请输入注册时使用的邮箱" value="${escapeHtml(prefillEmail)}">
                        </div>
                    </div>
                    <div class="form-group">
                        <label>新密码</label>
                        <div class="input-with-icon password-input-wrapper">
                            <i class="fas fa-lock"></i>
                            <input type="password" id="reset-new-password" required class="form-control" placeholder="请输入新密码（至少6位）" minlength="6">
                            <button type="button" class="password-toggle" data-target="reset-new-password" title="显示/隐藏密码">
                                <i class="fas fa-eye"></i>
                            </button>
                        </div>
                    </div>
                    <div class="form-group">
                        <label>确认新密码</label>
                        <div class="input-with-icon password-input-wrapper">
                            <i class="fas fa-shield-alt"></i>
                            <input type="password" id="reset-new-password-confirm" required class="form-control" placeholder="请再次输入新密码" minlength="6">
                            <button type="button" class="password-toggle" data-target="reset-new-password-confirm" title="显示/隐藏密码">
                                <i class="fas fa-eye"></i>
                            </button>
                        </div>
                    </div>
                    <div class="form-group">
                        <div id="hcaptcha-reset-widget" class="captcha-widget" style="display:none;"></div>
                        <div id="pow-reset-status" class="pow-card">
                            <div class="pow-visual">
                                <svg class="pow-ring-svg" viewBox="0 0 44 44">
                                    <circle class="pow-ring-bg" cx="22" cy="22" r="18"/>
                                    <circle class="pow-ring-progress" cx="22" cy="22" r="18"/>
                                </svg>
                                <div class="pow-ring-content">
                                    <i class="fas fa-shield-alt pow-icon"></i>
                                    <i class="fas fa-check pow-check" style="display:none;"></i>
                                </div>
                            </div>
                            <div class="pow-info">
                                <div class="pow-label">点击完成人机验证</div>
                                <div class="pow-rank" style="display:none;"></div>
                                <div class="pow-hash"><span class="pow-hash-label">hash</span> <span class="pow-hash-value">--------</span></div>
                                <div class="pow-nonce-row"><span class="pow-nonce-label">nonce</span> <span class="pow-nonce">0</span></div>
                            </div>
                        </div>
                    </div>
                    <button type="submit" id="get-reset-code-btn" class="primary-btn full-width">获取验证码</button>
                </form>
            </div>
            <div id="reset-step-2" style="display: none;">
                <div class="verify-instructions">
                    <div class="step-indicator">
                        <span class="step done">1</span>
                        <span class="step-line"></span>
                        <span class="step active">2</span>
                        <span class="step-line"></span>
                        <span class="step">3</span>
                    </div>
                    <div class="verify-code-display">
                        <div class="verify-code-label">你的验证码</div>
                        <div class="verify-code" id="display-reset-code">Reset-XXXXXX</div>
                        <button type="button" id="copy-reset-code-btn" class="secondary-btn verify-action-btn">
                            <i class="fas fa-copy"></i> 复制验证码
                        </button>
                    </div>
                    <div class="verify-steps">
                        <h4><i class="fas fa-envelope-open-text"></i> 操作步骤</h4>
                        <div class="verify-step-item">
                            <div class="verify-step-num">1</div>
                            <div class="verify-step-body">
                                <div class="verify-step-title">打开学校邮箱</div>
                                <div class="verify-step-detail">使用 <strong id="display-reset-user-email">xxx@whut.edu.cn</strong> 登录邮箱</div>
                                <div class="verify-step-warning"><i class="fas fa-exclamation-triangle"></i> 发件人地址必须与上方完全一致，请勿混淆别名邮箱和学号邮箱</div>
                            </div>
                        </div>
                        <div class="verify-step-item">
                            <div class="verify-step-num">2</div>
                            <div class="verify-step-body">
                                <div class="verify-step-title">新建邮件</div>
                                <div class="verify-step-detail">点击「写邮件」或「新建邮件」</div>
                            </div>
                        </div>
                        <div class="verify-step-item">
                            <div class="verify-step-num">3</div>
                            <div class="verify-step-body">
                                <div class="verify-step-title">填写收件人</div>
                                <div class="verify-step-detail"><span class="copy-target"><strong id="display-reset-bot-email">email-bot@haolishare.com</strong><button type="button" id="copy-reset-bot-btn" class="icon-btn" title="复制"><i class="fas fa-copy"></i></button></span></div>
                            </div>
                        </div>
                        <div class="verify-step-item">
                            <div class="verify-step-num">4</div>
                            <div class="verify-step-body">
                                <div class="verify-step-title">邮件主题填验证码</div>
                                <div class="verify-step-detail">将上方的验证码 <code id="display-reset-code-inline">Reset-XXXXXX</code> 粘贴到邮件主题（标题）栏</div>
                            </div>
                        </div>
                        <div class="verify-step-item">
                            <div class="verify-step-num">5</div>
                            <div class="verify-step-body">
                                <div class="verify-step-title">发送并等待</div>
                                <div class="verify-step-detail">邮件正文留空即可，发送后点击下方按钮</div>
                            </div>
                        </div>
                    </div>
                    <div class="verify-wrong-sender" id="reset-wrong-sender" style="display:none;"></div>
                    <div class="verify-status" id="reset-verify-status">
                        <i class="fas fa-envelope"></i> 发送邮件后，请点击下方按钮验证
                        <div class="verify-timer">剩余时间：<span id="reset-countdown">30:00</span></div>
                    </div>
                    <button type="button" id="check-reset-verify-btn" class="primary-btn full-width verify-action-btn">
                        <i class="fas fa-check-circle"></i> 我已发送邮件
                    </button>
                    <button type="button" id="back-to-reset-step1" class="secondary-btn full-width verify-action-btn">
                        <i class="fas fa-arrow-left"></i> 返回修改信息
                    </button>
                </div>
            </div>
            <div id="reset-step-3" style="display: none;">
                <div class="success-display">
                    <i class="fas fa-check-circle"></i>
                    <h3>密码重置成功！</h3>
                    <p>密码已更新，已自动登录。</p>
                    <button type="button" id="go-login-after-reset-btn" class="primary-btn full-width">
                        <i class="fas fa-home"></i> 进入首页
                    </button>
                </div>
            </div>
            <p class="auth-footer">
                <a href="#" id="back-to-login">返回登录</a>
            </p>
        </div>
    `;
    document.body.appendChild(modal);
    initPasswordToggles(modal);
    const resetPowEl = modal.querySelector('#pow-reset-status');
    const resetPowCtrl = resetPowEl ? initPowCard(resetPowEl, undefined, 'prepare-reset', () => [
        document.getElementById('reset-email').value.trim()
    ]) : null;
    const closeBtn = modal.querySelector('#close-modal');
    const backToLoginLink = modal.querySelector('#back-to-login');
    const closeForgotModal = () => {
        if (window.resetPollingTimer) {
            clearInterval(window.resetPollingTimer);
        }
        closeAuthModal(modal);
    };
    closeBtn.onclick = closeForgotModal;
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closeForgotModal });
    }
    backToLoginLink.onclick = (e) => {
        e.preventDefault();
        if (window.resetPollingTimer) {
            clearInterval(window.resetPollingTimer);
        }
        closeAuthModal(modal, () => showAuthModal('login'));
    };
    const step1Form = modal.querySelector('#reset-form-step1');
    const step1Div = modal.querySelector('#reset-step-1');
    const step2Div = modal.querySelector('#reset-step-2');
    const step3Div = modal.querySelector('#reset-step-3');
    const backBtn = modal.querySelector('#back-to-reset-step1');
    const goLoginBtn = modal.querySelector('#go-login-after-reset-btn');
    let currentEmail = '';
    let currentNewPassword = '';
    step1Form.onsubmit = async (e) => {
        e.preventDefault();
        const email = document.getElementById('reset-email').value.trim();
        const newPassword = document.getElementById('reset-new-password').value;
        const emailRegex = /^[^\s@]+@whut\.edu\.cn$/;
        if (!email || !emailRegex.test(email)) {
            showNotification('请输入有效的学校邮箱地址', 'error');
            return;
        }
        if (!newPassword || newPassword.length < 6) {
            showNotification('新密码至少需要6个字符', 'error');
            return;
        }
        const newPasswordConfirm = document.getElementById('reset-new-password-confirm').value;
        if (newPassword !== newPasswordConfirm) {
            showNotification('两次输入的密码不一致', 'error');
            return;
        }
        let powPayload = null;
        if (resetPowCtrl) {
            if (!resetPowCtrl.isSolved()) {
                if (!resetPowCtrl.isSolving()) {
                    resetPowEl.click();
                }
                showNotification('请先完成人机验证', 'error');
                return;
            }
            powPayload = resetPowCtrl.getResult();
            const bindOk = powPayload && powPayload.powBind === await powBindHash('prepare-reset', [
                document.getElementById('reset-email').value.trim()
            ]);
            if (powPayload && !bindOk) {
                resetPowCtrl.reset();
                showNotification('表单内容已变更，请重新完成人机验证', 'error');
                return;
            }
        }
        const getCodeBtn = modal.querySelector('#get-reset-code-btn');
        getCodeBtn.disabled = true;
        getCodeBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 处理中...';
        try {
            const res = await fetch(AUTH_API_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'prepare-reset',
                    email,
                    newPassword,
                    powToken: powPayload.powToken,
                    powBind: powPayload.powBind
                })
            });
            const data = await res.json();
            if (data.success) {
                currentEmail = email;
                currentNewPassword = newPassword;
                step1Div.style.display = 'none';
                step2Div.style.display = 'block';
                modal.querySelector('#display-reset-code').textContent = data.verifyCode;
                modal.querySelector('#display-reset-code-inline').textContent = data.verifyCode;
                modal.querySelector('#display-reset-user-email').textContent = email;
                modal.querySelector('#display-reset-bot-email').textContent = data.botEmail;
                modal.querySelector('#copy-reset-code-btn').onclick = () => {
                    navigator.clipboard.writeText(data.verifyCode);
                    showNotification('验证码已复制', 'success');
                };
                modal.querySelector('#copy-reset-bot-btn').onclick = () => {
                    navigator.clipboard.writeText(data.botEmail);
                    showNotification('收信地址已复制', 'success');
                };
                if (modal._verificationCountdownTimer) {
                    clearInterval(modal._verificationCountdownTimer);
                    modal._verificationCountdownTimer = null;
                }
                let remainingSeconds = data.expiresAt
                    ? Math.max(0, Math.floor((new Date(data.expiresAt) - Date.now()) / 1000))
                    : (data.expiresIn || 30) * 60;
                const countdownEl = modal.querySelector('#reset-countdown');
                modal._verificationCountdownTimer = setInterval(() => {
                    remainingSeconds--;
                    const mins = Math.floor(remainingSeconds / 60);
                    const secs = remainingSeconds % 60;
                    countdownEl.textContent = `${mins}:${secs.toString().padStart(2, '0')}`;
                    if (remainingSeconds <= 0) {
                        clearInterval(modal._verificationCountdownTimer);
                        modal._verificationCountdownTimer = null;
                        modal.querySelector('#reset-verify-status').innerHTML = '<i class="fas fa-exclamation-triangle u-color-error"></i> 验证码已过期，请返回重新获取';
                    }
                }, 1000);
                const checkResetVerifyBtn = modal.querySelector('#check-reset-verify-btn');
                checkResetVerifyBtn.onclick = () => {
                    startEmailStatusPolling(checkResetVerifyBtn, {
                        action: 'check-reset-status',
                        payload: { email: currentEmail },
                        mainCountdownTimer: modal._verificationCountdownTimer,
                        onWrongSender: (wrongSender) => {
                            const hintEl = modal.querySelector('#reset-wrong-sender');
                            hintEl.innerHTML = `<i class="fas fa-exclamation-triangle"></i> 检测到使用 <strong>${escapeHtml(wrongSender)}</strong> 发送了邮件，但需要使用 <strong>${escapeHtml(currentEmail)}</strong> 发送。请用正确的邮箱重新发送验证码。`;
                            hintEl.style.display = 'block';
                        },
                        onSuccess: async () => {
                            modal.querySelector('#reset-wrong-sender').style.display = 'none';
                            step2Div.style.display = 'none';
                            step3Div.style.display = 'block';
                            showNotification('密码重置成功！', 'success');
                            try {
                                const loginData = await silentLoginWithPow(currentEmail, currentNewPassword);
                                if (loginData.success) {
                                    token = loginData.token;
                                    localStorage.setItem('authToken', token);
                                    currentUser = loginData.user;
                                    window.currentUser = currentUser;
                                    document.dispatchEvent(new Event('authSuccess'));
                                    if (window.releaseRequests) window.releaseRequests(true);
                                }
                            } catch (_) { }
                        },
                        onExpired: () => {
                            modal.querySelector('#reset-wrong-sender').style.display = 'none';
                            modal.querySelector('#reset-verify-status').innerHTML = '<i class="fas fa-exclamation-triangle u-color-error"></i> 验证码已过期，请重新获取';
                            checkResetVerifyBtn.style.display = 'none';
                        }
                    });
                };
            } else {
                if (data.envMissing && data.envMissing.length && resetPowCtrl) {
                    resetPowCtrl.reset();
                    resetPowCtrl.setEnvFallback(true);
                    showNotification(`${data.error}。已切换为加强人机验证，请重新点击验证`, 'error', 6000);
                } else {
                    showNotification(data.error, 'error');
                    if (resetPowCtrl) resetPowCtrl.reset();
                }
                getCodeBtn.disabled = false;
                getCodeBtn.innerHTML = '获取验证码';
            }
        } catch (err) {
            showNotification('请求失败: ' + err.message, 'error');
            if (resetPowCtrl) resetPowCtrl.reset();
            getCodeBtn.disabled = false;
            getCodeBtn.innerHTML = '获取验证码';
        }
    };
    backBtn.onclick = () => {
        if (window.resetPollingTimer) {
            clearInterval(window.resetPollingTimer);
            window.resetPollingTimer = null;
        }
        if (modal._verificationCountdownTimer) {
            clearInterval(modal._verificationCountdownTimer);
            modal._verificationCountdownTimer = null;
        }
        step2Div.style.display = 'none';
        step1Div.style.display = 'block';
        const getCodeBtn = modal.querySelector('#get-reset-code-btn');
        getCodeBtn.disabled = false;
        getCodeBtn.innerHTML = '获取验证码';
    };
    goLoginBtn.onclick = () => {
        closeAuthModal(modal);
    };
}
function showChangePasswordModal(onClose) {
    const modal = document.createElement('div');
    modal.className = 'auth-modal';
    modal.innerHTML = `
        <div class="auth-box">
            <button id="close-modal" class="close-modal-btn" aria-label="关闭">
                <i class="fas fa-times"></i>
            </button>
            <h2 class="auth-title">修改密码</h2>
            <form id="change-pwd-form">
                <div class="form-group">
                    <label>旧密码</label>
                    <div class="input-with-icon password-input-wrapper">
                        <i class="fas fa-key"></i>
                        <input type="password" id="old-password" required class="form-control" placeholder="请输入旧密码">
                        <button type="button" class="password-toggle" data-target="old-password" title="显示/隐藏密码">
                            <i class="fas fa-eye"></i>
                        </button>
                    </div>
                </div>
                <div class="form-group">
                    <label>新密码</label>
                    <div class="input-with-icon password-input-wrapper">
                        <i class="fas fa-lock"></i>
                        <input type="password" id="new-password" required class="form-control" placeholder="请输入新密码">
                        <button type="button" class="password-toggle" data-target="new-password" title="显示/隐藏密码">
                            <i class="fas fa-eye"></i>
                        </button>
                    </div>
                </div>
                <button type="submit" class="primary-btn full-width">确认修改</button>
            </form>
        </div>
    `;
    document.body.appendChild(modal);
    const closeBtn = modal.querySelector('#close-modal');
    const closePwdModal = () => closeAuthModal(modal, onClose);
    closeBtn.onclick = closePwdModal;
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closePwdModal });
    }
    initPasswordToggles(modal);
    const form = modal.querySelector('#change-pwd-form');
    form.onsubmit = async (e) => {
        e.preventDefault();
        const oldPassword = document.getElementById('old-password').value;
        const newPassword = document.getElementById('new-password').value;
        if (newPassword.length < 6) {
            showNotification('新密码至少需要6个字符', 'error');
            return;
        }
        try {
            const res = await fetch(AUTH_API_URL, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                    action: 'change-password',
                    email: currentUser.email,
                    oldPassword,
                    newPassword
                })
            });
            const data = await res.json();
            if (data.success) {
                showNotification('密码修改成功', 'success');
                closeAuthModal(modal, onClose);
            } else {
                showNotification(data.error || '修改失败', 'error');
            }
        } catch (err) {
            console.error(err);
            showNotification('网络错误', 'error');
        }
    };
}
function showChangeEmailModal() {
    const modal = document.createElement('div');
    modal.className = 'auth-modal';
    modal.innerHTML = `
        <div class="auth-box">
            <button id="close-modal" class="close-modal-btn" aria-label="关闭">
                <i class="fas fa-times"></i>
            </button>
            <h2 class="auth-title">修改邮箱</h2>
            <div id="change-email-step-1">
                <form id="change-email-form-step1">
                    <div class="form-group">
                        <label>新邮箱 (@whut.edu.cn)</label>
                        <div class="input-with-icon">
                            <i class="fas fa-envelope"></i>
                            <input type="email" id="new-email-input" required class="form-control" placeholder="请输入你的新学校邮箱">
                        </div>
                    </div>
                    <div class="form-group">
                        <div id="hcaptcha-change-email-widget" class="captcha-widget" style="display:none;"></div>
                        <div id="pow-change-email-status" class="pow-card">
                            <div class="pow-visual">
                                <svg class="pow-ring-svg" viewBox="0 0 44 44">
                                    <circle class="pow-ring-bg" cx="22" cy="22" r="18"/>
                                    <circle class="pow-ring-progress" cx="22" cy="22" r="18"/>
                                </svg>
                                <div class="pow-ring-content">
                                    <i class="fas fa-shield-alt pow-icon"></i>
                                    <i class="fas fa-check pow-check" style="display:none;"></i>
                                </div>
                            </div>
                            <div class="pow-info">
                                <div class="pow-label">点击完成人机验证</div>
                                <div class="pow-rank" style="display:none;"></div>
                                <div class="pow-hash"><span class="pow-hash-label">hash</span> <span class="pow-hash-value">--------</span></div>
                                <div class="pow-nonce-row"><span class="pow-nonce-label">nonce</span> <span class="pow-nonce">0</span></div>
                            </div>
                        </div>
                    </div>
                    <button type="submit" id="get-change-code-btn" class="primary-btn full-width">获取验证码</button>
                </form>
            </div>
            <div id="change-email-step-2" style="display: none;">
                <div class="verify-instructions">
                    <div class="step-indicator">
                        <span class="step done">1</span>
                        <span class="step-line"></span>
                        <span class="step active">2</span>
                        <span class="step-line"></span>
                        <span class="step">3</span>
                    </div>
                    <div class="verify-code-display">
                        <div class="verify-code-label">你的验证码</div>
                        <div class="verify-code" id="display-change-code">Change-XXXXXX</div>
                        <button type="button" id="copy-change-code-btn" class="secondary-btn verify-action-btn">
                            <i class="fas fa-copy"></i> 复制验证码
                        </button>
                    </div>
                    <div class="verify-steps">
                        <h4><i class="fas fa-envelope-open-text"></i> 操作步骤</h4>
                        <div class="verify-step-item">
                            <div class="verify-step-num">1</div>
                            <div class="verify-step-body">
                                <div class="verify-step-title">打开新邮箱</div>
                                <div class="verify-step-detail">使用 <strong id="display-change-new-email">xxx@whut.edu.cn</strong> 登录邮箱</div>
                            </div>
                        </div>
                        <div class="verify-step-item">
                            <div class="verify-step-num">2</div>
                            <div class="verify-step-body">
                                <div class="verify-step-title">新建邮件</div>
                                <div class="verify-step-detail">点击「写邮件」或「新建邮件」</div>
                            </div>
                        </div>
                        <div class="verify-step-item">
                            <div class="verify-step-num">3</div>
                            <div class="verify-step-body">
                                <div class="verify-step-title">填写收件人</div>
                                <div class="verify-step-detail"><span class="copy-target"><strong id="display-change-bot-email">email-bot@haolishare.com</strong><button type="button" id="copy-change-bot-btn" class="icon-btn" title="复制"><i class="fas fa-copy"></i></button></span></div>
                            </div>
                        </div>
                        <div class="verify-step-item">
                            <div class="verify-step-num">4</div>
                            <div class="verify-step-body">
                                <div class="verify-step-title">邮件主题填验证码</div>
                                <div class="verify-step-detail">将上方的验证码 <code id="display-change-code-inline">Change-XXXXXX</code> 粘贴到邮件主题（标题）栏</div>
                            </div>
                        </div>
                        <div class="verify-step-item">
                            <div class="verify-step-num">5</div>
                            <div class="verify-step-body">
                                <div class="verify-step-title">发送并等待</div>
                                <div class="verify-step-detail">邮件正文留空即可，发送后点击下方按钮</div>
                            </div>
                        </div>
                    </div>
                    <div class="verify-wrong-sender" id="change-wrong-sender" style="display:none;"></div>
                    <div class="verify-status" id="change-verify-status">
                        <i class="fas fa-envelope"></i> 发送邮件后，请点击下方按钮验证
                        <div class="verify-timer">剩余时间：<span id="change-countdown">30:00</span></div>
                    </div>
                    <button type="button" id="check-change-verify-btn" class="primary-btn full-width verify-action-btn">
                        <i class="fas fa-check-circle"></i> 我已发送邮件
                    </button>
                    <button type="button" id="back-to-change-step1" class="secondary-btn full-width verify-action-btn">
                        <i class="fas fa-arrow-left"></i> 返回修改地址
                    </button>
                </div>
            </div>
            <div id="change-email-step-3" style="display: none;">
                <div class="success-display">
                    <i class="fas fa-check-circle"></i>
                    <h3>邮箱换绑成功！</h3>
                    <p>你的账号邮箱已成功更新。为保证账户安全，请使用新邮箱重新登录。</p>
                    <button type="button" id="relogin-after-change-btn" class="primary-btn full-width">
                        <i class="fas fa-sign-in-alt"></i> 重新登录
                    </button>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    const changeEmailPowEl = modal.querySelector('#pow-change-email-status');
    const changeEmailPowCtrl = changeEmailPowEl ? initPowCard(changeEmailPowEl, undefined, 'prepare-change-email', () => [
        document.getElementById('new-email-input').value.trim()
    ]) : null;
    const closeBtn = modal.querySelector('#close-modal');
    const closeEmailModal = () => {
        if (window.changePollingTimer) clearInterval(window.changePollingTimer);
        closeAuthModal(modal);
    };
    closeBtn.onclick = closeEmailModal;
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closeEmailModal });
    }
    const step1Form = modal.querySelector('#change-email-form-step1');
    const step1Div = modal.querySelector('#change-email-step-1');
    const step2Div = modal.querySelector('#change-email-step-2');
    const step3Div = modal.querySelector('#change-email-step-3');
    const backBtn = modal.querySelector('#back-to-change-step1');
    const reloginBtn = modal.querySelector('#relogin-after-change-btn');
    let targetNewEmail = '';
    step1Form.onsubmit = async (e) => {
        e.preventDefault();
        const newEmail = document.getElementById('new-email-input').value.trim();
        const emailRegex = /^[^\s@]+@whut\.edu\.cn$/;
        if (!newEmail || !emailRegex.test(newEmail)) {
            showNotification('请输入有效的学校邮箱地址', 'error');
            return;
        }
        if (newEmail === currentUser.email) {
            showNotification('新邮箱不能与旧邮箱相同', 'error');
            return;
        }
        let powPayload = null;
        if (changeEmailPowCtrl) {
            if (!changeEmailPowCtrl.isSolved()) {
                if (!changeEmailPowCtrl.isSolving()) {
                    changeEmailPowEl.click();
                }
                showNotification('请先完成人机验证', 'error');
                return;
            }
            powPayload = changeEmailPowCtrl.getResult();
            const bindOk = powPayload && powPayload.powBind === await powBindHash('prepare-change-email', [
                document.getElementById('new-email-input').value.trim()
            ]);
            if (powPayload && !bindOk) {
                changeEmailPowCtrl.reset();
                showNotification('表单内容已变更，请重新完成人机验证', 'error');
                return;
            }
        }
        const getCodeBtn = modal.querySelector('#get-change-code-btn');
        getCodeBtn.disabled = true;
        getCodeBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 处理中...';
        try {
            const res = await fetch(AUTH_API_URL, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify({
                    action: 'prepare-change-email',
                    newEmail,
                    powToken: powPayload.powToken,
                    powBind: powPayload.powBind
                })
            });
            const data = await res.json();
            if (data.success) {
                targetNewEmail = newEmail;
                step1Div.style.display = 'none';
                step2Div.style.display = 'block';
                modal.querySelector('#display-change-code').textContent = data.verifyCode;
                modal.querySelector('#display-change-code-inline').textContent = data.verifyCode;
                modal.querySelector('#display-change-new-email').textContent = newEmail;
                modal.querySelector('#display-change-bot-email').textContent = data.botEmail;
                modal.querySelector('#copy-change-code-btn').onclick = () => {
                    navigator.clipboard.writeText(data.verifyCode);
                    showNotification('验证码已复制', 'success');
                };
                modal.querySelector('#copy-change-bot-btn').onclick = () => {
                    navigator.clipboard.writeText(data.botEmail);
                    showNotification('收信地址已复制', 'success');
                };
                if (modal._verificationCountdownTimer) {
                    clearInterval(modal._verificationCountdownTimer);
                    modal._verificationCountdownTimer = null;
                }
                let remainingSeconds = data.expiresAt
                    ? Math.max(0, Math.floor((new Date(data.expiresAt) - Date.now()) / 1000))
                    : (data.expiresIn || 30) * 60;
                const countdownEl = modal.querySelector('#change-countdown');
                modal._verificationCountdownTimer = setInterval(() => {
                    remainingSeconds--;
                    const mins = Math.floor(remainingSeconds / 60);
                    const secs = remainingSeconds % 60;
                    countdownEl.textContent = `${mins}:${secs.toString().padStart(2, '0')}`;
                    if (remainingSeconds <= 0) {
                        clearInterval(modal._verificationCountdownTimer);
                        modal._verificationCountdownTimer = null;
                        modal.querySelector('#change-verify-status').innerHTML = '<i class="fas fa-exclamation-triangle u-color-error"></i> 验证码已过期，请重新获取';
                    }
                }, 1000);
                const checkBtn = modal.querySelector('#check-change-verify-btn');
                checkBtn.onclick = () => {
                    startEmailStatusPolling(checkBtn, {
                        action: 'check-email-change-status',
                        mainCountdownTimer: modal._verificationCountdownTimer,
                        onWrongSender: (wrongSender) => {
                            const hintEl = modal.querySelector('#change-wrong-sender');
                            hintEl.innerHTML = `<i class="fas fa-exclamation-triangle"></i> 检测到使用 <strong>${escapeHtml(wrongSender)}</strong> 发送了邮件，但需要使用 <strong>${escapeHtml(targetNewEmail)}</strong> 发送。请用正确的邮箱重新发送验证码。`;
                            hintEl.style.display = 'block';
                        },
                        onSuccess: () => {
                            modal.querySelector('#change-wrong-sender').style.display = 'none';
                            step2Div.style.display = 'none';
                            step3Div.style.display = 'block';
                            showNotification('邮箱更新成功！', 'success');
                        },
                        onExpired: () => {
                            modal.querySelector('#change-wrong-sender').style.display = 'none';
                            modal.querySelector('#change-verify-status').innerHTML = '<i class="fas fa-exclamation-triangle u-color-error"></i> 验证码已过期，请重新获取';
                            checkBtn.style.display = 'none';
                        }
                    });
                };
            } else {
                if (data.envMissing && data.envMissing.length && changeEmailPowCtrl) {
                    changeEmailPowCtrl.reset();
                    changeEmailPowCtrl.setEnvFallback(true);
                    showNotification(`${data.error}。已切换为加强人机验证，请重新点击验证`, 'error', 6000);
                } else {
                    showNotification(data.error, 'error');
                    if (changeEmailPowCtrl) changeEmailPowCtrl.reset();
                }
                getCodeBtn.disabled = false;
                getCodeBtn.innerHTML = '获取验证码';
            }
        } catch (err) {
            showNotification('请求失败: ' + err.message, 'error');
            if (changeEmailPowCtrl) changeEmailPowCtrl.reset();
            getCodeBtn.disabled = false;
        }
    };
    backBtn.onclick = () => {
        if (window.changePollingTimer) {
            clearInterval(window.changePollingTimer);
            window.changePollingTimer = null;
        }
        if (modal._verificationCountdownTimer) {
            clearInterval(modal._verificationCountdownTimer);
            modal._verificationCountdownTimer = null;
        }
        step2Div.style.display = 'none';
        step1Div.style.display = 'block';
    };
    reloginBtn.onclick = () => {
        logout();
        closeAuthModal(modal, () => showAuthModal('login'));
    };
}
function showPasskeyManageModal() {
    const modal = document.createElement('div');
    modal.className = 'auth-modal';
    modal.innerHTML = `
        <div class="auth-box">
            <button id="close-modal" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button>
            <h2 class="auth-title"><i class="fas fa-fingerprint"></i> 通行密钥管理</h2>
            <div id="passkey-list-container" style="min-height:100px;">
                ${renderPrismLoaderMarkup({ icon: 'fas fa-fingerprint', text: '正在读取通行密钥', size: 'sm' })}
            </div>
            <div style="margin-top:1rem; border-top: 1px dashed var(--border-color); padding-top: 1rem;">
                <button type="button" id="add-passkey-btn" class="primary-btn full-width"><i class="fas fa-plus"></i> 添加新通行密钥</button>
            </div>
            <p class="auth-footer" style="font-size:0.85rem; margin-top:0.8rem;">
                <i class="fas fa-info-circle"></i> 通行密钥支持指纹、面容、YubiKey 等方式登录
            </p>
        </div>
    `;
    document.body.appendChild(modal);
    const closePasskeyModal = () => closeAuthModal(modal);
    modal.querySelector('#close-modal').onclick = closePasskeyModal;
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closePasskeyModal });
    }

    async function loadPasskeys() {
        const container = modal.querySelector('#passkey-list-container');
        try {
            const res = await fetch(API_ENDPOINTS.passkey, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` }, body: JSON.stringify({ action: 'list' }) });
            const data = await res.json();
            if (!data.success) throw new Error(data.error);
            const passkeys = data.passkeys || [];
            if (passkeys.length === 0) {
                container.innerHTML = '<div style="text-align:center;padding:2rem;color:var(--text-secondary);"><i class="fas fa-key" style="font-size:2rem;margin-bottom:0.5rem;display:block;"></i>暂无通行密钥<br><small>添加一个即可使用指纹/面容快速登录</small></div>';
                return;
            }
            container.innerHTML = passkeys.map(pk => `
                <div class="passkey-item" data-id="${pk.id}" style="display:flex;align-items:center;justify-content:space-between;padding:0.8rem;border:1px solid var(--border-color);border-radius:8px;margin-bottom:0.5rem;">
                    <div style="flex:1;">
                        <div style="font-weight:600;"><i class="fas fa-key" style="color:var(--primary-color);margin-right:0.3rem;"></i> <span class="pk-name">${escapeHtml(pk.device_name)}</span></div>
                        <div style="font-size:0.8rem;color:var(--text-secondary);margin-top:0.2rem;">
                            创建: ${formatDateLocal(pk.created_at)}${pk.last_used_at ? ' · 最后使用: ' + formatDateLocal(pk.last_used_at) : ''}
                        </div>
                    </div>
                    <div style="display:flex;gap:0.3rem;margin-left:0.5rem;">
                        <button class="icon-btn pk-rename-btn" title="重命名" data-id="${pk.id}" data-name="${escapeHtml(pk.device_name)}"><i class="fas fa-pen"></i></button>
                        <button class="icon-btn pk-delete-btn" title="删除" data-id="${pk.id}" style="color:var(--color-error,#e74c3c);"><i class="fas fa-trash"></i></button>
                    </div>
                </div>
            `).join('');
            container.querySelectorAll('.pk-rename-btn').forEach(btn => {
                btn.onclick = async () => {
                    const id = btn.dataset.id;
                    const oldName = btn.dataset.name;
                    const newName = await showPrompt({ title: '重命名通行密钥', message: '输入新名称:', initialValue: oldName, placeholder: '设备名称', confirmText: '保存', cancelText: '取消' });
                    if (!newName || newName.trim() === oldName) return;
                    const r = await fetch(API_ENDPOINTS.passkey, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` }, body: JSON.stringify({ action: 'rename', passkeyId: parseInt(id), newName: newName.trim() }) });
                    const d = await r.json();
                    if (d.success) { showNotification('已重命名', 'success'); loadPasskeys(); }
                    else showNotification(d.error || '重命名失败', 'error');
                };
            });
            container.querySelectorAll('.pk-delete-btn').forEach(btn => {
                btn.onclick = async () => {
                    const confirmed = await showConfirmation({ title: '删除通行密钥', message: '确定删除此通行密钥？<br>删除后将无法使用该密钥登录。', confirmText: '删除', confirmClass: 'danger' });
                    if (!confirmed) return;
                    const id = btn.dataset.id;
                    const r = await fetch(API_ENDPOINTS.passkey, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` }, body: JSON.stringify({ action: 'delete', passkeyId: parseInt(id) }) });
                    const d = await r.json();
                    if (d.success) { showNotification('已删除', 'success'); loadPasskeys(); }
                    else showNotification(d.error || '删除失败', 'error');
                };
            });
        } catch (e) {
            container.innerHTML = `<div style="text-align:center;padding:2rem;color:var(--color-error);">加载失败: ${e.message}</div>`;
        }
    }

    loadPasskeys();

    modal.querySelector('#add-passkey-btn').onclick = async () => {
        const btn = modal.querySelector('#add-passkey-btn');
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 请验证身份...';
        try {
            const b64ToAb = (s) => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/')); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a.buffer; };
            const abToB64 = (ab) => btoa(String.fromCharCode(...new Uint8Array(ab))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
            const optRes = await fetch(API_ENDPOINTS.passkey, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` }, body: JSON.stringify({ action: 'register-options' }) });
            const optData = await optRes.json();
            if (!optData.success) throw new Error(optData.error);
            const opts = optData.options;
            const cred = await navigator.credentials.create({
                publicKey: {
                    rp: opts.rp,
                    user: { id: new Uint8Array(b64ToAb(opts.user.id)), name: opts.user.name, displayName: opts.user.displayName },
                    challenge: new Uint8Array(b64ToAb(opts.challenge)),
                    pubKeyCredParams: opts.pubKeyCredParams,
                    authenticatorSelection: opts.authenticatorSelection,
                    timeout: opts.timeout,
                    attestation: opts.attestation
                }
            });
            const verifyRes = await fetch(API_ENDPOINTS.passkey, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` }, body: JSON.stringify({ action: 'register-verify', challengeToken: optData.challengeToken, credential: { id: cred.id, rawId: abToB64(cred.rawId), response: { attestationObject: abToB64(cred.response.attestationObject), clientDataJSON: abToB64(cred.response.clientDataJSON) }, type: cred.type }, deviceName: getDeviceName() }) });
            const verifyData = await verifyRes.json();
            if (verifyData.success) { showNotification('通行密钥添加成功！', 'success'); loadPasskeys(); }
            else throw new Error(verifyData.error);
        } catch (e) {
            if (e.name !== 'NotAllowedError' && e.name !== 'AbortError') showNotification('添加失败: ' + e.message, 'error');
        } finally {
            btn.disabled = false;
            btn.innerHTML = '<i class="fas fa-plus"></i> 添加新通行密钥';
        }
    };
}
function showChangeAvatarModal() {
    if (!currentUser) return;
    const CANVAS_SIZE = 256;
    const MAX_UPLOAD_BYTES = 50 * 1024;
    const currentUrl = (typeof getAvatarUrl === 'function') ? getAvatarUrl(currentUser.avatar_key) : '';
    const isAvatarBanned = Boolean(currentUser.avatar_banned);

    const modal = document.createElement('div');
    modal.className = 'auth-modal avatar-auth-modal';
    modal.innerHTML = `
        <div class="auth-box avatar-modal-box">
            <button id="close-modal" class="close-modal-btn" aria-label="关闭">
                <i class="fas fa-times"></i>
            </button>
            <div class="avatar-modal-header">
                <div class="avatar-modal-icon"><i class="fas fa-camera"></i></div>
                <div class="avatar-modal-titles">
                    <h2 class="auth-title">更换头像</h2>
                    <p class="avatar-modal-subtitle">自动压为 256×256 WebP · 上传后同步审核</p>
                </div>
            </div>
            ${isAvatarBanned ? '<div class="avatar-ban-notice"><i class="fas fa-ban"></i> 你的账号当前已被限制上传头像</div>' : ''}
            <div class="avatar-editor">
                <div class="avatar-stage" id="avatar-preview-wrap">
                    <div class="avatar-preview-wrap">
                        <canvas id="avatar-crop-canvas" width="${CANVAS_SIZE}" height="${CANVAS_SIZE}"></canvas>
                        <div class="avatar-crop-overlay" id="avatar-crop-overlay">
                            <div class="avatar-crop-frame">
                                <span class="avatar-grid-line h1"></span>
                                <span class="avatar-grid-line h2"></span>
                                <span class="avatar-grid-line v1"></span>
                                <span class="avatar-grid-line v2"></span>
                            </div>
                        </div>
                        <div class="avatar-empty-hint" id="avatar-empty-hint">
                            ${currentUrl
                                ? `<img src="${currentUrl}" alt="当前头像" onerror="this.remove()">`
                                : `<div class="avatar-empty-icon"><i class="fas fa-cloud-upload-alt"></i></div>`}
                            <div class="avatar-empty-label">${currentUrl ? '点击、拖入或粘贴更换' : '点击、拖入或粘贴图片'}</div>
                        </div>
                    </div>
                    <div class="avatar-live-previews" id="avatar-live-previews" style="display:none;">
                        <div class="avatar-mini-item">
                            <canvas class="avatar-mini-canvas square" id="avatar-preview-card" width="64" height="64"></canvas>
                            <span>留言</span>
                        </div>
                        <div class="avatar-mini-item">
                            <canvas class="avatar-mini-canvas reply" id="avatar-preview-reply" width="48" height="48"></canvas>
                            <span>回复</span>
                        </div>
                        <div class="avatar-mini-item">
                            <canvas class="avatar-mini-canvas round" id="avatar-preview-nav" width="48" height="48"></canvas>
                            <span>顶栏</span>
                        </div>
                    </div>
                </div>
                <div class="avatar-controls" id="avatar-controls" style="display:none;">
                    <div class="avatar-zoom-row">
                        <button type="button" class="avatar-tool-btn" id="avatar-zoom-out" title="缩小" aria-label="缩小"><i class="fas fa-minus"></i></button>
                        <input type="range" class="avatar-zoom-slider" id="avatar-zoom" min="1" max="3" step="0.02" value="1" aria-label="缩放比例">
                        <button type="button" class="avatar-tool-btn" id="avatar-zoom-in" title="放大" aria-label="放大"><i class="fas fa-plus"></i></button>
                    </div>
                    <div class="avatar-toolbar">
                        <button type="button" class="avatar-chip-btn" id="avatar-rotate-btn"><i class="fas fa-rotate-right"></i> 旋转 90°</button>
                        <button type="button" class="avatar-chip-btn" id="avatar-center-btn"><i class="fas fa-crosshairs"></i> 重置</button>
                        <span class="avatar-size-pill" id="avatar-size-pill">256×256 WebP</span>
                    </div>
                    <div class="avatar-drag-hint">单指拖动调整位置 · 双指捏合或滚轮缩放</div>
                </div>
                <input type="file" id="avatar-file-input" accept="image/jpeg,image/png,image/webp" hidden>
                <div class="avatar-picker-row">
                    <button type="button" id="avatar-pick-btn" class="secondary-btn avatar-pick-btn" ${isAvatarBanned ? 'disabled' : ''}>
                        <i class="fas fa-image"></i> <span>${currentUrl ? '选择新图片' : '选择图片'}</span>
                    </button>
                    <button type="button" id="avatar-paste-btn" class="secondary-btn avatar-paste-btn" ${isAvatarBanned ? 'disabled' : ''}>
                        <i class="fas fa-paste"></i> <span>粘贴</span>
                    </button>
                    ${currentUser.avatar_key ? `<button type="button" id="avatar-reset-btn" class="secondary-btn avatar-danger-btn"><i class="fas fa-undo"></i> <span>恢复默认</span></button>` : ''}
                </div>
                <div class="avatar-meta-hint">支持 JPG / PNG / WebP（≤10MB） · 可直接 Ctrl+V 粘贴截图 · 每 24 小时限改 1 次</div>
            </div>
            <div class="avatar-modal-footer">
                <button type="button" id="avatar-cancel-btn" class="secondary-btn avatar-footer-cancel">取消</button>
                <button type="button" id="avatar-save-btn" class="primary-btn avatar-footer-save" disabled>保存头像</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);

    const closeBtn = modal.querySelector('#close-modal');
    const cancelBtn = modal.querySelector('#avatar-cancel-btn');
    const fileInput = modal.querySelector('#avatar-file-input');
    const pickBtn = modal.querySelector('#avatar-pick-btn');
    const pasteBtn = modal.querySelector('#avatar-paste-btn');
    const resetBtn = modal.querySelector('#avatar-reset-btn');
    const saveBtn = modal.querySelector('#avatar-save-btn');
    const canvas = modal.querySelector('#avatar-crop-canvas');
    const ctx = canvas.getContext('2d');
    const miniCard = modal.querySelector('#avatar-preview-card');
    const miniReply = modal.querySelector('#avatar-preview-reply');
    const miniNav = modal.querySelector('#avatar-preview-nav');
    const livePreviews = modal.querySelector('#avatar-live-previews');
    const emptyHint = modal.querySelector('#avatar-empty-hint');
    const cropOverlay = modal.querySelector('#avatar-crop-overlay');
    const controls = modal.querySelector('#avatar-controls');
    const zoomInput = modal.querySelector('#avatar-zoom');
    const zoomOutBtn = modal.querySelector('#avatar-zoom-out');
    const zoomInBtn = modal.querySelector('#avatar-zoom-in');
    const rotateBtn = modal.querySelector('#avatar-rotate-btn');
    const centerBtn = modal.querySelector('#avatar-center-btn');
    const sizePill = modal.querySelector('#avatar-size-pill');
    const stageWrap = modal.querySelector('#avatar-preview-wrap');
    const frameWrap = modal.querySelector('.avatar-preview-wrap');

    let img = null;
    let baseScale = 1;
    let zoom = 1;
    let rotation = 0; // 0, 90, 180, 270
    let offsetX = 0;
    let offsetY = 0;
    let activePointers = new Map();
    let dragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let dragOriginX = 0;
    let dragOriginY = 0;
    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let estimateTimer = null;

    function getRotatedDims() {
        if (!img) return { w: CANVAS_SIZE, h: CANVAS_SIZE };
        const swapped = rotation === 90 || rotation === 270;
        return swapped ? { w: img.height, h: img.width } : { w: img.width, h: img.height };
    }

    function computeBaseScale() {
        const { w, h } = getRotatedDims();
        return Math.max(CANVAS_SIZE / w, CANVAS_SIZE / h);
    }

    function clampOffsets() {
        if (!img) return;
        const { w, h } = getRotatedDims();
        const scale = baseScale * zoom;
        const drawW = w * scale;
        const drawH = h * scale;
        const maxX = Math.max(0, (drawW - CANVAS_SIZE) / 2);
        const maxY = Math.max(0, (drawH - CANVAS_SIZE) / 2);
        offsetX = Math.max(-maxX, Math.min(maxX, offsetX));
        offsetY = Math.max(-maxY, Math.min(maxY, offsetY));
    }

    function syncMiniPreviews() {
        if (!img) return;
        [miniCard, miniReply, miniNav].forEach(mc => {
            if (!mc) return;
            const mctx = mc.getContext('2d');
            mctx.clearRect(0, 0, mc.width, mc.height);
            mctx.imageSmoothingEnabled = true;
            mctx.imageSmoothingQuality = 'high';
            mctx.drawImage(canvas, 0, 0, mc.width, mc.height);
        });
    }

    function scheduleEstimate() {
        if (!sizePill || !img) return;
        clearTimeout(estimateTimer);
        estimateTimer = setTimeout(async () => {
            try {
                const blob = await canvasToWebpBlob(0.82);
                if (blob && sizePill) {
                    const kb = (blob.size / 1024).toFixed(1);
                    sizePill.textContent = `约 ${kb} KB`;
                    sizePill.classList.toggle('is-warn', blob.size > 40 * 1024);
                }
            } catch (e) { }
        }, 180);
    }

    function drawCrop() {
        if (!img) return;
        clampOffsets();
        ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        const scale = baseScale * zoom;
        ctx.save();
        ctx.translate(CANVAS_SIZE / 2 + offsetX, CANVAS_SIZE / 2 + offsetY);
        ctx.rotate((rotation * Math.PI) / 180);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, (-img.width * scale) / 2, (-img.height * scale) / 2, img.width * scale, img.height * scale);
        ctx.restore();
        syncMiniPreviews();
        scheduleEstimate();
    }

    function setZoom(nextZoom) {
        zoom = Math.max(1, Math.min(3, nextZoom));
        zoomInput.value = zoom.toFixed(2);
        drawCrop();
    }

    function canvasToWebpBlob(quality) {
        return new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
    }

    function loadImageFile(file, fromClipboard = false) {
        if (!file || isAvatarBanned) return;
        const allowed = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowed.includes(file.type)) {
            showNotification('仅支持 JPG、PNG 或 WebP 静态图片', 'error');
            fileInput.value = '';
            return;
        }
        if (file.size > 10 * 1024 * 1024) {
            showNotification('原图不能超过 10MB', 'error');
            fileInput.value = '';
            return;
        }
        const reader = new FileReader();
        reader.onload = (ev) => {
            const loaded = new Image();
            loaded.onload = () => {
                if (loaded.width < 32 || loaded.height < 32) {
                    showNotification('图片分辨率过低（至少 32×32）', 'error');
                    return;
                }
                img = loaded;
                rotation = 0;
                baseScale = computeBaseScale();
                zoom = 1;
                offsetX = 0;
                offsetY = 0;
                zoomInput.value = '1';
                emptyHint.style.display = 'none';
                cropOverlay.classList.add('is-active');
                livePreviews.style.display = '';
                controls.style.display = '';
                frameWrap.classList.add('is-editing');
                const pickText = pickBtn ? pickBtn.querySelector('span') : null;
                if (pickText) pickText.textContent = '换一张';
                saveBtn.disabled = false;
                drawCrop();
                if (fromClipboard) showNotification('已从剪贴板导入图片', 'info');
            };
            loaded.onerror = () => showNotification('无法读取该图片文件', 'error');
            loaded.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    }

    const onPaste = (e) => {
        if (!modal.isConnected) {
            document.removeEventListener('paste', onPaste);
            return;
        }
        if (isAvatarBanned) return;
        const items = e.clipboardData && e.clipboardData.items;
        if (!items) return;
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
                const file = item.getAsFile();
                if (file) {
                    e.preventDefault();
                    loadImageFile(file, true);
                    return;
                }
            }
        }
    };
    document.addEventListener('paste', onPaste);

    const doClose = () => {
        clearTimeout(estimateTimer);
        document.removeEventListener('paste', onPaste);
        closeAuthModal(modal);
    };
    closeBtn.onclick = doClose;
    if (cancelBtn) cancelBtn.onclick = doClose;
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: doClose });
    }

    if (pickBtn) {
        pickBtn.onclick = () => {
            if (isAvatarBanned) return;
            fileInput.click();
        };
    }

    if (pasteBtn) {
        pasteBtn.onclick = async () => {
            if (isAvatarBanned) return;
            if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
                showNotification('当前浏览器不支持按钮读取剪贴板，请直接按 Ctrl+V 粘贴', 'warning');
                return;
            }
            try {
                const clipItems = await navigator.clipboard.read();
                const preferred = ['image/webp', 'image/png', 'image/jpeg'];
                for (const ci of clipItems) {
                    const matchedType = preferred.find(t => ci.types.includes(t)) || ci.types.find(t => t.startsWith('image/'));
                    if (matchedType) {
                        const blob = await ci.getType(matchedType);
                        const ext = matchedType.split('/')[1] || 'png';
                        const file = new File([blob], `clipboard.${ext}`, { type: matchedType });
                        loadImageFile(file, true);
                        return;
                    }
                }
                showNotification('剪贴板中未检测到图片', 'warning');
            } catch (err) {
                if (err && err.name === 'NotAllowedError') {
                    showNotification('未授予剪贴板读取权限，也可直接按 Ctrl+V 粘贴', 'warning');
                } else {
                    showNotification('读取剪贴板失败，请尝试直接按 Ctrl+V 粘贴', 'warning');
                }
            }
        };
    }

    frameWrap.addEventListener('click', () => {
        if (!img && !isAvatarBanned) {
            fileInput.click();
        }
    });

    fileInput.onchange = () => {
        const file = fileInput.files && fileInput.files[0];
        loadImageFile(file);
    };

    // Drag & drop support for desktop
    ['dragenter', 'dragover'].forEach(evt => {
        stageWrap.addEventListener(evt, (e) => {
            e.preventDefault();
            if (!isAvatarBanned) frameWrap.classList.add('is-dragover');
        });
    });
    ['dragleave', 'drop'].forEach(evt => {
        stageWrap.addEventListener(evt, (e) => {
            e.preventDefault();
            frameWrap.classList.remove('is-dragover');
        });
    });
    stageWrap.addEventListener('drop', (e) => {
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        loadImageFile(file);
    });

    zoomInput.oninput = () => {
        zoom = parseFloat(zoomInput.value) || 1;
        drawCrop();
    };
    if (zoomOutBtn) zoomOutBtn.onclick = () => { if (img) setZoom(zoom - 0.15); };
    if (zoomInBtn) zoomInBtn.onclick = () => { if (img) setZoom(zoom + 0.15); };
    if (rotateBtn) {
        rotateBtn.onclick = () => {
            if (!img) return;
            rotation = (rotation + 90) % 360;
            baseScale = computeBaseScale();
            offsetX = 0;
            offsetY = 0;
            drawCrop();
        };
    }
    if (centerBtn) {
        centerBtn.onclick = () => {
            if (!img) return;
            zoom = 1;
            offsetX = 0;
            offsetY = 0;
            zoomInput.value = '1';
            drawCrop();
        };
    }

    // Mouse wheel zoom
    frameWrap.addEventListener('wheel', (e) => {
        if (!img) return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.1 : -0.1;
        setZoom(zoom + delta);
    }, { passive: false });

    // Pointer drag & two-finger pinch zoom
    function getPinchDistance() {
        const pts = Array.from(activePointers.values());
        if (pts.length < 2) return 0;
        const dx = pts[0].x - pts[1].x;
        const dy = pts[0].y - pts[1].y;
        return Math.hypot(dx, dy);
    }

    frameWrap.addEventListener('pointerdown', (e) => {
        if (!img) return;
        frameWrap.setPointerCapture(e.pointerId);
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activePointers.size === 1) {
            dragging = true;
            dragStartX = e.clientX;
            dragStartY = e.clientY;
            dragOriginX = offsetX;
            dragOriginY = offsetY;
            cropOverlay.classList.add('is-dragging');
        } else if (activePointers.size === 2) {
            dragging = false;
            pinchStartDist = getPinchDistance();
            pinchStartZoom = zoom;
        }
    });
    frameWrap.addEventListener('pointermove', (e) => {
        if (!img || !activePointers.has(e.pointerId)) return;
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activePointers.size === 2 && pinchStartDist > 0) {
            const dist = getPinchDistance();
            if (dist > 0) setZoom(pinchStartZoom * (dist / pinchStartDist));
            return;
        }
        if (dragging && activePointers.size === 1) {
            const rect = canvas.getBoundingClientRect();
            const ratio = CANVAS_SIZE / (rect.width || CANVAS_SIZE);
            offsetX = dragOriginX + (e.clientX - dragStartX) * ratio;
            offsetY = dragOriginY + (e.clientY - dragStartY) * ratio;
            drawCrop();
        }
    });
    const endPointer = (e) => {
        activePointers.delete(e.pointerId);
        if (activePointers.size < 2) pinchStartDist = 0;
        if (activePointers.size === 1) {
            const remaining = Array.from(activePointers.values())[0];
            dragging = true;
            dragStartX = remaining.x;
            dragStartY = remaining.y;
            dragOriginX = offsetX;
            dragOriginY = offsetY;
        } else if (activePointers.size === 0) {
            dragging = false;
            cropOverlay.classList.remove('is-dragging');
        }
    };
    frameWrap.addEventListener('pointerup', endPointer);
    frameWrap.addEventListener('pointercancel', endPointer);

    saveBtn.onclick = async () => {
        if (!img || isAvatarBanned) return;
        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 压缩与审核中...';
        try {
            let blob = await canvasToWebpBlob(0.82);
            if (!blob || blob.type !== 'image/webp') {
                throw new Error('当前浏览器不支持导出 WebP 图片');
            }
            if (blob.size > 40 * 1024) {
                blob = await canvasToWebpBlob(0.68);
            }
            if (blob.size > MAX_UPLOAD_BYTES) {
                blob = await canvasToWebpBlob(0.55);
            }
            if (!blob || blob.size > MAX_UPLOAD_BYTES) {
                throw new Error('压缩后仍超过 50KB，请换一张更简洁的图片');
            }
            const formData = new FormData();
            formData.append('avatar', blob, 'avatar.webp');
            const res = await fetch(API_ENDPOINTS.avatar, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` },
                body: formData
            });
            const data = await res.json();
            if (!res.ok || !data.success) {
                throw new Error(data.error || '上传失败');
            }
            currentUser.avatar_key = data.avatar_key;
            currentUser.avatar_updated_at = new Date().toISOString();
            updateAuthUI();
            if (typeof refreshGuestbook === 'function') refreshGuestbook();
            showNotification('头像更新成功', 'success');
            doClose();
        } catch (err) {
            showNotification(err.message || '头像更新失败', 'error');
            saveBtn.disabled = false;
            saveBtn.innerHTML = '保存头像';
        }
    };

    if (resetBtn) {
        resetBtn.onclick = async () => {
            resetBtn.disabled = true;
            resetBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 处理中...';
            try {
                const res = await fetch(API_ENDPOINTS.avatar, {
                    method: 'DELETE',
                    headers: { 'Authorization': `Bearer ${token}` }
                });
                const data = await res.json();
                if (!res.ok || !data.success) {
                    throw new Error(data.error || '操作失败');
                }
                currentUser.avatar_key = null;
                updateAuthUI();
                if (typeof refreshGuestbook === 'function') refreshGuestbook();
                showNotification('已恢复默认文字头像', 'success');
                doClose();
            } catch (err) {
                showNotification(err.message || '操作失败', 'error');
                resetBtn.disabled = false;
                resetBtn.innerHTML = '<i class="fas fa-undo"></i> <span>恢复默认</span>';
            }
        };
    }
}

function showPersonalTokensModal() {
    const formatPatTime = (value) => (
        typeof formatServerDateTime === 'function'
            ? formatServerDateTime(value, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
            : formatDateLocal(value)
    );

    const copyTextWithFeedback = async (text, label) => {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
        }
        showNotification(`${label}已复制`, 'success');
    };

    const modal = document.createElement('div');
    modal.className = 'auth-modal oauth-manage-modal pat-manage-modal';
    modal.innerHTML = `
        <div class="auth-box">
            <div class="admin-modal-header">
                <h2 class="auth-title"><i class="fas fa-terminal u-margin-right-small"></i>个人访问令牌</h2>
                <div class="oauth-manage-toolbar">
                    <button type="button" id="pat-open-create-btn" class="primary-btn small"><i class="fas fa-plus"></i> 新建</button>
                    <button type="button" id="pat-refresh-btn" class="admin-log-refresh-btn" title="刷新"><i class="fas fa-sync-alt"></i></button>
                </div>
                <button type="button" id="close-modal" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button>
            </div>
            <div class="oauth-form-hint pat-intro-hint">
                <i class="fas fa-shield-alt"></i>
                <span>供本地 CLI / MCP Server / AI Agent 使用，仅授予<strong>只读检索</strong>与<strong>单文件下载</strong>权限（不继承管理与写权限；管理员令牌保留无限下载配额，接口限流仍生效）。</span>
            </div>
            <div id="pat-list-container" class="admin-scrollable-container oauth-clients-list"></div>
            <div class="oauth-manage-footer">
                <span id="pat-footer-count" class="pat-footer-count"></span>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    const closePatModal = () => closeAuthModal(modal);
    modal.querySelector('#close-modal').onclick = closePatModal;
    if (window.AccessibleModal) {
        window.AccessibleModal.open(modal, { onClose: closePatModal });
    }

    const listEl = modal.querySelector('#pat-list-container');
    const footerCountEl = modal.querySelector('#pat-footer-count');
    const openCreateBtn = modal.querySelector('#pat-open-create-btn');
    const refreshBtn = modal.querySelector('#pat-refresh-btn');

    function openTokenCreatedModal(tokenValue, tokenInfo) {
        const loginCmd = `npx -y whut-resource-cli login --token ${tokenValue}`;
        const secModal = document.createElement('div');
        secModal.className = 'auth-modal';
        secModal.innerHTML = `
            <div class="auth-box oauth-edit-box">
                <button type="button" id="close-pat-created" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button>
                <div class="oauth-success-header">
                    <div class="oauth-success-icon"><i class="fas fa-check"></i></div>
                    <h2 class="oauth-success-title">令牌创建成功</h2>
                </div>
                <div class="oauth-warning-box">
                    <i class="fas fa-exclamation-triangle"></i>
                    <p>${tokenInfo?.is_permanent
                        ? '此令牌仅展示一次且<strong>永不过期</strong>，请仅在可信个人设备上使用；如怀疑泄露请立即吊销。'
                        : '此令牌仅展示一次，关闭窗口后将无法再次查看，请立即复制并妥善保存。'}</p>
                </div>
                <div class="oauth-cred-result">
                    <div class="oauth-cred-item">
                        <div class="oauth-cred-label">${escapeHtml(tokenInfo?.name || '个人访问令牌')}</div>
                        <div class="oauth-cred-value">${escapeHtml(tokenValue)}</div>
                    </div>
                    <div class="oauth-cred-item">
                        <div class="oauth-cred-label">CLI 登录命令</div>
                        <div class="oauth-cred-value">${escapeHtml(loginCmd)}</div>
                    </div>
                </div>
                <div class="pat-cred-actions">
                    <button type="button" id="copy-pat-token-btn" class="primary-btn"><i class="fas fa-copy"></i> 复制令牌</button>
                    <button type="button" id="copy-pat-cmd-btn" class="secondary-btn"><i class="fas fa-terminal"></i> 复制命令</button>
                </div>
            </div>
        `;
        document.body.appendChild(secModal);
        const closeSecModal = () => closeAuthModal(secModal);
        secModal.querySelector('#close-pat-created').onclick = closeSecModal;
        if (window.AccessibleModal) {
            window.AccessibleModal.open(secModal, { onClose: closeSecModal });
        }
        secModal.querySelector('#copy-pat-token-btn').onclick = () => copyTextWithFeedback(tokenValue, '令牌');
        secModal.querySelector('#copy-pat-cmd-btn').onclick = () => copyTextWithFeedback(loginCmd, '登录命令');
    }

    function openCreateTokenModal() {
        const createModal = document.createElement('div');
        createModal.className = 'auth-modal';
        createModal.innerHTML = `
            <div class="auth-box oauth-edit-box">
                <button type="button" id="close-pat-create" class="close-modal-btn" aria-label="关闭"><i class="fas fa-times"></i></button>
                <h2 class="auth-title"><i class="fas fa-plus-circle"></i> 新建个人访问令牌</h2>
                <form id="pat-create-form">
                    <div class="form-group">
                        <label for="pat-name-input">令牌名称 <span style="color:var(--accent-color);">*</span></label>
                        <div class="input-with-icon">
                            <i class="fas fa-tag"></i>
                            <input type="text" id="pat-name-input" class="form-control" required maxlength="40" placeholder="如：笔记本 Codex、宿舍台式机">
                        </div>
                    </div>
                    <div class="form-group">
                        <label>有效期</label>
                        <div class="pat-expire-options" id="pat-expire-options">
                            <button type="button" class="pat-expire-btn" data-days="30"><span>30 天</span></button>
                            <button type="button" class="pat-expire-btn active" data-days="90"><span>90 天</span><small>推荐</small></button>
                            <button type="button" class="pat-expire-btn" data-days="180"><span>180 天</span></button>
                            <button type="button" class="pat-expire-btn" data-days="365"><span>365 天</span></button>
                            <button type="button" class="pat-expire-btn pat-expire-btn--permanent" data-days="0"><span>永久</span><small>慎用</small></button>
                        </div>
                        <div class="oauth-warning-box pat-permanent-warning" id="pat-permanent-warning">
                            <i class="fas fa-exclamation-triangle"></i>
                            <p>永久令牌不会自动过期，一旦泄露将长期有效。请仅在可信的个人设备上使用，停用或怀疑泄露时请立即吊销。</p>
                        </div>
                    </div>
                    <div class="form-group">
                        <label>权限范围</label>
                        <div class="pat-scope-options">
                            <label class="pat-scope-card checked">
                                <input type="checkbox" id="pat-scope-read" checked>
                                <span class="pat-scope-card-icon"><i class="fas fa-search"></i></span>
                                <span class="pat-scope-card-body">
                                    <span class="pat-scope-card-title">检索 / 查询</span>
                                    <span class="pat-scope-card-desc">浏览目录、搜索、收藏与配额</span>
                                </span>
                                <i class="fas fa-check-circle pat-scope-card-check"></i>
                            </label>
                            <label class="pat-scope-card checked">
                                <input type="checkbox" id="pat-scope-download" checked>
                                <span class="pat-scope-card-icon"><i class="fas fa-download"></i></span>
                                <span class="pat-scope-card-body">
                                    <span class="pat-scope-card-title">单文件下载</span>
                                    <span class="pat-scope-card-desc">按配额与风控下载单个文件</span>
                                </span>
                                <i class="fas fa-check-circle pat-scope-card-check"></i>
                            </label>
                        </div>
                        <div class="oauth-form-hint"><i class="fas fa-lock"></i> 不包含上传、删除、留言或任何管理权限</div>
                    </div>
                    <button type="submit" id="pat-create-submit" class="primary-btn full-width">
                        <i class="fas fa-key"></i> 生成令牌
                    </button>
                </form>
            </div>
        `;
        document.body.appendChild(createModal);
        const closeCreateModal = () => closeAuthModal(createModal);
        createModal.querySelector('#close-pat-create').onclick = closeCreateModal;
        if (window.AccessibleModal) {
            window.AccessibleModal.open(createModal, { onClose: closeCreateModal });
        }

        let selectedDays = 90;
        const expireBtns = createModal.querySelectorAll('.pat-expire-btn');
        const permanentWarning = createModal.querySelector('#pat-permanent-warning');
        expireBtns.forEach(btn => {
            btn.onclick = () => {
                selectedDays = Number(btn.getAttribute('data-days'));
                expireBtns.forEach(b => b.classList.toggle('active', b === btn));
                if (permanentWarning) {
                    permanentWarning.classList.toggle('show', selectedDays === 0);
                }
            };
        });

        createModal.querySelectorAll('.pat-scope-card').forEach(card => {
            const input = card.querySelector('input[type="checkbox"]');
            input.addEventListener('change', () => {
                card.classList.toggle('checked', input.checked);
            });
        });

        const form = createModal.querySelector('#pat-create-form');
        const submitBtn = createModal.querySelector('#pat-create-submit');
        form.onsubmit = async (e) => {
            e.preventDefault();
            const name = createModal.querySelector('#pat-name-input').value.trim();
            const scopes = [];
            if (createModal.querySelector('#pat-scope-read').checked) scopes.push('read');
            if (createModal.querySelector('#pat-scope-download').checked) scopes.push('download');
            if (!name) {
                showNotification('请输入令牌名称', 'error');
                return;
            }
            if (scopes.length === 0) {
                showNotification('请至少勾选一项权限', 'error');
                return;
            }
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 生成中...';
            try {
                const res = await fetch(API_ENDPOINTS.tokens, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`
                    },
                    body: JSON.stringify({ name, expiresInDays: selectedDays, scopes })
                });
                const data = await res.json();
                if (!res.ok || !data.success) throw new Error(data.error || '生成失败');
                closeAuthModal(createModal, () => {
                    openTokenCreatedModal(data.token, data.token_info);
                });
                await loadTokens();
            } catch (err) {
                showNotification(err.message || '生成失败', 'error');
                submitBtn.disabled = false;
                submitBtn.innerHTML = '<i class="fas fa-key"></i> 生成令牌';
            }
        };
    }

    async function loadTokens() {
        listEl.innerHTML = renderPrismLoaderMarkup({ icon: 'fas fa-terminal', text: '正在读取个人访问令牌', size: 'sm' });
        try {
            const res = await fetch(API_ENDPOINTS.tokens, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const data = await res.json();
            if (!res.ok || !data.success) {
                throw new Error(data.error || '加载失败');
            }
            const tokens = data.tokens || [];
            const activeCount = tokens.filter(t => !t.is_expired).length;
            const maxActive = data.max_active || 5;
            footerCountEl.textContent = `有效令牌 ${activeCount} / ${maxActive}`;

            if (tokens.length === 0) {
                listEl.innerHTML = `
                    <div class="oauth-empty-state">
                        <i class="fas fa-terminal"></i>
                        <p>暂无个人访问令牌</p>
                        <span>点击右上角「新建」生成，即可接入 CLI 或本地 AI Agent</span>
                    </div>
                `;
                return;
            }

            listEl.innerHTML = tokens.map(t => {
                const scopeChips = (t.scopes || []).map(s => (
                    s === 'download'
                        ? '<span class="pat-scope-chip"><i class="fas fa-download"></i>单文件下载</span>'
                        : '<span class="pat-scope-chip"><i class="fas fa-search"></i>检索/查询</span>'
                )).join('');
                const statusBadge = t.is_expired
                    ? '<span class="oauth-status-badge oauth-status-inactive">● 已过期</span>'
                    : (t.is_permanent
                        ? '<span class="oauth-status-badge pat-permanent-badge">● 永久</span>'
                        : '<span class="oauth-status-badge oauth-status-active">● 有效</span>');
                const expiryText = t.is_permanent || !t.expires_at
                    ? '永不过期（请妥善保管）'
                    : formatPatTime(t.expires_at);
                const lastUsed = t.last_used_at ? `最近使用：${formatPatTime(t.last_used_at)}` : '尚未使用';
                return `
                    <div class="oauth-client-card">
                        <div class="oauth-client-main">
                            <div class="oauth-client-header">
                                <div class="oauth-client-title">
                                    <strong class="oauth-client-name">${escapeHtml(t.name)}</strong>
                                    ${statusBadge}
                                </div>
                                <div class="oauth-client-actions">
                                    <button type="button" class="icon-btn danger oauth-action-btn pat-revoke-btn" data-id="${t.id}" data-name="${escapeHtml(t.name)}" title="吊销令牌">
                                        <i class="fas fa-trash"></i>
                                    </button>
                                </div>
                            </div>
                            <div class="oauth-client-meta">
                                <div class="oauth-meta-row" data-label="令牌前缀">
                                    <i class="fas fa-fingerprint"></i>
                                    <code class="oauth-code">${escapeHtml(t.token_prefix)}</code>
                                </div>
                                <div class="oauth-meta-row" data-label="权限范围">
                                    <i class="fas fa-shield-alt"></i>
                                    <span class="pat-scope-chips">${scopeChips}</span>
                                </div>
                                <div class="oauth-meta-row" data-label="使用状态">
                                    <i class="fas fa-clock"></i>
                                    <span>到期：${expiryText} · ${lastUsed}</span>
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            }).join('');

            listEl.querySelectorAll('.pat-revoke-btn').forEach(btn => {
                btn.onclick = async () => {
                    const id = btn.getAttribute('data-id');
                    const name = btn.getAttribute('data-name');
                    const confirmed = typeof showConfirmation === 'function'
                        ? await showConfirmation({
                            title: '吊销个人访问令牌',
                            message: `确定吊销令牌「<strong>${escapeHtml(name)}</strong>」吗？<br><br>吊销后使用该令牌的 CLI / MCP 将立即失效。`,
                            confirmText: '确认吊销',
                            confirmClass: 'danger'
                        })
                        : confirm(`确定吊销令牌「${name}」吗？吊销后立即失效。`);
                    if (!confirmed) return;
                    btn.disabled = true;
                    try {
                        const r = await fetch(`${API_ENDPOINTS.tokens}?id=${encodeURIComponent(id)}`, {
                            method: 'DELETE',
                            headers: { 'Authorization': `Bearer ${token}` }
                        });
                        const d = await r.json();
                        if (!r.ok || !d.success) throw new Error(d.error || '吊销失败');
                        showNotification('令牌已吊销', 'success');
                        await loadTokens();
                    } catch (err) {
                        showNotification(err.message || '吊销失败', 'error');
                        btn.disabled = false;
                    }
                };
            });
        } catch (err) {
            footerCountEl.textContent = '';
            listEl.innerHTML = `
                <div class="oauth-error-state">
                    <i class="fas fa-exclamation-circle"></i>
                    <p>${escapeHtml(err.message || '加载失败')}</p>
                </div>
            `;
        }
    }

    openCreateBtn.onclick = openCreateTokenModal;
    refreshBtn.onclick = loadTokens;
    loadTokens();
}
