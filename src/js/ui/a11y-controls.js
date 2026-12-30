(function (global) {
    'use strict';

    if (global.A11yControls) return;

    function escapeAttr(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function renderIconButtonHTML(options) {
        const opts = options || {};
        const type = opts.type || 'button';
        const attrs = [];
        attrs.push(`type="${escapeAttr(type)}"`);
        if (opts.id) attrs.push(`id="${escapeAttr(opts.id)}"`);
        if (opts.className) attrs.push(`class="${escapeAttr(opts.className)}"`);
        if (opts.ariaLabel) attrs.push(`aria-label="${escapeAttr(opts.ariaLabel)}"`);
        if (opts.ariaLabelledBy) attrs.push(`aria-labelledby="${escapeAttr(opts.ariaLabelledBy)}"`);
        if (opts.title !== undefined && opts.title !== null && opts.title !== '') {
            attrs.push(`title="${escapeAttr(opts.title)}"`);
        }
        if (typeof opts.pressed === 'boolean') {
            attrs.push(`aria-pressed="${opts.pressed ? 'true' : 'false'}"`);
        }
        if (typeof opts.expanded === 'boolean') {
            attrs.push(`aria-expanded="${opts.expanded ? 'true' : 'false'}"`);
        }
        if (opts.controls) attrs.push(`aria-controls="${escapeAttr(opts.controls)}"`);
        if (opts.current) attrs.push(`aria-current="${escapeAttr(opts.current === true ? 'true' : opts.current)}"`);
        if (opts.disabled) attrs.push('disabled');
        if (opts.dataset && typeof opts.dataset === 'object') {
            Object.keys(opts.dataset).forEach(function (key) {
                const val = opts.dataset[key];
                if (val !== undefined && val !== null) {
                    const attrName = 'data-' + key.replace(/[A-Z]/g, function (m) { return '-' + m.toLowerCase(); });
                    attrs.push(`${attrName}="${escapeAttr(val)}"`);
                }
            });
        }
        if (opts.extraAttrs) attrs.push(opts.extraAttrs);

        const iconHtml = opts.iconClass
            ? `<i class="${escapeAttr(opts.iconClass)}" aria-hidden="true"></i>`
            : '';
        const innerHtml = opts.innerHtml || '';

        return `<button ${attrs.join(' ')}>${iconHtml}${innerHtml}</button>`;
    }

    function createIconButton(options) {
        const opts = options || {};
        const btn = document.createElement('button');
        btn.type = opts.type || 'button';
        if (opts.id) btn.id = opts.id;
        if (opts.className) btn.className = opts.className;
        if (opts.ariaLabel) btn.setAttribute('aria-label', opts.ariaLabel);
        if (opts.ariaLabelledBy) btn.setAttribute('aria-labelledby', opts.ariaLabelledBy);
        if (opts.title !== undefined && opts.title !== null && opts.title !== '') {
            btn.title = opts.title;
        }
        if (typeof opts.pressed === 'boolean') {
            btn.setAttribute('aria-pressed', opts.pressed ? 'true' : 'false');
        }
        if (typeof opts.expanded === 'boolean') {
            btn.setAttribute('aria-expanded', opts.expanded ? 'true' : 'false');
        }
        if (opts.controls) btn.setAttribute('aria-controls', opts.controls);
        if (opts.current) btn.setAttribute('aria-current', opts.current === true ? 'true' : String(opts.current));
        if (opts.disabled) btn.disabled = true;
        if (opts.dataset && typeof opts.dataset === 'object') {
            Object.keys(opts.dataset).forEach(function (key) {
                if (opts.dataset[key] !== undefined && opts.dataset[key] !== null) {
                    btn.dataset[key] = String(opts.dataset[key]);
                }
            });
        }
        if (opts.iconClass) {
            const icon = document.createElement('i');
            icon.className = opts.iconClass;
            icon.setAttribute('aria-hidden', 'true');
            btn.appendChild(icon);
        }
        if (opts.innerHtml) {
            btn.insertAdjacentHTML('beforeend', opts.innerHtml);
        }
        return btn;
    }

    function setToggleButtonState(button, options) {
        if (!button) return;
        const opts = options || {};
        if (typeof opts.pressed === 'boolean') {
            button.setAttribute('aria-pressed', opts.pressed ? 'true' : 'false');
        }
        if (typeof opts.expanded === 'boolean') {
            button.setAttribute('aria-expanded', opts.expanded ? 'true' : 'false');
        }
        if (opts.ariaLabel !== undefined && opts.ariaLabel !== null) {
            button.setAttribute('aria-label', opts.ariaLabel);
        }
        if (opts.title !== undefined) {
            if (opts.title === null || opts.title === '') {
                button.removeAttribute('title');
            } else {
                button.title = opts.title;
            }
        }
        if (opts.iconClass) {
            const icon = button.querySelector('i');
            if (icon) {
                icon.className = opts.iconClass;
                icon.setAttribute('aria-hidden', 'true');
            }
        }
    }

    function setCurrentIndicator(elements, activeIndex) {
        if (!elements) return;
        Array.prototype.forEach.call(elements, function (el, idx) {
            if (!el) return;
            if (idx === activeIndex) {
                el.setAttribute('aria-current', 'true');
            } else {
                el.removeAttribute('aria-current');
            }
        });
    }

    global.A11yControls = {
        escapeAttr: escapeAttr,
        renderIconButtonHTML: renderIconButtonHTML,
        createIconButton: createIconButton,
        setToggleButtonState: setToggleButtonState,
        setCurrentIndicator: setCurrentIndicator
    };
})(typeof window !== 'undefined' ? window : globalThis);
