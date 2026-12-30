(function (global) {
    'use strict';

    function isElementVisible(el) {
        if (!el || !el.isConnected) return false;
        if (el.hidden) return false;
        var style = global.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        var parent = el.parentElement;
        while (parent && parent !== document.body) {
            if (parent.hidden) return false;
            var ps = global.getComputedStyle(parent);
            if (ps.display === 'none' || ps.visibility === 'hidden') return false;
            parent = parent.parentElement;
        }
        return true;
    }

    function createTreeView(options) {
        if (!options || !options.container) return null;
        var container = options.container;
        var itemSelector = options.itemSelector || '[role="treeitem"]';
        var nodeSelector = options.nodeSelector || 'li';
        var listSelector = options.listSelector || 'ul';
        var onActivate = options.onActivate || null;
        var onExpand = options.onExpand || null;
        var onCollapse = options.onCollapse || null;
        var getItemExpanded = options.isExpanded || function (el) {
            return el.getAttribute('aria-expanded') === 'true';
        };
        var getItemHasChildren = options.hasChildren || function (el) {
            return el.hasAttribute('aria-expanded');
        };

        function getAllItems() {
            return Array.prototype.slice.call(container.querySelectorAll(itemSelector));
        }

        function getVisibleItems() {
            return getAllItems().filter(isElementVisible);
        }

        function setTabbable(target) {
            var items = getAllItems();
            items.forEach(function (item) {
                item.setAttribute('tabindex', item === target ? '0' : '-1');
            });
        }

        function focusItem(target) {
            if (!target) return;
            setTabbable(target);
            target.focus();
        }

        function refresh() {
            var visible = getVisibleItems();
            var all = getAllItems();
            var active = null;
            for (var i = 0; i < visible.length; i++) {
                if (visible[i].getAttribute('aria-selected') === 'true' || visible[i].getAttribute('tabindex') === '0') {
                    active = visible[i];
                    break;
                }
            }
            if (!active && visible.length > 0) {
                active = visible[0];
            }
            all.forEach(function (item) {
                item.setAttribute('tabindex', item === active ? '0' : '-1');
            });
            return visible.length;
        }

        function findParentItem(item) {
            var currentNode = item.closest(nodeSelector);
            if (!currentNode) return null;
            var parentList = currentNode.parentElement;
            if (!parentList) return null;
            var parentNode = parentList.closest(nodeSelector);
            if (!parentNode || !container.contains(parentNode)) return null;
            return parentNode.querySelector(itemSelector);
        }

        function findFirstChildItem(item) {
            var currentNode = item.closest(nodeSelector);
            if (!currentNode) return null;
            var sublist = currentNode.querySelector(':scope > ' + listSelector);
            if (!sublist || !isElementVisible(sublist)) return null;
            var children = sublist.querySelectorAll(itemSelector);
            for (var i = 0; i < children.length; i++) {
                if (isElementVisible(children[i])) return children[i];
            }
            return null;
        }

        function handleKeyDown(e) {
            var target = e.target.closest(itemSelector);
            if (!target || !container.contains(target)) return;

            var visible = getVisibleItems();
            var idx = visible.indexOf(target);
            if (idx === -1) return;

            var key = e.key;
            if (key === 'ArrowDown') {
                e.preventDefault();
                if (idx + 1 < visible.length) {
                    focusItem(visible[idx + 1]);
                }
            } else if (key === 'ArrowUp') {
                e.preventDefault();
                if (idx - 1 >= 0) {
                    focusItem(visible[idx - 1]);
                }
            } else if (key === 'Home') {
                e.preventDefault();
                if (visible.length > 0) {
                    focusItem(visible[0]);
                }
            } else if (key === 'End') {
                e.preventDefault();
                if (visible.length > 0) {
                    focusItem(visible[visible.length - 1]);
                }
            } else if (key === 'ArrowRight') {
                e.preventDefault();
                if (getItemHasChildren(target)) {
                    if (!getItemExpanded(target)) {
                        if (onExpand) onExpand(target, e);
                        refresh();
                    } else {
                        var firstChild = findFirstChildItem(target);
                        if (firstChild) focusItem(firstChild);
                    }
                }
            } else if (key === 'ArrowLeft') {
                e.preventDefault();
                if (getItemHasChildren(target) && getItemExpanded(target)) {
                    if (onCollapse) onCollapse(target, e);
                    refresh();
                } else {
                    var parentItem = findParentItem(target);
                    if (parentItem) focusItem(parentItem);
                }
            } else if (key === 'Enter' || key === ' ') {
                e.preventDefault();
                if (onActivate) onActivate(target, e);
                refresh();
            }
        }

        function handleFocusIn(e) {
            var target = e.target.closest(itemSelector);
            if (target && container.contains(target)) {
                setTabbable(target);
            }
        }

        container.addEventListener('keydown', handleKeyDown);
        container.addEventListener('focusin', handleFocusIn);
        refresh();

        return {
            refresh: refresh,
            focusItem: focusItem,
            setTabbable: setTabbable,
            destroy: function () {
                container.removeEventListener('keydown', handleKeyDown);
                container.removeEventListener('focusin', handleFocusIn);
            }
        };
    }

    function createDisclosure(options) {
        if (!options || !options.trigger || !options.panel) return null;
        var trigger = options.trigger;
        var panel = options.panel;
        var openClass = options.openClass || 'open';
        var triggerOpenClass = options.triggerOpenClass || '';
        var menuMode = !!options.menuMode;
        var itemSelector = options.itemSelector || '[role="menuitem"], [role="menuitemradio"], button:not([disabled])';
        var hasPopup = options.hasPopup !== undefined ? options.hasPopup : (menuMode ? 'menu' : 'true');
        var onOpen = options.onOpen || null;
        var onClose = options.onClose || null;
        var onToggle = options.onToggle || null;
        var isOpenFn = options.isOpen || function () {
            return panel.classList.contains(openClass);
        };
        var bindTriggerClick = options.bindTriggerClick !== false;
        var closeOnOutsideClick = options.closeOnOutsideClick !== false;

        if (panel.id) {
            trigger.setAttribute('aria-controls', panel.id);
        }
        if (hasPopup) {
            trigger.setAttribute('aria-haspopup', hasPopup);
        }

        function syncAria() {
            var open = !!isOpenFn();
            trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
            return open;
        }

        function getMenuItems() {
            return Array.prototype.slice.call(panel.querySelectorAll(itemSelector)).filter(function (el) {
                return !el.disabled && isElementVisible(el);
            });
        }

        function open(focusTarget) {
            if (!isOpenFn()) {
                panel.classList.add(openClass);
                if (triggerOpenClass) trigger.classList.add(triggerOpenClass);
            }
            syncAria();
            if (onOpen) onOpen(focusTarget);
            if (menuMode && focusTarget) {
                var items = getMenuItems();
                if (items.length > 0) {
                    if (focusTarget === 'last') {
                        items[items.length - 1].focus();
                    } else if (focusTarget === 'first') {
                        items[0].focus();
                    } else if (focusTarget === 'active') {
                        var active = items.find(function (el) {
                            return el.classList.contains('active') || el.getAttribute('aria-checked') === 'true';
                        });
                        (active || items[0]).focus();
                    }
                }
            }
        }

        function close(restoreFocus) {
            if (isOpenFn()) {
                panel.classList.remove(openClass);
                if (triggerOpenClass) trigger.classList.remove(triggerOpenClass);
            }
            if (onClose) onClose();
            syncAria();
            if (restoreFocus) {
                trigger.focus();
            }
        }

        function toggle(e) {
            if (onToggle) {
                onToggle(e);
                syncAria();
                return;
            }
            if (isOpenFn()) {
                close(false);
            } else {
                open(menuMode ? 'active' : null);
            }
        }

        function handleTriggerClick(e) {
            e.stopPropagation();
            toggle(e);
        }

        function handleTriggerKeyDown(e) {
            if (e.key === 'Escape' && isOpenFn()) {
                e.preventDefault();
                e.stopPropagation();
                close(true);
                return;
            }
            if (menuMode && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault();
                open(e.key === 'ArrowUp' ? 'last' : 'first');
            }
        }

        function handlePanelKeyDown(e) {
            if (!isOpenFn()) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close(true);
                return;
            }
            if (!menuMode) return;
            var items = getMenuItems();
            if (items.length === 0) return;
            var idx = items.indexOf(document.activeElement);
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                items[(idx + 1 + items.length) % items.length].focus();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                items[(idx - 1 + items.length) % items.length].focus();
            } else if (e.key === 'Home') {
                e.preventDefault();
                items[0].focus();
            } else if (e.key === 'End') {
                e.preventDefault();
                items[items.length - 1].focus();
            } else if (e.key === 'Tab') {
                close(false);
            }
        }

        function handleDocumentClick(e) {
            if (!isOpenFn()) return;
            if (panel.contains(e.target) || trigger.contains(e.target)) return;
            close(false);
        }

        function handleDocumentKeyDown(e) {
            if (e.key === 'Escape' && isOpenFn()) {
                e.preventDefault();
                close(true);
            }
        }

        if (bindTriggerClick) {
            trigger.addEventListener('click', handleTriggerClick);
        }
        trigger.addEventListener('keydown', handleTriggerKeyDown);
        panel.addEventListener('keydown', handlePanelKeyDown);
        if (closeOnOutsideClick) {
            document.addEventListener('click', handleDocumentClick);
        }
        document.addEventListener('keydown', handleDocumentKeyDown);
        syncAria();

        return {
            open: open,
            close: close,
            toggle: toggle,
            sync: syncAria,
            destroy: function () {
                if (bindTriggerClick) trigger.removeEventListener('click', handleTriggerClick);
                trigger.removeEventListener('keydown', handleTriggerKeyDown);
                panel.removeEventListener('keydown', handlePanelKeyDown);
                if (closeOnOutsideClick) document.removeEventListener('click', handleDocumentClick);
                document.removeEventListener('keydown', handleDocumentKeyDown);
            }
        };
    }

    function createTabList(options) {
        if (!options || !options.container || !options.tabs || !options.tabs.length) return null;
        var container = options.container;
        var tabs = options.tabs;
        var onSelect = options.onSelect || null;
        var activeIndex = 0;

        container.setAttribute('role', 'tablist');

        tabs.forEach(function (tab, index) {
            if (!tab.button) return;
            tab.button.setAttribute('role', 'tab');
            if (tab.panel && tab.panel.id) {
                tab.button.setAttribute('aria-controls', tab.panel.id);
                tab.panel.setAttribute('role', 'tabpanel');
                if (tab.button.id) {
                    tab.panel.setAttribute('aria-labelledby', tab.button.id);
                }
            }
            if (tab.button.classList.contains('active') || tab.button.getAttribute('aria-selected') === 'true') {
                activeIndex = index;
            }
        });

        function sync(index) {
            activeIndex = index;
            tabs.forEach(function (tab, i) {
                if (!tab.button) return;
                var isSelected = i === index;
                tab.button.setAttribute('aria-selected', isSelected ? 'true' : 'false');
                tab.button.setAttribute('tabindex', isSelected ? '0' : '-1');
            });
        }

        function select(indexOrId, moveFocus) {
            var targetIndex = typeof indexOrId === 'number'
                ? indexOrId
                : tabs.findIndex(function (t) { return t.id === indexOrId; });
            if (targetIndex < 0 || targetIndex >= tabs.length) return;
            sync(targetIndex);
            if (moveFocus && tabs[targetIndex].button) {
                tabs[targetIndex].button.focus();
            }
            if (onSelect) {
                onSelect(tabs[targetIndex].id, targetIndex);
            }
        }

        function handleKeyDown(e) {
            var currentIdx = tabs.findIndex(function (t) { return t.button === e.target || (t.button && t.button.contains(e.target)); });
            if (currentIdx === -1) return;
            var nextIdx = -1;
            if (e.key === 'ArrowRight') {
                nextIdx = (currentIdx + 1) % tabs.length;
            } else if (e.key === 'ArrowLeft') {
                nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
            } else if (e.key === 'Home') {
                nextIdx = 0;
            } else if (e.key === 'End') {
                nextIdx = tabs.length - 1;
            }
            if (nextIdx !== -1) {
                e.preventDefault();
                select(nextIdx, true);
            }
        }

        container.addEventListener('keydown', handleKeyDown);
        sync(activeIndex);

        return {
            select: select,
            sync: sync,
            syncById: function (id) {
                var idx = tabs.findIndex(function (t) { return t.id === id; });
                if (idx !== -1) sync(idx);
            },
            destroy: function () {
                container.removeEventListener('keydown', handleKeyDown);
            }
        };
    }

    global.A11yWidgets = {
        createTreeView: createTreeView,
        createDisclosure: createDisclosure,
        createTabList: createTabList
    };
})(typeof window !== 'undefined' ? window : this);
