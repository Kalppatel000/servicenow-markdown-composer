/**
 * Page Bridge - Runs in the page's MAIN world (not the isolated content script world).
 *
 * This script has access to page JavaScript globals (window.NOW, g_user, g_ck, tau, etc.)
 * and exports them to a hidden DOM element so the isolated-world content script can read them.
 *
 * Additionally, it intercepts Element.prototype.attachShadow to capture references to ALL
 * shadow roots (including closed ones used by CWF workspace components). This enables
 * toolbar button injection through closed shadow DOM boundaries.
 *
 * Registered in manifest.json as a content script with "world": "MAIN", "run_at": "document_start".
 */

import { createLogger } from '../shared/logger';

const log = createLogger('bridge');

(function () {

  // =========================================================================
  // PHASE 1: Immediate (document_start) — Shadow Root Interception
  // Must execute BEFORE any CWF web components call attachShadow
  // =========================================================================

  /** Registry of ALL shadow roots (including closed) keyed by their host element */
  const shadowRootRegistry = new Map<Element, ShadowRoot>();

  const originalAttachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit): ShadowRoot {
    const shadowRoot = originalAttachShadow.call(this, init);
    shadowRootRegistry.set(this, shadowRoot);
    return shadowRoot;
  };

  // =========================================================================
  // PHASE 2: DOM Ready — Page Data Export + Toolbar Injection
  // =========================================================================

  const BRIDGE_ID = 'sn-composer-bridge';

  // =========================================================================
  // Deep Traversal Through Shadow Root Registry
  // =========================================================================

  /**
   * querySelector through all shadow roots (including closed) via the registry.
   * Used to find the CWF Canvas Toolbar through closed shadow root boundaries.
   */
  function querySelectorAllThroughRegistry(
    selector: string,
    root: Document | ShadowRoot | Element = document
  ): Element[] {
    const results: Element[] = [];

    try {
      root.querySelectorAll(selector).forEach(el => results.push(el));
    } catch { /* invalid selector */ }

    // Traverse child elements' registered shadow roots
    const children = root.querySelectorAll('*');
    for (let i = 0; i < children.length; i++) {
      const sr = shadowRootRegistry.get(children[i]);
      if (sr) {
        results.push(...querySelectorAllThroughRegistry(selector, sr));
      }
    }

    return results;
  }

  // =========================================================================
  // CWF Canvas Toolbar Button Injection
  // =========================================================================

  const TOOLBAR_SELECTOR = 'nav.sn-canvas-toolbar';
  const TOOLBAR_BOTTOM_GROUP = '.sn-canvas-toolbar-group.-bottom';
  const TOOLBAR_BTN_ATTR = 'data-sn-composer-toolbar-btn';

  let toolbarInjected = false;

  function createToolbarButton(): HTMLButtonElement {
    const button = document.createElement('button');
    button.setAttribute(TOOLBAR_BTN_ATTR, 'true');
    button.setAttribute('type', 'button');
    button.setAttribute('title', 'MarKdown Composer (Ctrl+Shift+M)');
    button.setAttribute('aria-label', 'MarKdown Composer');
    button.style.cssText = `
      width: 40px;
      height: 40px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: transparent;
      border: none;
      border-radius: 8px;
      cursor: pointer;
      color: var(--now-color--neutral-12, #768290);
      transition: background 0.15s, color 0.15s;
      padding: 0;
    `;
    button.addEventListener('mouseover', () => {
      button.style.background = 'var(--now-color--neutral-3, rgba(0,0,0,0.08))';
      button.style.color = 'var(--now-color--neutral-18, #293e52)';
    });
    button.addEventListener('mouseout', () => {
      button.style.background = 'transparent';
      button.style.color = 'var(--now-color--neutral-12, #768290)';
    });

    // Pen/compose SVG icon (matches SN toolbar icon style: 24x24)
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '20');
    svg.setAttribute('height', '20');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z');
    svg.appendChild(path);
    button.appendChild(svg);

    button.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      document.dispatchEvent(new CustomEvent('sn-composer:open', {
        detail: { mode: 'toolbar' }
      }));
    });

    return button;
  }

  function injectToolbarButton(): boolean {
    if (toolbarInjected) return true;

    // Strategy 1: Find toolbar through shadow root registry
    const toolbars = querySelectorAllThroughRegistry(TOOLBAR_SELECTOR);

    for (const toolbar of toolbars) {
      // Find the bottom group within the toolbar's direct children
      let targetGroup = toolbar.querySelector(TOOLBAR_BOTTOM_GROUP);

      // Also check the toolbar's own shadow root
      if (!targetGroup) {
        const sr = shadowRootRegistry.get(toolbar);
        if (sr) {
          targetGroup = sr.querySelector(TOOLBAR_BOTTOM_GROUP);
        }
      }

      // Fallback: try the top group if bottom group doesn't exist
      if (!targetGroup) {
        targetGroup = toolbar.querySelector('.sn-canvas-toolbar-group.-top');
        if (!targetGroup) {
          const sr = shadowRootRegistry.get(toolbar);
          if (sr) {
            targetGroup = sr.querySelector('.sn-canvas-toolbar-group.-top');
          }
        }
      }

      // Last resort: append directly to the toolbar nav
      if (!targetGroup) {
        targetGroup = toolbar;
      }

      // Check if button already exists
      if (targetGroup.querySelector(`[${TOOLBAR_BTN_ATTR}]`)) {
        toolbarInjected = true;
        return true;
      }

      const button = createToolbarButton();
      targetGroup.appendChild(button);
      toolbarInjected = true;
      log.debug('Toolbar button injected into:', targetGroup.className || targetGroup.tagName);
      return true;
    }

    // Strategy 2: Direct DOM search (toolbar might not be behind a shadow root)
    const directToolbar = document.querySelector(TOOLBAR_SELECTOR);
    if (directToolbar) {
      let targetGroup = directToolbar.querySelector(TOOLBAR_BOTTOM_GROUP) ||
                        directToolbar.querySelector('.sn-canvas-toolbar-group.-top') ||
                        directToolbar;

      if (targetGroup.querySelector(`[${TOOLBAR_BTN_ATTR}]`)) {
        toolbarInjected = true;
        return true;
      }

      const button = createToolbarButton();
      targetGroup.appendChild(button);
      toolbarInjected = true;
      log.debug('Toolbar button injected (direct DOM) into:', (targetGroup as Element).className || (targetGroup as Element).tagName);
      return true;
    }

    return false;
  }

  let toolbarRetryInterval: ReturnType<typeof setInterval> | null = null;
  let toolbarRetryCount = 0;

  function startToolbarDiscovery(): void {
    // Try immediately
    if (injectToolbarButton()) return;

    // Retry every 2 seconds (CWF SPA loads toolbar asynchronously)
    toolbarRetryInterval = setInterval(() => {
      toolbarRetryCount++;

      if (injectToolbarButton()) {
        if (toolbarRetryInterval) clearInterval(toolbarRetryInterval);
        toolbarRetryInterval = null;
        return;
      }

      // After 60 seconds (30 * 2s), slow down to every 5 seconds
      if (toolbarRetryCount === 30 && toolbarRetryInterval) {
        clearInterval(toolbarRetryInterval);
        toolbarRetryInterval = setInterval(() => {
          if (injectToolbarButton()) {
            if (toolbarRetryInterval) clearInterval(toolbarRetryInterval);
            toolbarRetryInterval = null;
          }
        }, 5000);
      }
    }, 2000);
  }

  // =========================================================================
  // Page Data Export (existing functionality, unchanged)
  // =========================================================================

  function exportPageData(): void {
    // Remove existing bridge element if any
    const existing = document.getElementById(BRIDGE_ID);
    if (existing) existing.remove();

    const el = document.createElement('div');
    el.id = BRIDGE_ID;
    el.style.display = 'none';

    // --- CSRF Token ---
    let csrfToken = '';
    try {
      const gCk = (window as any).g_ck;
      if (gCk && typeof gCk === 'string') {
        csrfToken = gCk;
      }
    } catch (_) { /* ignore */ }

    if (!csrfToken) {
      try {
        const now = (window as any).NOW;
        if (now?.session?.token) {
          csrfToken = now.session.token;
        }
      } catch (_) { /* ignore */ }
    }

    if (!csrfToken) {
      try {
        const gForm = (window as any).g_form;
        if (gForm && typeof gForm.getSessionToken === 'function') {
          csrfToken = gForm.getSessionToken() || '';
        }
      } catch (_) { /* ignore */ }
    }

    el.dataset.csrfToken = csrfToken;

    // --- User Info ---
    let displayName = '';
    let userName = '';
    let firstName = '';
    let lastName = '';
    let email = '';

    // Try tau.sessionMgr.session (recLoaderForm.js session data)
    try {
      const tau = (window as any).tau;
      if (tau?.sessionMgr?.session) {
        const sess = tau.sessionMgr.session;
        let userTag = sess.userTag || '';
        if (userTag.indexOf('Service-now: ') === 0) {
          userTag = userTag.substring(13);
        }
        displayName = userTag;
        userName = sess.userName || '';
      }
    } catch (_) { /* ignore */ }

    // Try window.NOW
    if (!displayName) {
      try {
        const now = (window as any).NOW;
        if (now) {
          displayName = now.user_display_name || '';
          userName = userName || now.user_name || '';
          if (now.user) {
            displayName = displayName || now.user.userDisplayName || '';
            firstName = now.user.firstName || '';
            lastName = now.user.lastName || '';
            if (!displayName && firstName && lastName) {
              displayName = firstName + ' ' + lastName;
            }
          }
        }
      } catch (_) { /* ignore */ }
    }

    // Try g_user (classic UI)
    if (!displayName) {
      try {
        const gUser = (window as any).g_user;
        if (gUser) {
          displayName = (typeof gUser.getFullName === 'function' ? gUser.getFullName() : '') || '';
          userName = userName || (typeof gUser.getUserName === 'function' ? gUser.getUserName() : '') || '';
          firstName = firstName || (typeof gUser.getFirstName === 'function' ? gUser.getFirstName() : '') || '';
          lastName = lastName || (typeof gUser.getLastName === 'function' ? gUser.getLastName() : '') || '';
        }
      } catch (_) { /* ignore */ }
    }

    el.dataset.displayName = displayName;
    el.dataset.userName = userName;
    el.dataset.firstName = firstName;
    el.dataset.lastName = lastName;
    el.dataset.email = email;
    el.dataset.title = '';

    // --- Record Context (g_form) ---
    let recordSysId = '';
    let recordTable = '';

    try {
      const gForm = (window as any).g_form;
      if (gForm) {
        if (typeof gForm.getUniqueValue === 'function') {
          recordSysId = gForm.getUniqueValue() || '';
        }
        if (typeof gForm.getTableName === 'function') {
          recordTable = gForm.getTableName() || '';
        }
      }
    } catch (_) { /* ignore */ }

    el.dataset.recordSysId = recordSysId;
    el.dataset.recordTable = recordTable;

    document.documentElement.appendChild(el);
  }

  // =========================================================================
  // Focus Save/Restore (for composer close)
  // =========================================================================

  let savedFocusElement: Element | null = null;

  /**
   * Walk through closed shadow roots to find the deeply active element.
   * Uses the registry to traverse closed roots that the content script can't access.
   */
  function getDeepActiveElementThroughRegistry(): Element | null {
    let active: Element | null = document.activeElement;
    while (active) {
      const sr = shadowRootRegistry.get(active);
      if (sr && sr.activeElement) {
        active = sr.activeElement;
      } else if (active.shadowRoot?.activeElement) {
        active = active.shadowRoot.activeElement;
      } else {
        break;
      }
    }
    return active;
  }

  document.addEventListener('sn-composer:save-focus', () => {
    savedFocusElement = getDeepActiveElementThroughRegistry();
  });

  document.addEventListener('sn-composer:restore-focus', () => {
    if (savedFocusElement) {
      const el = savedFocusElement;
      savedFocusElement = null;
      // Defer to next tick so all composer cleanup completes first
      setTimeout(() => {
        try { (el as HTMLElement).focus(); } catch {}
      }, 0);
    }
  });

  // =========================================================================
  // Initialization
  // =========================================================================

  function onDOMReady(fn: () => void): void {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn);
    } else {
      fn();
    }
  }

  onDOMReady(() => {
    // Export page data (existing functionality)
    exportPageData();
    setTimeout(exportPageData, 2000);

    // Start toolbar button discovery for CWF workspace
    startToolbarDiscovery();

    log.debug('Initialized (shadow root registry active)');
  });

})();
