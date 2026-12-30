document.addEventListener('DOMContentLoaded', () => {
    var THEMES = [
        { id: 'light', name: '浅色', icon: 'fas fa-sun', elements: ['fa-microchip', 'fa-flask', 'fa-cogs', 'fa-code'] },
        { id: 'dark', name: '深色', icon: 'fas fa-moon', elements: ['fa-moon', 'fa-star', 'fa-bolt', 'fa-shield-alt'] },
        { id: 'sepia', name: '古典', icon: 'fas fa-leaf', elements: ['fa-book', 'fa-feather', 'fa-pen', 'fa-scroll'] },
        { id: 'ocean', name: '海洋', icon: 'fas fa-water', elements: ['fa-fish', 'fa-ship', 'fa-anchor', 'fa-water'] },
        { id: 'forest', name: '森林', icon: 'fas fa-tree', elements: ['fa-tree', 'fa-leaf', 'fa-paw', 'fa-bug'] },
        { id: 'nord', name: '极地', icon: 'fas fa-snowflake', elements: ['fa-snowflake', 'fa-mountain', 'fa-cloud', 'fa-wind'] },
        { id: 'rose', name: '玫瑰', icon: 'fas fa-heart', elements: ['fa-heart', 'fa-spa', 'fa-gift', 'fa-music'] },
        { id: 'cyberpunk', name: '赛博', icon: 'fas fa-bolt', elements: ['fa-bolt', 'fa-microchip', 'fa-terminal', 'fa-robot'] },
        { id: 'terminal', name: '终端', icon: 'fas fa-terminal', elements: ['fa-terminal', 'fa-code', 'fa-bug', 'fa-server'] },
        { id: 'volcano', name: '火山', icon: 'fas fa-volcano', elements: ['fa-fire', 'fa-mountain', 'fa-burn', 'fa-meteor'] }
    ];
    function getThemePreview(id) {
        const root = document.documentElement;
        const prev = root.getAttribute('data-theme');
        root.setAttribute('data-theme', id);
        const cs = getComputedStyle(root);
        const colors = [cs.getPropertyValue('--background').trim(), cs.getPropertyValue('--primary-color').trim(), cs.getPropertyValue('--text-primary').trim()];
        root.setAttribute('data-theme', prev);
        return colors;
    }
    function getAutoTheme() {
        const hour = new Date().getHours();
        return (hour >= 18 || hour < 6) ? 'dark' : 'light';
    }
    function isValidTheme(t) {
        return THEMES.some(function (th) { return th.id === t; });
    }
    function updateElementIcons() {
        const meta = THEMES.find(function (th) { return th.id === currentTheme; });
        if (!meta || !meta.elements) return;
        document.querySelectorAll('.floating-elements .element').forEach(function (el, i) {
            const icon = el.querySelector('i');
            if (icon && meta.elements[i]) {
                icon.className = 'fas ' + meta.elements[i];
            }
        });
    }
    const userPreference = localStorage.getItem('theme');
    const autoThemeSaved = localStorage.getItem('autoTheme');
    let currentTheme;
    if (userPreference && isValidTheme(userPreference) && autoThemeSaved !== 'true') {
        currentTheme = userPreference;
    } else {
        currentTheme = getAutoTheme();
        localStorage.setItem('autoTheme', 'true');
    }
    document.documentElement.setAttribute('data-theme', currentTheme);
    updateElementIcons();

    // 静态页没有主脚本，需要在这里初始化主题粒子；首页主脚本已创建时跳过
    const particlesContainer = document.getElementById('particles-background');
    if (particlesContainer && !particlesContainer.childElementCount && typeof createParticleBackground === 'function') {
        createParticleBackground();
    }

    const themeToggle = document.getElementById('theme-toggle');
    const themeMenu = document.getElementById('theme-menu');
    if (themeToggle && themeMenu) {
        const toggleIcon = themeToggle.querySelector('i');
        function updateToggleIcon() {
            const meta = THEMES.find(function (th) { return th.id === currentTheme; });
            if (toggleIcon && meta) toggleIcon.className = meta.icon;
        }
        updateToggleIcon();

        themeMenu.setAttribute('role', 'menu');
        themeMenu.setAttribute('aria-label', '选择主题');
        let themeDisclosure = null;

        function renderMenu() {
            themeMenu.innerHTML = '';
            THEMES.forEach(function (th) {
                const item = document.createElement('button');
                item.type = 'button';
                item.className = 'theme-menu-item' + (th.id === currentTheme ? ' active' : '');
                item.setAttribute('data-theme-id', th.id);
                item.setAttribute('role', 'menuitemradio');
                item.setAttribute('aria-checked', th.id === currentTheme ? 'true' : 'false');
                const preview = '<span class="theme-preview" aria-hidden="true">' +
                    getThemePreview(th.id).map(function (c) { return '<span style="background:' + c + '"></span>'; }).join('') +
                    '</span>';
                item.innerHTML = '<i class="' + th.icon + '" aria-hidden="true"></i><span>' + th.name + '</span>' + preview;
                item.addEventListener('click', function (e) {
                    e.stopPropagation();
                    currentTheme = th.id;
                    document.documentElement.setAttribute('data-theme', th.id);
                    localStorage.setItem('theme', th.id);
                    localStorage.setItem('autoTheme', 'false');
                    updateToggleIcon();
                    updateElementIcons();
                    themeMenu.querySelectorAll('.theme-menu-item').forEach(function (el) {
                        const isActive = el.getAttribute('data-theme-id') === th.id;
                        el.classList.toggle('active', isActive);
                        el.setAttribute('aria-checked', isActive ? 'true' : 'false');
                    });
                    if (themeDisclosure) {
                        themeDisclosure.close(true);
                    } else {
                        themeMenu.classList.remove('show');
                        themeToggle.setAttribute('aria-expanded', 'false');
                        themeToggle.focus();
                    }
                    if (typeof createParticleBackground === 'function') {
                        createParticleBackground();
                    }
                });
                themeMenu.appendChild(item);
            });
        }
        renderMenu();

        if (typeof window.A11yWidgets !== 'undefined' && typeof window.A11yWidgets.createDisclosure === 'function') {
            themeDisclosure = window.A11yWidgets.createDisclosure({
                trigger: themeToggle,
                panel: themeMenu,
                openClass: 'show',
                hasPopup: 'menu',
                menuMode: true,
                itemSelector: '.theme-menu-item',
                onOpen: function () {
                    if (!themeToggle.dataset.triedOnce) {
                        themeToggle.dataset.triedOnce = 'true';
                    }
                }
            });
        } else {
            themeToggle.setAttribute('aria-haspopup', 'menu');
            themeToggle.setAttribute('aria-controls', themeMenu.id);
            themeToggle.setAttribute('aria-expanded', 'false');
            themeToggle.addEventListener('click', function (e) {
                e.stopPropagation();
                const willShow = !themeMenu.classList.contains('show');
                themeMenu.classList.toggle('show');
                themeToggle.setAttribute('aria-expanded', willShow ? 'true' : 'false');
                if (willShow && !themeToggle.dataset.triedOnce) {
                    themeToggle.dataset.triedOnce = 'true';
                }
            });
            document.addEventListener('click', function (e) {
                if (themeMenu.classList.contains('show') &&
                    !themeMenu.contains(e.target) &&
                    !themeToggle.contains(e.target)) {
                    themeMenu.classList.remove('show');
                    themeToggle.setAttribute('aria-expanded', 'false');
                }
            });
        }

        if (!themeToggle.dataset.triedOnce &&
            !localStorage.getItem('themeTriedOnce')) {
            const hint = document.createElement('span');
            hint.className = 'theme-toggle-hint';
            hint.textContent = '点我换肤';
            document.body.appendChild(hint);
            const containingBlock = (function () {
                let el = themeToggle.parentElement;
                while (el) {
                    const cs = getComputedStyle(el);
                    if (cs.backdropFilter && cs.backdropFilter !== 'none' ||
                        (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none') ||
                        (cs.transform && cs.transform !== 'none') ||
                        (cs.filter && cs.filter !== 'none') ||
                        (cs.perspective && cs.perspective !== 'none') ||
                        (cs.willChange && /transform|filter|backdrop-filter/.test(cs.willChange))) {
                        return el;
                    }
                    el = el.parentElement;
                }
                return null;
            })();
            const navActionsEl = document.querySelector('.nav-actions');
            const isMobile = function () {
                return window.matchMedia('(max-width: 1200px)').matches;
            };
            const isToggleVisible = function () {
                if (!isMobile()) return true;
                return !!(navActionsEl && navActionsEl.classList.contains('active'));
            };
            let hintState = 'hidden';
            let hideTimer = 0;
            const showHint = function () {
                if (hintState === 'visible' || hintState === 'showing') return;
                if (hint._removing) return;
                if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
                hintState = 'showing';
                hint.classList.remove('is-removing');
                hint.style.visibility = '';
                requestAnimationFrame(function () {
                    hint.classList.add('is-visible');
                    hintState = 'visible';
                });
            };
            const hideHint = function () {
                if (hintState === 'hidden' || hintState === 'hiding') return;
                hintState = 'hiding';
                hint.classList.remove('is-visible');
                hint.classList.add('is-removing');
                const done = function () {
                    if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
                    if (hintState !== 'hiding') return;
                    hint.style.visibility = 'hidden';
                    hint.classList.remove('is-removing');
                    hintState = 'hidden';
                };
                hideTimer = setTimeout(done, 260);
                hint.addEventListener('transitionend', done, { once: true });
            };
            const positionHint = function () {
                if (!isToggleVisible()) {
                    hideHint();
                    return;
                }
                const rect = themeToggle.getBoundingClientRect();
                if (rect.width === 0 && rect.height === 0) {
                    hideHint();
                    return;
                }
                let left = rect.left + rect.width / 2;
                let top = rect.bottom + 6;
                if (containingBlock) {
                    const cbRect = containingBlock.getBoundingClientRect();
                    left -= cbRect.left;
                    top -= cbRect.top;
                }
                hint.style.left = left + 'px';
                hint.style.top = top + 'px';
                showHint();
            };
            const positionHintRaf = function () {
                if (positionHintRaf._id) cancelAnimationFrame(positionHintRaf._id);
                positionHintRaf._id = requestAnimationFrame(function () {
                    positionHintRaf._id = 0;
                    positionHint();
                });
            };
            hint.style.visibility = 'hidden';
            positionHintRaf();
            window.addEventListener('resize', positionHintRaf);
            window.addEventListener('scroll', positionHintRaf, { passive: true });
            let hintResizeObserver = null;
            let hintMutationObserver = null;
            if (window.ResizeObserver) {
                hintResizeObserver = new ResizeObserver(positionHintRaf);
                hintResizeObserver.observe(themeToggle);
                if (containingBlock) hintResizeObserver.observe(containingBlock);
                if (navActionsEl) hintResizeObserver.observe(navActionsEl);
            }
            if (navActionsEl && window.MutationObserver) {
                hintMutationObserver = new MutationObserver(positionHintRaf);
                hintMutationObserver.observe(navActionsEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
            }
            let hintRemoved = false;
            const removeHint = function () {
                if (hintRemoved) return;
                hintRemoved = true;
                if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
                hintState = 'removing';
                hint.classList.remove('is-visible');
                hint.classList.add('is-removing');
                const cleanup = function () {
                    if (hint.parentNode) hint.remove();
                    window.removeEventListener('resize', positionHintRaf);
                    window.removeEventListener('scroll', positionHintRaf);
                    if (hintResizeObserver) { hintResizeObserver.disconnect(); hintResizeObserver = null; }
                    if (hintMutationObserver) { hintMutationObserver.disconnect(); hintMutationObserver = null; }
                };
                hint.addEventListener('transitionend', cleanup, { once: true });
                setTimeout(cleanup, 260);
                try { localStorage.setItem('themeTriedOnce', 'true'); } catch (e) {}
                themeToggle.dataset.triedOnce = 'true';
            };
            hint.addEventListener('click', function (ev) {
                ev.stopPropagation();
                themeMenu.classList.toggle('show');
                removeHint();
            });
            themeToggle.addEventListener('click', removeHint, { once: true });
            setTimeout(removeHint, 12000);
        }
    }
    checkAuth();
    const mobileMenuToggle = document.getElementById('mobile-menu-toggle');
    const navActions = document.querySelector('.nav-actions');
    if (mobileMenuToggle && navActions) {
        const syncToggleState = () => {
            mobileMenuToggle.classList.toggle('menu-open', navActions.classList.contains('active'));
        };
        const closeThemeMenu = () => {
            const themeMenu = document.getElementById('theme-menu');
            if (themeMenu && themeMenu.classList.contains('show')) {
                themeMenu.classList.remove('show');
            }
        };
        // 面板收起时同步关闭主题菜单，避免菜单停留在展开状态
        new MutationObserver(() => {
            if (!navActions.classList.contains('active')) closeThemeMenu();
        }).observe(navActions, { attributes: true, attributeFilter: ['class'] });
        mobileMenuToggle.addEventListener('click', (e) => {
            e.stopPropagation();
            navActions.classList.toggle('active');
            syncToggleState();
        });
        document.addEventListener('click', (e) => {
            if (navActions.classList.contains('active') && !navActions.contains(e.target) && !mobileMenuToggle.contains(e.target)) {
                navActions.classList.remove('active');
                syncToggleState();
            }
        });
    }
});
