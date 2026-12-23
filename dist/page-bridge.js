/******/ (() => { // webpackBootstrap
/******/ 	"use strict";

;// ./src/shared/config.ts
/**
 * Configuration constants for ServiceNow Markdown Composer
 */
// ServiceNow host suffixes. Keep in sync with manifest.json (see .claude/rules/sncomposer.md → ServiceNow Domains).
const SN_HOST_SUFFIXES = (/* unused pure expression or super */ null && (['.service-now.com', '.servicenow.com', '.servicenowcloud.com']));
// Case Alerts defaults. Off until the user switches it on in the popup (that also asks for the
// optional "notifications" permission); once on, every alert type is on.
const DEFAULT_CASE_ALERT_SETTINGS = {
    enabled: true,
    newAssignment: true,
    reopened: true,
    customerReply: true,
    priorityChange: true,
    stateChange: true,
    hideTitles: false
};
// ServiceNow Page and Field Selectors
const SELECTORS = {
    COMMENT_FIELDS: [
        // Specific selector for Additional comments (CUSTOMER VISIBLE) field only
        '#activity-stream-comments-textarea',
        'textarea[data-stream-text-input="comments"]',
        'textarea[aria-label*="Additional comments" i]',
        // Resolution notes (CUSTOMER VISIBLE) field
        '#sn_customerservice_case\\.close_notes',
        'textarea[name="sn_customerservice_case.close_notes"]',
        'textarea[aria-label*="Resolution notes" i]',
        // CWF Agent View fields
        'textarea.now-textarea-field[name="comments"]',
        'textarea.now-textarea-field[name="work_notes"]',
        'textarea.now-textarea-field[name="close_notes"]',
        // Case Task fields (sn_customerservice_task)
        '#sn_customerservice_task\\.work_notes',
        'textarea[name="sn_customerservice_task.work_notes"]',
        '#sn_customerservice_task\\.comments',
        'textarea[name="sn_customerservice_task.comments"]',
        // CWF TinyMCE HTML editor fields (Case Task activity stream)
        'now-record-html-editor[name="comments"]',
        'now-record-html-editor[name="work_notes"]'
    ],
    PAGE_INDICATORS: [
        '.sn-widget',
        '#sysparm_goto_url',
        '.form-container',
        '#sysparm_domain',
        '.sn-form-stream-input-area',
        '#multiple-input-journal-entry',
        'textarea.now-textarea-field'
    ]
};
// Editor Configuration
const EDITOR_CONFIG = {
    DEBOUNCE_DELAY: 300, // ms - delay before preview updates
    MAX_CONTENT_LENGTH: 50000, // characters
    PREVIEW_MAX_HEIGHT: 400, // px
    AUTO_SAVE_INTERVAL: 2000 // ms - auto-save draft every 2 seconds
};
// Target field types whose content the customer sees. The "Hi @[Contact]," greeting
// suggestion is offered only for these (never for internal work notes).
const CUSTOMER_FACING_FIELD_TYPES = (/* unused pure expression or super */ null && (['comments', 'resolution_notes']));
// Non-blank lines the user must write before the signature preview appears in the Preview pane
const SIGNATURE_PREVIEW_MIN_LINES = 3;
// @mention popup in the editable Preview
const PREVIEW_MENTION_DEBOUNCE_MS = 150;
const PREVIEW_MENTION_MAX_RESULTS = 10;
// Keyboard Shortcuts Configuration
const KEYBOARD_SHORTCUTS = {
    BOLD: { key: 'b', ctrl: true },
    ITALIC: { key: 'i', ctrl: true },
    STRIKETHROUGH: { key: 's', ctrl: true, shift: true },
    LINK: { key: 'k', ctrl: true },
    CODE_BLOCK: { key: 'c', ctrl: true, shift: true },
    HEADING_1: { key: '1', ctrl: true },
    HEADING_2: { key: '2', ctrl: true },
    HEADING_3: { key: '3', ctrl: true },
    UNORDERED_LIST: { key: '8', ctrl: true, shift: true },
    ORDERED_LIST: { key: '7', ctrl: true, shift: true },
    INSERT: { key: 'Enter', ctrl: true },
    CLOSE: { key: 'Escape' }
};
// Default Settings
const DEFAULT_SETTINGS = {
    enabled: true,
    customSelectors: [],
    theme: 'auto',
    autoSave: true,
    closeAfterInsert: false,
    shortcuts: {
        bold: 'Ctrl+B',
        italic: 'Ctrl+I',
        link: 'Ctrl+K',
        insert: 'Ctrl+Enter',
        close: 'Escape'
    },
    // Signature defaults
    signatureEnabled: true,
    signatureText: '---\nBest regards,\n**{{user_name}}**\n{{user_title}}',
    // Template defaults
    templates: [],
    // Spell check defaults
    spellCheckEnabled: true,
    spellCheckPreload: false,
    // Toolbar mode defaults
    escCopyEnabled: false,
    // Copy on select defaults (on; can be switched off in the popup)
    copyOnSelectEnabled: true,
    // Ask Claude prompt (empty = use built-in default)
    claudeFormatPrompt: '',
    // Case Alerts (system notifications for the user's cases)
    caseAlerts: { ...DEFAULT_CASE_ALERT_SETTINGS }
};
// Showdown Configuration
const SHOWDOWN_CONFIG = {
    strikethrough: true,
    tables: true,
    tasklists: true,
    ghCodeBlocks: true,
    simpleLineBreaks: true,
    openLinksInNewWindow: true,
    emoji: true,
    underline: true,
    ghMentions: true,
    parseImgDimensions: true
};
// GA4 Analytics Configuration
const GA4_CONFIG = {
    MEASUREMENT_ID: 'G-LWXHF0DS3S'
};
// Preview table controls (insert / delete rows and columns)
const PREVIEW_TABLE_CONFIG = {
    HANDLE_SIZE_PX: 20, // the round "+" insert button
    HANDLE_REACH_PX: 16, // how near the table's left/top edge the pointer must be for a "+" to appear
    BOUNDARY_SNAP_PX: 14, // how near a row/column line the pointer must be
    MENU_EDGE_MARGIN_PX: 8 // keep the right-click menu this far inside the Preview
};
// Id of the composer's overlay host element (set in injector.ts). Copy on select ignores events inside it.
const COMPOSER_OVERLAY_ID = 'sn-composer-overlay';
// Copy on select — the brief "Copied" hint shown next to the pointer
const COPY_ON_SELECT_CONFIG = {
    TOAST_ID: 'sn-composer-copy-toast',
    TOAST_TEXT: 'Copied',
    TOAST_MS: 1000,
    TOAST_OFFSET_X: 12,
    TOAST_OFFSET_Y: 18,
    TOAST_WIDTH_ESTIMATE: 72, // used only to keep the hint inside the viewport
    TOAST_HEIGHT_ESTIMATE: 28,
    VIEWPORT_MARGIN: 4
};
// Contact CSAT (Context panel). Mirrors the Now Support list
// task_assessment_detail_list: CSAT-question answers a contact submitted in the window.
// Ratings are strings like "0 = Extremely Dissatisfied", "7", "10 = Extremely Satisfied".
const CSAT_CONFIG = {
    TABLE: 'task_assessment_detail',
    LIST_PATH: '/task_assessment_detail_list.do',
    QUESTION_PREFIX: 'Please rate your level of satisfaction with your ServiceNow Support case experience:',
    WINDOW_QUERY: 'Last 90 days@javascript:gs.beginningOfLast90Days()@javascript:gs.endOfLast90Days()',
    WINDOW_DAYS: 90,
    SCALE_MAX: 10,
    MAX_ROWS: 200,
    FIELDS: ['asmtins_number', 'metricres_string_value']
};
// sn_customerservice_case.state codes (read from sys_choice, 2026-11-26). Always compare the
// numeric code, never the label.
const CASE_STATE = {
    NEW: '1',
    WORK_IN_PROGRESS: '10',
    AWAITING_INFO: '18',
    SOLUTION_PROPOSED: '6',
    CLOSED: '3'
};
// Case Alerts — background polling of the signed-in user's cases (service worker)
const CASE_ALERT_CONFIG = {
    ALARM_NAME: 'sn-case-alerts-poll',
    POLL_PERIOD_MINUTES: 1, // Chrome's minimum is 0.5
    TABLE: 'sn_customerservice_case',
    // `javascript:gs.getUserID()` is resolved server-side, so the extension never needs the user's id
    ACTIVE_QUERY: 'assigned_to=javascript:gs.getUserID()^active=true',
    ACTIVE_FIELDS: [
        'sys_id', 'number', 'short_description', 'state', 'priority', 'account', 'active',
        'u_last_commented_by_customer', 'u_last_update_to_customer',
        'sys_updated_by', 'assigned_to.user_name'
    ],
    CLOSED_FIELDS: [
        'sys_id', 'number', 'short_description', 'state', 'priority', 'account', 'active',
        'u_last_commented_by_customer', 'u_last_update_to_customer', 'sys_updated_by'
    ],
    ACTIVE_LIMIT: 200,
    CLOSED_LOOKUP_LIMIT: 50, // cases that left the active list, checked in one request
    MAX_NOTIFICATIONS_PER_POLL: 5, // the rest are folded into one summary notification
    NOTIFICATION_PREFIX: 'sn-case-alert|',
    SUMMARY_ID: 'sn-case-alert|summary',
    AUTH_ID: 'sn-case-alert|auth',
    SNAPSHOT_KEY: 'sn_case_alert_snapshot', // chrome.storage.local: last seen state of each case
    INSTANCE_KEY: 'sn_case_alert_instance', // chrome.storage.local: origin of the case instance
    STATUS_KEY: 'sn_case_alert_status', // chrome.storage.local: shown in the popup
    TOKEN_KEY: 'sn_case_alert_tokens', // chrome.storage.session (memory only): origin -> CSRF token
    CASE_WORKSPACE_PATTERN: /\/now\/cwf\/agent\/|sn_customerservice_(case|task)/,
    // A clicked notification opens the classic case form, not the CWF workspace
    CASE_FORM_PATH: '/sn_customerservice_case.do',
    CASE_NUMBER_PATTERN: /^[A-Za-z]{2,}\d+$/, // e.g. CS9975818; checked before it goes into a URL
    WORKSPACE_PATH: '/now/cwf/agent/',
    ICON_PATH: 'assets/icons/icon128.png',
    MAX_DESCRIPTION_CHARS: 120,
    // ServiceNow's own account (internal and test cases): says nothing about the customer, so it is left out
    INTERNAL_ACCOUNT_PATTERN: /^service-?now\.com$/i
};
// Chrome Storage Keys
// Note: Encryption key, drafts, attachments, and custom dictionary have moved
// to IndexedDB (see src/shared/indexed-db.ts). The prefixes below are kept for
// migration compatibility and key generation in state-manager.ts.
const STORAGE_KEYS = {
    SETTINGS: 'sn_markdown_settings',
    DRAFT_PREFIX: 'draft_',
    CASE_DRAFT_PREFIX: 'case_draft_',
    ATTACHMENT_PREFIX: 'attachment_',
    SYNC_FIELD_PREFERENCE: 'sn_sync_field_preference',
    RESIZE_STATE: 'sn_resize_state',
    TEMPLATES: 'sn_templates',
    THEME: 'sn_theme_preference',
    GA4_CLIENT_ID: 'sn_ga4_client_id',
    CUSTOM_DICTIONARY: 'sn_custom_dictionary', // legacy key, used during migration
};
// Debug logging (see shared/logger.ts): off by default, switched on from the popup.
const config_DEBUG_LOG_CONFIG = {
    STORAGE_KEY: 'sn_debug_logging', // chrome.storage.local: true while debug logging is on
    DOM_FLAG: 'data-sn-debug', // mirrored on <html> so the page-bridge (no chrome.*) can read it
    PREFIX: '[SNComposer', // every line starts with "[SNComposer:<area>]"
    MAX_QUEUED: 100 // debug lines held until the saved flag has been read
};
// Template Configuration
const TEMPLATE_CONFIG = {
    MAX_TEMPLATES: 20,
    MAX_NAME_LENGTH: 50,
    MAX_CONTENT_LENGTH: 10000
};
// Upload Configuration
const UPLOAD_CONFIG = {
    MAX_FILE_SIZE: 10 * 1024 * 1024, // 10MB
    ALLOWED_TYPES: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
    // Composer images are stored as inline images: table_name "ZZ_YY" + the record's table, the
    // ServiceNow convention for images embedded in HTML fields. They stay tied to the record but
    // are kept out of its attachment list, so a customer doesn't see a screenshot before the
    // comment that shows it is posted. Set to '' to attach to the record itself (previous behavior).
    INLINE_IMAGE_TABLE_PREFIX: 'ZZ_YY'
};
// Feature Flags
// To enable Claude Chat: set CLAUDE_CHAT_ENABLED to true and rebuild.
const CLAUDE_CHAT_ENABLED = false;

;// ./src/shared/logger.ts
/**
 * Logging for every part of the extension.
 *
 * - debug(): printed only while "Debug logging" is on in the popup, so the browser console stays quiet
 * - warn() / error(): always printed, because something actually went wrong
 *
 * Every line starts with "[SNComposer:<area>]", so the console can be filtered by area.
 *
 * The switch lives in chrome.storage.local. The service worker, the content scripts and the popup all
 * follow it live (no reload). The page-bridge runs in the page's own world and has no chrome.storage:
 * it reads a data attribute that the content script mirrors onto <html>.
 */

const hasStorage = detectStorage();
const isWebPage = typeof document !== 'undefined' && /^https?:$/.test(location.protocol);
let debugOn = false;
let flagKnown = false; // false until the saved switch has been read
let held = []; // debug lines logged before that, kept so start-up lines are not lost
function detectStorage() {
    try {
        return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
    }
    catch {
        return false;
    }
}
function readDomFlag() {
    try {
        return document.documentElement?.getAttribute(config_DEBUG_LOG_CONFIG.DOM_FLAG) === '1';
    }
    catch {
        return false;
    }
}
function mirrorToDom(on) {
    if (!isWebPage)
        return;
    try {
        document.documentElement?.setAttribute(config_DEBUG_LOG_CONFIG.DOM_FLAG, on ? '1' : '0');
    }
    catch {
        // The page is going away; nothing to mirror to
    }
}
function applyFlag(on) {
    debugOn = on;
    flagKnown = true;
    mirrorToDom(on);
    const lines = held;
    held = [];
    if (on) {
        for (const line of lines)
            console.log(line.tag, ...line.args);
    }
}
function watchFlag() {
    if (!hasStorage)
        return;
    try {
        chrome.storage.local.get(config_DEBUG_LOG_CONFIG.STORAGE_KEY)
            .then(stored => applyFlag(stored[config_DEBUG_LOG_CONFIG.STORAGE_KEY] === true))
            .catch(() => applyFlag(false));
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && changes[config_DEBUG_LOG_CONFIG.STORAGE_KEY]) {
                applyFlag(changes[config_DEBUG_LOG_CONFIG.STORAGE_KEY].newValue === true);
            }
        });
    }
    catch {
        applyFlag(false); // extension context invalidated: stay quiet
    }
}
function debugLine(tag, args) {
    if (!hasStorage) {
        if (readDomFlag())
            console.log(tag, ...args);
        return;
    }
    if (!flagKnown) {
        held.push({ tag, args });
        if (held.length > config_DEBUG_LOG_CONFIG.MAX_QUEUED)
            held.shift();
        return;
    }
    if (debugOn)
        console.log(tag, ...args);
}
/** A logger for one area of the extension, e.g. createLogger('case-alerts'). */
function createLogger(scope) {
    const tag = `${config_DEBUG_LOG_CONFIG.PREFIX}:${scope}]`;
    return {
        debug: (...args) => debugLine(tag, args),
        warn: (...args) => console.warn(tag, ...args),
        error: (...args) => console.error(tag, ...args)
    };
}
async function readDebugLogging() {
    const stored = await chrome.storage.local.get(DEBUG_LOG_CONFIG.STORAGE_KEY);
    return stored[DEBUG_LOG_CONFIG.STORAGE_KEY] === true;
}
async function writeDebugLogging(on) {
    await chrome.storage.local.set({ [DEBUG_LOG_CONFIG.STORAGE_KEY]: on });
}
watchFlag();

;// ./src/content/page-bridge.ts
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

const log = createLogger('bridge');
(function () {
    // =========================================================================
    // PHASE 1: Immediate (document_start) — Shadow Root Interception
    // Must execute BEFORE any CWF web components call attachShadow
    // =========================================================================
    /** Registry of ALL shadow roots (including closed) keyed by their host element */
    const shadowRootRegistry = new Map();
    const originalAttachShadow = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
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
    function querySelectorAllThroughRegistry(selector, root = document) {
        const results = [];
        try {
            root.querySelectorAll(selector).forEach(el => results.push(el));
        }
        catch { /* invalid selector */ }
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
    function createToolbarButton() {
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
    function injectToolbarButton() {
        if (toolbarInjected)
            return true;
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
            log.debug('Toolbar button injected (direct DOM) into:', targetGroup.className || targetGroup.tagName);
            return true;
        }
        return false;
    }
    let toolbarRetryInterval = null;
    let toolbarRetryCount = 0;
    function startToolbarDiscovery() {
        // Try immediately
        if (injectToolbarButton())
            return;
        // Retry every 2 seconds (CWF SPA loads toolbar asynchronously)
        toolbarRetryInterval = setInterval(() => {
            toolbarRetryCount++;
            if (injectToolbarButton()) {
                if (toolbarRetryInterval)
                    clearInterval(toolbarRetryInterval);
                toolbarRetryInterval = null;
                return;
            }
            // After 60 seconds (30 * 2s), slow down to every 5 seconds
            if (toolbarRetryCount === 30 && toolbarRetryInterval) {
                clearInterval(toolbarRetryInterval);
                toolbarRetryInterval = setInterval(() => {
                    if (injectToolbarButton()) {
                        if (toolbarRetryInterval)
                            clearInterval(toolbarRetryInterval);
                        toolbarRetryInterval = null;
                    }
                }, 5000);
            }
        }, 2000);
    }
    // =========================================================================
    // Page Data Export (existing functionality, unchanged)
    // =========================================================================
    function exportPageData() {
        // Remove existing bridge element if any
        const existing = document.getElementById(BRIDGE_ID);
        if (existing)
            existing.remove();
        const el = document.createElement('div');
        el.id = BRIDGE_ID;
        el.style.display = 'none';
        // --- CSRF Token ---
        let csrfToken = '';
        try {
            const gCk = window.g_ck;
            if (gCk && typeof gCk === 'string') {
                csrfToken = gCk;
            }
        }
        catch (_) { /* ignore */ }
        if (!csrfToken) {
            try {
                const now = window.NOW;
                if (now?.session?.token) {
                    csrfToken = now.session.token;
                }
            }
            catch (_) { /* ignore */ }
        }
        if (!csrfToken) {
            try {
                const gForm = window.g_form;
                if (gForm && typeof gForm.getSessionToken === 'function') {
                    csrfToken = gForm.getSessionToken() || '';
                }
            }
            catch (_) { /* ignore */ }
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
            const tau = window.tau;
            if (tau?.sessionMgr?.session) {
                const sess = tau.sessionMgr.session;
                let userTag = sess.userTag || '';
                if (userTag.indexOf('Service-now: ') === 0) {
                    userTag = userTag.substring(13);
                }
                displayName = userTag;
                userName = sess.userName || '';
            }
        }
        catch (_) { /* ignore */ }
        // Try window.NOW
        if (!displayName) {
            try {
                const now = window.NOW;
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
            }
            catch (_) { /* ignore */ }
        }
        // Try g_user (classic UI)
        if (!displayName) {
            try {
                const gUser = window.g_user;
                if (gUser) {
                    displayName = (typeof gUser.getFullName === 'function' ? gUser.getFullName() : '') || '';
                    userName = userName || (typeof gUser.getUserName === 'function' ? gUser.getUserName() : '') || '';
                    firstName = firstName || (typeof gUser.getFirstName === 'function' ? gUser.getFirstName() : '') || '';
                    lastName = lastName || (typeof gUser.getLastName === 'function' ? gUser.getLastName() : '') || '';
                }
            }
            catch (_) { /* ignore */ }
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
            const gForm = window.g_form;
            if (gForm) {
                if (typeof gForm.getUniqueValue === 'function') {
                    recordSysId = gForm.getUniqueValue() || '';
                }
                if (typeof gForm.getTableName === 'function') {
                    recordTable = gForm.getTableName() || '';
                }
            }
        }
        catch (_) { /* ignore */ }
        el.dataset.recordSysId = recordSysId;
        el.dataset.recordTable = recordTable;
        document.documentElement.appendChild(el);
    }
    // =========================================================================
    // Focus Save/Restore (for composer close)
    // =========================================================================
    let savedFocusElement = null;
    /**
     * Walk through closed shadow roots to find the deeply active element.
     * Uses the registry to traverse closed roots that the content script can't access.
     */
    function getDeepActiveElementThroughRegistry() {
        let active = document.activeElement;
        while (active) {
            const sr = shadowRootRegistry.get(active);
            if (sr && sr.activeElement) {
                active = sr.activeElement;
            }
            else if (active.shadowRoot?.activeElement) {
                active = active.shadowRoot.activeElement;
            }
            else {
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
                try {
                    el.focus();
                }
                catch { }
            }, 0);
        }
    });
    // =========================================================================
    // Initialization
    // =========================================================================
    function onDOMReady(fn) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', fn);
        }
        else {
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

/******/ })()
;