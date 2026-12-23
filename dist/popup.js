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
const config_CASE_STATE = {
    NEW: '1',
    WORK_IN_PROGRESS: '10',
    AWAITING_INFO: '18',
    SOLUTION_PROPOSED: '6',
    CLOSED: '3'
};
// Case Alerts — background polling of the signed-in user's cases (service worker)
const config_CASE_ALERT_CONFIG = {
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
const DEBUG_LOG_CONFIG = {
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

;// ./src/shared/indexed-db.ts
/**
 * IndexedDB Wrapper
 *
 * Provides typed async helpers for IndexedDB operations. Used for storing
 * sensitive data (encryption keys, drafts, custom dictionary) instead of
 * chrome.storage.local so that CryptoKey objects can be stored as
 * non-extractable browser-managed keys.
 */
const DB_NAME = 'sncomposer';
const DB_VERSION = 2;
/** Object store names */
const IDB_STORES = {
    KEYS: 'keys',
    DRAFTS: 'drafts',
    CASE_DRAFTS: 'caseDrafts',
    ATTACHMENTS: 'attachments',
    DICTIONARY: 'dictionary',
    TAB_GROUPS: 'tabGroups'
};
let dbInstance = null;
function openDB() {
    if (dbInstance)
        return Promise.resolve(dbInstance);
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            for (const name of Object.values(IDB_STORES)) {
                if (!db.objectStoreNames.contains(name)) {
                    db.createObjectStore(name);
                }
            }
        };
        request.onsuccess = () => {
            dbInstance = request.result;
            // Reset cached instance if the database is closed unexpectedly
            dbInstance.onclose = () => { dbInstance = null; };
            resolve(dbInstance);
        };
        request.onerror = () => reject(request.error);
    });
}
function withStore(storeName, mode, fn) {
    return openDB().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    }));
}
/** Get a value by key from an object store */
function idbGet(storeName, key) {
    return withStore(storeName, 'readonly', store => store.get(key));
}
/** Set a value by key in an object store */
function idbSet(storeName, key, value) {
    return withStore(storeName, 'readwrite', store => store.put(value, key));
}
/** Delete a key from an object store */
function idbDelete(storeName, key) {
    return withStore(storeName, 'readwrite', store => store.delete(key));
}
/** Clear all entries from an object store */
function idbClear(storeName) {
    return withStore(storeName, 'readwrite', store => store.clear());
}
/** Get all key-value pairs from an object store */
function idbGetAll(storeName) {
    return openDB().then(db => new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const entries = [];
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor) {
                entries.push({ key: String(cursor.key), value: cursor.value });
                cursor.continue();
            }
            else {
                resolve(entries);
            }
        };
        cursorReq.onerror = () => reject(cursorReq.error);
    }));
}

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
        return document.documentElement?.getAttribute(DEBUG_LOG_CONFIG.DOM_FLAG) === '1';
    }
    catch {
        return false;
    }
}
function mirrorToDom(on) {
    if (!isWebPage)
        return;
    try {
        document.documentElement?.setAttribute(DEBUG_LOG_CONFIG.DOM_FLAG, on ? '1' : '0');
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
        chrome.storage.local.get(DEBUG_LOG_CONFIG.STORAGE_KEY)
            .then(stored => applyFlag(stored[DEBUG_LOG_CONFIG.STORAGE_KEY] === true))
            .catch(() => applyFlag(false));
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && changes[DEBUG_LOG_CONFIG.STORAGE_KEY]) {
                applyFlag(changes[DEBUG_LOG_CONFIG.STORAGE_KEY].newValue === true);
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
        if (held.length > DEBUG_LOG_CONFIG.MAX_QUEUED)
            held.shift();
        return;
    }
    if (debugOn)
        console.log(tag, ...args);
}
/** A logger for one area of the extension, e.g. createLogger('case-alerts'). */
function createLogger(scope) {
    const tag = `${DEBUG_LOG_CONFIG.PREFIX}:${scope}]`;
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

;// ./src/shared/crypto.ts
/**
 * AES-256-GCM Encryption Utility
 *
 * Encrypts sensitive data (drafts, templates, signatures) at rest.
 * The key is stored as JWK in chrome.storage.local (extension-scoped),
 * which is shared across all ServiceNow page origins. Prior versions stored
 * the key in IndexedDB, which is page-origin-scoped in content scripts —
 * causing DOMException decryption failures on different subdomains
 * (e.g. service-now.com vs my.servicenow.com).
 *
 * Migration strategy (zero data loss, any visit order):
 *
 *   The migration flag (sn_crypto_migrated_v2) is only set after we have
 *   confirmed either:
 *     (a) the old IndexedDB key was found and all enc: data re-encrypted, or
 *     (b) there is provably no old encrypted data to lose (clean install).
 *
 *   If the user visits a different subdomain BEFORE their home origin:
 *     - A fresh key is written to chrome.storage.local but flag is NOT set.
 *     - On the next home-origin visit, the old IDB key is found. All enc: data
 *       (still encrypted with the old key) is decrypted and re-encrypted with
 *       the already-present chrome.storage.local key. Then the flag is set.
 *     - Data is preserved regardless of visit order.
 *
 * Format: "enc:" + base64([12-byte IV][ciphertext + auth tag])
 * Backward compatible: decrypt() passes through non-"enc:" strings as-is.
 */


const log = createLogger('crypto');
const ALGORITHM = 'AES-GCM';
const KEY_LENGTH = 256;
const IV_LENGTH = 12; // 96 bits recommended for AES-GCM
const ENC_PREFIX = 'enc:';
// Extension-scoped key: JWK in chrome.storage.local
const KEY_STORAGE_NAME = 'sn_crypto_key_v2';
// Set to true only after IDB migration is confirmed complete (or clean install verified)
const MIGRATION_FLAG = 'sn_crypto_migrated_v2';
// Oldest format — raw bytes array in chrome.storage.local
const LEGACY_KEY_NAME = 'sn_encryption_key';
let cachedKey = null;
/**
 * Get or create the AES-256-GCM encryption key.
 *
 * Checks chrome.storage.local first (extension-scoped, all origins).
 * If migration is not yet confirmed, checks the old page-origin-scoped
 * IndexedDB key and re-encrypts all stored data before finalising.
 */
async function getOrCreateKey() {
    if (cachedKey)
        return cachedKey;
    // Load current persisted state
    let currentJwk;
    let migrationDone = false;
    try {
        const stored = await chrome.storage.local.get([KEY_STORAGE_NAME, MIGRATION_FLAG]);
        currentJwk = stored[KEY_STORAGE_NAME];
        migrationDone = stored[MIGRATION_FLAG] === true;
    }
    catch (e) {
        log.warn('Key load from extension storage failed:', e);
    }
    // Fast path: migration confirmed on a prior visit
    if (currentJwk && migrationDone) {
        cachedKey = await importJwk(currentJwk);
        return cachedKey;
    }
    // Migration phase — attempt regardless of whether a JWK already exists.
    // If the user visited a different origin first, currentJwk may already be set
    // but the old IndexedDB key has not yet been found. We must check IDB on every
    // visit until the flag is set.
    // Path A: old key was a non-extractable CryptoKey stored in IndexedDB
    try {
        const oldIdbKey = await idbGet(IDB_STORES.KEYS, 'primary');
        if (oldIdbKey) {
            // Re-use the JWK already in storage (cross-origin case) or generate fresh.
            // Either way, all enc: data is decrypted with oldIdbKey and re-encrypted
            // with the target key — so decryption will work on every origin afterwards.
            let targetKey;
            let targetJwk;
            if (currentJwk) {
                targetKey = await importJwk(currentJwk); // already in storage, just import
                targetJwk = currentJwk;
            }
            else {
                const generated = await crypto.subtle.generateKey({ name: ALGORITHM, length: KEY_LENGTH }, true, ['encrypt', 'decrypt']);
                targetJwk = await crypto.subtle.exportKey('jwk', generated);
                targetKey = await importJwk(targetJwk);
            }
            await reEncryptChrome(oldIdbKey, targetKey);
            await reEncryptIDB(oldIdbKey, targetKey);
            await chrome.storage.local.set({ [KEY_STORAGE_NAME]: targetJwk, [MIGRATION_FLAG]: true });
            cachedKey = targetKey;
            log.debug('Migrated encryption key from IndexedDB — all data re-encrypted');
            return cachedKey;
        }
    }
    catch (e) {
        log.warn('IndexedDB key migration check failed:', e);
    }
    // Path B: oldest format — raw bytes in chrome.storage.local
    try {
        const result = await chrome.storage.local.get(LEGACY_KEY_NAME);
        const stored = result[LEGACY_KEY_NAME];
        if (stored) {
            const oldKey = await crypto.subtle.importKey('raw', new Uint8Array(stored), { name: ALGORITHM, length: KEY_LENGTH }, true, ['encrypt', 'decrypt']);
            let targetKey;
            let targetJwk;
            if (currentJwk) {
                targetKey = await importJwk(currentJwk);
                targetJwk = currentJwk;
            }
            else {
                const generated = await crypto.subtle.generateKey({ name: ALGORITHM, length: KEY_LENGTH }, true, ['encrypt', 'decrypt']);
                targetJwk = await crypto.subtle.exportKey('jwk', generated);
                targetKey = await importJwk(targetJwk);
            }
            await reEncryptChrome(oldKey, targetKey);
            await reEncryptIDB(oldKey, targetKey);
            await chrome.storage.local.set({ [KEY_STORAGE_NAME]: targetJwk, [MIGRATION_FLAG]: true });
            await chrome.storage.local.remove(LEGACY_KEY_NAME);
            cachedKey = targetKey;
            log.debug('Migrated legacy raw key to extension storage');
            return cachedKey;
        }
    }
    catch (e) {
        log.warn('Legacy key migration check failed:', e);
    }
    // No old key found on this origin. Check whether there is encrypted data we
    // cannot yet decrypt (i.e. we are on the wrong origin and must wait for a
    // home-origin visit before finalising migration).
    const hasEncData = await hasEncryptedData();
    if (currentJwk) {
        if (!hasEncData) {
            // No encrypted data anywhere — nothing to migrate; mark done.
            await chrome.storage.local.set({ [MIGRATION_FLAG]: true });
        }
        else {
            // Encrypted data exists but old key not accessible here.
            // Do NOT set flag — migration will complete on the home-origin visit.
            log.warn('Encrypted data found but no matching key on this origin. ' +
                'Visit your main ServiceNow instance once to complete migration.');
        }
        cachedKey = await importJwk(currentJwk);
        return cachedKey;
    }
    // Fresh install (no JWK, no old keys, checked all paths)
    const newKey = await crypto.subtle.generateKey({ name: ALGORITHM, length: KEY_LENGTH }, true, ['encrypt', 'decrypt']);
    const jwk = await crypto.subtle.exportKey('jwk', newKey);
    const toSave = { [KEY_STORAGE_NAME]: jwk };
    if (!hasEncData) {
        // Provably clean install — finalize immediately.
        toSave[MIGRATION_FLAG] = true;
    }
    await chrome.storage.local.set(toSave);
    cachedKey = await importJwk(jwk);
    log.debug('New encryption key generated in extension storage');
    return cachedKey;
}
// ─── Migration helpers ───────────────────────────────────────────────────────
/** Re-encrypt all enc: strings in chrome.storage.sync and chrome.storage.local */
async function reEncryptChrome(oldKey, newKey) {
    for (const area of ['sync', 'local']) {
        const storage = chrome.storage[area];
        const all = await storage.get(null);
        const updates = {};
        for (const [k, v] of Object.entries(all)) {
            // Skip the key-storage entries themselves
            if (k === KEY_STORAGE_NAME || k === MIGRATION_FLAG || k === LEGACY_KEY_NAME)
                continue;
            const reenc = await reEncryptValue(v, oldKey, newKey);
            if (reenc !== undefined)
                updates[k] = reenc;
        }
        if (Object.keys(updates).length > 0) {
            await storage.set(updates);
        }
    }
}
/** Re-encrypt all enc: strings in IndexedDB data stores */
async function reEncryptIDB(oldKey, newKey) {
    const stores = [IDB_STORES.DRAFTS, IDB_STORES.CASE_DRAFTS, IDB_STORES.DICTIONARY];
    for (const storeName of stores) {
        try {
            const entries = await idbGetAll(storeName);
            for (const { key, value } of entries) {
                const reenc = await reEncryptValue(value, oldKey, newKey);
                if (reenc !== undefined)
                    await idbSet(storeName, key, reenc);
            }
        }
        catch (e) {
            log.warn(`IDB re-encrypt skipped for store ${storeName}:`, e);
        }
    }
}
/**
 * Recursively find and re-encrypt enc: strings anywhere in a value.
 * Returns undefined if the value contained no enc: strings (nothing changed).
 */
async function reEncryptValue(value, oldKey, newKey) {
    if (typeof value === 'string' && value.startsWith(ENC_PREFIX)) {
        const plaintext = await decryptRaw(value, oldKey);
        return plaintext !== null ? encryptRaw(plaintext, newKey) : undefined;
    }
    if (Array.isArray(value)) {
        let changed = false;
        const arr = await Promise.all(value.map(async (item) => {
            const r = await reEncryptValue(item, oldKey, newKey);
            if (r !== undefined) {
                changed = true;
                return r;
            }
            return item;
        }));
        return changed ? arr : undefined;
    }
    if (value !== null && typeof value === 'object') {
        const obj = value;
        const updates = {};
        for (const [k, v] of Object.entries(obj)) {
            const r = await reEncryptValue(v, oldKey, newKey);
            if (r !== undefined)
                updates[k] = r;
        }
        return Object.keys(updates).length > 0 ? { ...obj, ...updates } : undefined;
    }
    return undefined;
}
/** Return true if any enc: string exists in chrome.storage (sync or local) */
async function hasEncryptedData() {
    try {
        const [syncAll, localAll] = await Promise.all([
            chrome.storage.sync.get(null),
            chrome.storage.local.get(null)
        ]);
        for (const [k, v] of [...Object.entries(syncAll), ...Object.entries(localAll)]) {
            if (k === KEY_STORAGE_NAME || k === MIGRATION_FLAG || k === LEGACY_KEY_NAME)
                continue;
            if (containsEncValue(v))
                return true;
        }
    }
    catch {
        // If we can't check, assume no data rather than block key generation
    }
    return false;
}
function containsEncValue(value) {
    if (typeof value === 'string')
        return value.startsWith(ENC_PREFIX);
    if (Array.isArray(value))
        return value.some(containsEncValue);
    if (value !== null && typeof value === 'object') {
        return Object.values(value).some(containsEncValue);
    }
    return false;
}
/** Import a JWK as a non-extractable CryptoKey for encrypt/decrypt */
async function importJwk(jwk) {
    return crypto.subtle.importKey('jwk', jwk, { name: ALGORITHM, length: KEY_LENGTH }, false, ['encrypt', 'decrypt']);
}
// ─── Internal encrypt/decrypt primitives ────────────────────────────────────
async function encryptRaw(plaintext, key) {
    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
    const encoded = new TextEncoder().encode(plaintext);
    const ciphertext = await crypto.subtle.encrypt({ name: ALGORITHM, iv }, key, encoded);
    const combined = new Uint8Array(IV_LENGTH + ciphertext.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(ciphertext), IV_LENGTH);
    return ENC_PREFIX + btoa(String.fromCharCode(...combined));
}
async function decryptRaw(data, key) {
    try {
        const base64 = data.slice(ENC_PREFIX.length);
        const combined = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
        const iv = combined.slice(0, IV_LENGTH);
        const ciphertext = combined.slice(IV_LENGTH);
        const decrypted = await crypto.subtle.decrypt({ name: ALGORITHM, iv }, key, ciphertext);
        return new TextDecoder().decode(decrypted);
    }
    catch {
        return null;
    }
}
// ─── Public API ──────────────────────────────────────────────────────────────
/** Encrypt a plaintext string. Returns "enc:" + base64([IV][ciphertext]). */
async function encrypt(plaintext) {
    if (!plaintext)
        return plaintext;
    try {
        return await encryptRaw(plaintext, await getOrCreateKey());
    }
    catch (error) {
        log.error('Encryption failed, storing as plain text:', error);
        return plaintext;
    }
}
/**
 * Decrypt an encrypted string.
 * If the string doesn't have the "enc:" prefix, returns it as-is (backward compat).
 */
async function decrypt(data) {
    if (!data || !data.startsWith(ENC_PREFIX)) {
        return data; // Not encrypted — pass through (legacy/plain data)
    }
    const result = await decryptRaw(data, await getOrCreateKey());
    if (result === null) {
        log.error('Decryption failed: key mismatch or corrupted data');
        return '';
    }
    return result;
}

;// ./src/shared/state-manager.ts
/**
 * State Manager
 *
 * Manages editor state, drafts persistence, and global settings
 */




const state_manager_log = createLogger('state-manager');
class StateManager {
    /**
     * Save draft content for a specific field
     */
    static async saveDraft(fieldId, content) {
        const encryptedContent = await encrypt(content);
        const state = {
            fieldId,
            content: encryptedContent,
            timestamp: Date.now()
        };
        const key = `${STORAGE_KEYS.DRAFT_PREFIX}${fieldId}`;
        await idbSet(IDB_STORES.DRAFTS, key, state);
    }
    /**
     * Load draft content for a specific field
     */
    static async loadDraft(fieldId) {
        const key = `${STORAGE_KEYS.DRAFT_PREFIX}${fieldId}`;
        const state = await idbGet(IDB_STORES.DRAFTS, key);
        if (state && state.content) {
            // Check if draft is not too old (24 hours)
            const hoursSinceCreation = (Date.now() - state.timestamp) / (1000 * 60 * 60);
            if (hoursSinceCreation < 24) {
                return await decrypt(state.content);
            }
            else {
                await this.clearDraft(fieldId);
                return null;
            }
        }
        return null;
    }
    /**
     * Clear draft for a specific field
     */
    static async clearDraft(fieldId) {
        const key = `${STORAGE_KEYS.DRAFT_PREFIX}${fieldId}`;
        await idbDelete(IDB_STORES.DRAFTS, key);
    }
    /**
     * Save attachment metadata for a specific field
     */
    static async saveAttachmentMetadata(fieldId, attachment) {
        const key = `${STORAGE_KEYS.ATTACHMENT_PREFIX}${fieldId}`;
        const existing = await this.loadAttachmentMetadata(fieldId);
        existing.push(attachment);
        await idbSet(IDB_STORES.ATTACHMENTS, key, existing);
    }
    /**
     * Load all attachment metadata for a specific field
     */
    static async loadAttachmentMetadata(fieldId) {
        const key = `${STORAGE_KEYS.ATTACHMENT_PREFIX}${fieldId}`;
        return await idbGet(IDB_STORES.ATTACHMENTS, key) || [];
    }
    /**
     * Clear attachment metadata for a specific field
     */
    static async clearAttachmentMetadata(fieldId) {
        const key = `${STORAGE_KEYS.ATTACHMENT_PREFIX}${fieldId}`;
        await idbDelete(IDB_STORES.ATTACHMENTS, key);
    }
    /**
     * Load global settings
     */
    static async loadSettings() {
        const result = await chrome.storage.sync.get(STORAGE_KEYS.SETTINGS);
        const settings = result[STORAGE_KEYS.SETTINGS];
        if (settings) {
            // Merge with defaults in case new settings were added
            const merged = { ...DEFAULT_SETTINGS, ...settings };
            // Decrypt sensitive fields
            if (merged.signatureText) {
                merged.signatureText = await decrypt(merged.signatureText);
            }
            if (merged.templates) {
                for (const template of merged.templates) {
                    if (template.content) {
                        template.content = await decrypt(template.content);
                    }
                }
            }
            return merged;
        }
        return DEFAULT_SETTINGS;
    }
    /**
     * Save global settings
     */
    static async saveSettings(settings) {
        // Clone to avoid mutating the caller's object
        const toSave = { ...settings };
        // Encrypt sensitive fields
        if (toSave.signatureText) {
            toSave.signatureText = await encrypt(toSave.signatureText);
        }
        if (toSave.templates) {
            toSave.templates = await Promise.all(toSave.templates.map(async (t) => ({
                ...t,
                content: t.content ? await encrypt(t.content) : t.content
            })));
        }
        await chrome.storage.sync.set({ [STORAGE_KEYS.SETTINGS]: toSave });
    }
    /**
     * Get default settings
     */
    static getDefaultSettings() {
        return { ...DEFAULT_SETTINGS };
    }
    /**
     * Generate unique ID for a field based on its attributes and position
     */
    static generateFieldId(field) {
        // Try to use existing ID
        if (field.id) {
            return field.id;
        }
        // Generate ID based on attributes
        const tagName = field.tagName.toLowerCase();
        const name = field.getAttribute('name') || '';
        const className = field.className || '';
        // Get element path
        const path = this.getElementPath(field);
        const hash = this.simpleHash(path);
        return `${tagName}_${name}_${hash}`;
    }
    /**
     * Get DOM path to element
     */
    static getElementPath(element) {
        const path = [];
        let current = element;
        while (current && current !== document.body) {
            let selector = current.tagName.toLowerCase();
            if (current.id) {
                selector += `#${current.id}`;
            }
            else if (current.className) {
                const classes = current.className.split(' ').filter(c => c.trim());
                if (classes.length > 0) {
                    selector += `.${classes[0]}`;
                }
            }
            path.unshift(selector);
            current = current.parentElement;
        }
        return path.join(' > ');
    }
    /**
     * Simple hash function for string
     */
    static simpleHash(str) {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash; // Convert to 32bit integer
        }
        return Math.abs(hash).toString(36);
    }
    /**
     * Save case-level draft (keyed by table+sys_id)
     */
    static async saveCaseDraft(tableName, sysId, content) {
        if (!content.trim())
            return;
        const encryptedContent = await encrypt(content);
        const draft = {
            tableName,
            sysId,
            content: encryptedContent,
            timestamp: Date.now()
        };
        const key = `${STORAGE_KEYS.CASE_DRAFT_PREFIX}${tableName}_${sysId}`;
        await idbSet(IDB_STORES.CASE_DRAFTS, key, draft);
    }
    /**
     * Load case-level draft (returns null if expired or missing)
     */
    static async loadCaseDraft(tableName, sysId) {
        const key = `${STORAGE_KEYS.CASE_DRAFT_PREFIX}${tableName}_${sysId}`;
        const draft = await idbGet(IDB_STORES.CASE_DRAFTS, key);
        if (draft && draft.content) {
            const hoursSinceCreation = (Date.now() - draft.timestamp) / (1000 * 60 * 60);
            if (hoursSinceCreation < 12) {
                return { ...draft, content: await decrypt(draft.content) };
            }
            else {
                await this.clearCaseDraft(tableName, sysId);
                return null;
            }
        }
        return null;
    }
    /**
     * Clear case-level draft
     */
    static async clearCaseDraft(tableName, sysId) {
        const key = `${STORAGE_KEYS.CASE_DRAFT_PREFIX}${tableName}_${sysId}`;
        await idbDelete(IDB_STORES.CASE_DRAFTS, key);
    }
    /**
     * Cleanup all expired case drafts (call once on init)
     */
    static async cleanupExpiredDrafts() {
        const entries = await idbGetAll(IDB_STORES.CASE_DRAFTS);
        const now = Date.now();
        let cleaned = 0;
        for (const { key, value: draft } of entries) {
            if (draft?.timestamp) {
                const hoursSinceCreation = (now - draft.timestamp) / (1000 * 60 * 60);
                if (hoursSinceCreation >= 12) {
                    await idbDelete(IDB_STORES.CASE_DRAFTS, key);
                    cleaned++;
                }
            }
        }
        if (cleaned > 0) {
            state_manager_log.debug(`Cleaned up ${cleaned} expired draft(s)`);
        }
    }
    /**
     * Clear all drafts (useful for cleanup)
     */
    static async clearAllDrafts() {
        await idbClear(IDB_STORES.DRAFTS);
    }
    /**
     * Save sync field preference
     */
    static async saveSyncFieldPreference(fieldType) {
        await chrome.storage.local.set({
            [STORAGE_KEYS.SYNC_FIELD_PREFERENCE]: fieldType
        });
    }
    /**
     * Load sync field preference
     */
    static async loadSyncFieldPreference() {
        const result = await chrome.storage.local.get(STORAGE_KEYS.SYNC_FIELD_PREFERENCE);
        return result[STORAGE_KEYS.SYNC_FIELD_PREFERENCE] || null;
    }
    /**
     * Save resize state (0=1x, 1=1.5x, 2=2x)
     */
    static async saveResizeState(state) {
        await chrome.storage.local.set({ [STORAGE_KEYS.RESIZE_STATE]: state });
    }
    /**
     * Load resize state
     */
    static async loadResizeState() {
        const result = await chrome.storage.local.get(STORAGE_KEYS.RESIZE_STATE);
        return result[STORAGE_KEYS.RESIZE_STATE] || 0;
    }
}

;// ./src/shared/types.ts
/**
 * TypeScript interfaces and types for ServiceNow Markdown Composer
 */
// Message Types
var MessageType;
(function (MessageType) {
    MessageType["SETTINGS_UPDATED"] = "SETTINGS_UPDATED";
    MessageType["ENABLE_EXTENSION"] = "ENABLE_EXTENSION";
    MessageType["DISABLE_EXTENSION"] = "DISABLE_EXTENSION";
    MessageType["UPLOAD_ATTACHMENT"] = "UPLOAD_ATTACHMENT";
    MessageType["TRACK_EVENT"] = "TRACK_EVENT";
    MessageType["FETCH_CASE_TASKS"] = "FETCH_CASE_TASKS";
    MessageType["FETCH_PARENT_CASE"] = "FETCH_PARENT_CASE";
    MessageType["COPY_ATTACHMENT_TO_TASK"] = "COPY_ATTACHMENT_TO_TASK";
    MessageType["GET_ALL_TABS"] = "GET_ALL_TABS";
    MessageType["OPEN_TABS"] = "OPEN_TABS";
    // Service worker -> content script: reply with the page's CSRF token (X-UserToken)
    MessageType["GET_CSRF_TOKEN"] = "GET_CSRF_TOKEN";
    MessageType["ERROR"] = "ERROR";
})(MessageType || (MessageType = {}));

;// ./src/shared/case-alerts.ts
/**
 * Case Alerts — pure logic
 *
 * Turns ServiceNow case rows into records and a snapshot, compares a snapshot with the latest
 * rows and decides which system notifications to show. No chrome.* calls live here, so the
 * logic can be exercised outside the extension. The service worker (background/case-watcher.ts)
 * does the fetching, storage and notifying.
 */

// Lower rank = more important. A case that triggers several kinds is shown once, as its highest rank.
const KIND_RANK = {
    newAssignment: 0,
    reopened: 1,
    customerReply: 2,
    priorityChange: 3,
    stateChange: 4
};
const EMPTY_MESSAGE_FALLBACK = 'Open the case for details.';
/** Settings saved by an older version may lack newer keys; fill them from the defaults. */
function resolveCaseAlertSettings(saved) {
    return { ...DEFAULT_CASE_ALERT_SETTINGS, ...saved };
}
function rawValue(field) {
    if (field === null || field === undefined)
        return '';
    return typeof field === 'string' ? field : (field.value ?? '');
}
function rawDisplay(field) {
    if (field === null || field === undefined)
        return '';
    if (typeof field === 'string')
        return field;
    return field.display_value || field.value || '';
}
/** Convert one Table API row into a CaseRecord; null when it lacks an id or a number. */
function parseCaseRow(row) {
    const sysId = rawValue(row.sys_id);
    const number = rawValue(row.number);
    if (!sysId || !number)
        return null;
    const commentedAt = rawValue(row.u_last_commented_by_customer);
    const lastUpdateToCustomer = rawValue(row.u_last_update_to_customer);
    return {
        sysId,
        number,
        shortDescription: rawDisplay(row.short_description),
        stateCode: rawValue(row.state),
        stateLabel: rawDisplay(row.state),
        priorityCode: rawValue(row.priority),
        priorityLabel: rawDisplay(row.priority),
        account: rawDisplay(row.account),
        active: rawValue(row.active) !== 'false',
        customerCommentedAt: commentedAt,
        // Both are UTC strings in the same format, so a plain string comparison is a time comparison
        customerWaiting: commentedAt !== '' && commentedAt > lastUpdateToCustomer,
        updatedBy: rawValue(row.sys_updated_by),
        assigneeUserName: rawValue(row['assigned_to.user_name'])
    };
}
/** The signed-in user's user_name: every row of the active query is assigned to them. */
function pickUserName(records, previous) {
    const fromRows = records.find(r => r.assigneeUserName !== '')?.assigneeUserName;
    return fromRows ?? previous;
}
function buildSnapshot(instance, userName, records, takenAt) {
    const cases = {};
    for (const rec of records) {
        cases[rec.sysId] = {
            stateCode: rec.stateCode,
            stateLabel: rec.stateLabel,
            priorityCode: rec.priorityCode,
            priorityLabel: rec.priorityLabel,
            customerCommentedAt: rec.customerCommentedAt
        };
    }
    return { instance, takenAt, userName, cases };
}
function truncate(text, max) {
    const clean = text.replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}
/** "1 - Severe" -> "P1". Falls back to the full label if the code is not a plain number. */
function shortPriority(code, label) {
    return /^\d+$/.test(code) ? `P${code}` : label;
}
function priorityDirection(beforeCode, afterCode) {
    const before = Number(beforeCode);
    const after = Number(afterCode);
    if (Number.isNaN(before) || Number.isNaN(after))
        return 'changed';
    // Priority 1 is the most urgent, so a smaller number means the case was raised
    return after < before ? 'raised' : 'lowered';
}
/** Events for a case that was already in the snapshot. */
function eventsForKnownCase(before, rec, settings, bySelf) {
    const events = [];
    const replied = rec.customerWaiting && rec.customerCommentedAt !== before.customerCommentedAt;
    const transition = `${before.stateLabel} → ${rec.stateLabel}`;
    if (before.stateCode !== rec.stateCode) {
        if (before.stateCode === CASE_STATE.SOLUTION_PROPOSED) {
            // The solution was not accepted. If the engineer moved it back themselves and the customer
            // did not write, there is nothing to tell them. Otherwise always alert: a missed rejection
            // costs more than a redundant alert.
            const movedBackByEngineer = bySelf && !replied;
            if (!movedBackByEngineer) {
                if (settings.reopened) {
                    events.push({
                        kind: 'reopened',
                        title: `Solution not accepted — ${rec.number}`,
                        line: `Moved back to ${rec.stateLabel}.`
                    });
                }
                else if (settings.stateChange) {
                    events.push({ kind: 'stateChange', title: `${rec.number}: ${transition}`, line: transition });
                }
            }
        }
        else if (!bySelf && settings.stateChange) {
            events.push({ kind: 'stateChange', title: `${rec.number}: ${transition}`, line: transition });
        }
    }
    if (replied && settings.customerReply) {
        events.push({
            kind: 'customerReply',
            title: `Customer replied — ${rec.number}`,
            line: 'Customer is waiting for a reply.'
        });
    }
    if (before.priorityCode !== rec.priorityCode && !bySelf && settings.priorityChange) {
        const from = shortPriority(before.priorityCode, before.priorityLabel);
        const to = shortPriority(rec.priorityCode, rec.priorityLabel);
        events.push({
            kind: 'priorityChange',
            title: `Priority ${priorityDirection(before.priorityCode, rec.priorityCode)} to ${to} — ${rec.number}`,
            line: `${from} → ${to}`
        });
    }
    return events;
}
function toAlert(rec, events, settings) {
    const ordered = [...events].sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind]);
    const primary = ordered[0];
    const lines = ordered.map(e => e.line).filter(line => line !== '');
    if (!settings.hideTitles && rec.shortDescription) {
        lines.push(truncate(rec.shortDescription, CASE_ALERT_CONFIG.MAX_DESCRIPTION_CHARS));
    }
    // Second line of the notification: "P3 | Customer Name" (just "P3" for internal or hidden accounts)
    const priority = shortPriority(rec.priorityCode, rec.priorityLabel);
    const account = CASE_ALERT_CONFIG.INTERNAL_ACCOUNT_PATTERN.test(rec.account.trim()) ? '' : rec.account;
    const context = settings.hideTitles
        ? priority
        : [priority, account].filter(part => part !== '').join(' | ');
    return {
        kind: primary.kind,
        sysId: rec.sysId,
        number: rec.number,
        title: primary.title,
        message: lines.length > 0 ? lines.join('\n') : EMPTY_MESSAGE_FALLBACK,
        context
    };
}
/**
 * Decide which alerts to show.
 *
 * @param prev        the snapshot taken by the previous successful poll
 * @param current     the user's active cases right now
 * @param departed    cases that were in `prev` but are not in `current`, looked up individually
 * @param selfUserName the signed-in user's user_name, used to skip changes they made themselves
 */
function classifyChanges(prev, current, departed, settings, selfUserName) {
    const alerts = [];
    const isSelf = (updatedBy) => selfUserName !== '' && updatedBy === selfUserName;
    for (const rec of current) {
        const before = prev.cases[rec.sysId];
        let events;
        if (!before) {
            events = settings.newAssignment
                ? [{ kind: 'newAssignment', title: `New case assigned — ${rec.number}`, line: '' }]
                : [];
        }
        else {
            events = eventsForKnownCase(before, rec, settings, isSelf(rec.updatedBy));
        }
        if (events.length > 0)
            alerts.push(toAlert(rec, events, settings));
    }
    // Cases that dropped off the active list: closed (alert) or reassigned elsewhere (ignored)
    for (const rec of departed) {
        const before = prev.cases[rec.sysId];
        if (!before || rec.active || !settings.stateChange || isSelf(rec.updatedBy))
            continue;
        const transition = `${before.stateLabel} → ${rec.stateLabel}`;
        alerts.push(toAlert(rec, [{ kind: 'stateChange', title: `Case closed — ${rec.number}`, line: transition }], settings));
    }
    return alerts.sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.number.localeCompare(b.number));
}
/** Split alerts into the ones shown individually and a single summary for the overflow. */
function limitAlerts(alerts, max) {
    if (alerts.length <= max)
        return alerts;
    const shown = alerts.slice(0, max);
    const overflow = alerts.slice(max);
    const listed = overflow.slice(0, 8).map(a => a.number).join(', ');
    const rest = overflow.length > 8 ? ` and ${overflow.length - 8} more` : '';
    shown.push({
        kind: 'stateChange',
        sysId: '',
        number: '',
        title: `${overflow.length} more case update${overflow.length === 1 ? '' : 's'}`,
        message: `${listed}${rest}`,
        context: ''
    });
    return shown;
}

;// ./src/popup/popup.ts
/**
 * Popup Script
 *
 * Handles extension popup UI and settings
 */





const popup_log = createLogger('popup');
// Each Case Alerts option checkbox and the setting it controls
const CASE_ALERT_OPTIONS = [
    ['newAssignment', 'case-alert-new-assignment'],
    ['reopened', 'case-alert-reopened'],
    ['customerReply', 'case-alert-customer-reply'],
    ['priorityChange', 'case-alert-priority-change'],
    ['stateChange', 'case-alert-state-change'],
    ['hideTitles', 'case-alert-hide-titles']
];
class PopupController {
    constructor() {
        this.enabledToggle = null;
        this.spellCheckToggle = null;
        this.preloadToggle = null;
        this.preloadSetting = null;
        this.escCopyToggle = null;
        this.copyOnSelectToggle = null;
        this.caseAlertsToggle = null;
        this.caseAlertsOptions = null;
        this.caseAlertsStatus = null;
        this.caseAlertOptionInputs = new Map();
        this.debugLoggingToggle = null;
        this.statusText = null;
        this.init();
    }
    /**
     * Initialize popup
     */
    async init() {
        // Get DOM elements
        this.enabledToggle = document.getElementById('enabled-toggle');
        this.spellCheckToggle = document.getElementById('spellcheck-toggle');
        this.preloadToggle = document.getElementById('preload-toggle');
        this.preloadSetting = document.getElementById('preload-setting');
        this.escCopyToggle = document.getElementById('esc-copy-toggle');
        this.copyOnSelectToggle = document.getElementById('copy-on-select-toggle');
        this.caseAlertsToggle = document.getElementById('case-alerts-toggle');
        this.caseAlertsOptions = document.getElementById('case-alerts-options');
        this.caseAlertsStatus = document.getElementById('case-alerts-status');
        for (const [key, id] of CASE_ALERT_OPTIONS) {
            const input = document.getElementById(id);
            if (input)
                this.caseAlertOptionInputs.set(key, input);
        }
        this.debugLoggingToggle = document.getElementById('debug-logging-toggle');
        this.statusText = document.getElementById('status-text');
        // Load settings
        await this.loadSettings();
        // Setup event listeners
        this.setupEventListeners();
        // Check if on ServiceNow page
        this.checkCurrentPage();
    }
    /**
     * Load settings from storage
     */
    async loadSettings() {
        const settings = await StateManager.loadSettings();
        if (this.enabledToggle) {
            this.enabledToggle.checked = settings.enabled;
        }
        if (this.spellCheckToggle) {
            this.spellCheckToggle.checked = settings.spellCheckEnabled !== false;
        }
        if (this.preloadToggle) {
            this.preloadToggle.checked = settings.spellCheckPreload === true;
        }
        if (this.escCopyToggle) {
            this.escCopyToggle.checked = settings.escCopyEnabled === true;
        }
        if (this.copyOnSelectToggle) {
            this.copyOnSelectToggle.checked = settings.copyOnSelectEnabled !== false;
        }
        this.updatePreloadVisibility(settings.spellCheckEnabled !== false);
        await this.loadCaseAlerts(settings.caseAlerts);
        if (this.debugLoggingToggle) {
            this.debugLoggingToggle.checked = await readDebugLogging().catch(() => false);
        }
        this.updateStatus(settings.enabled);
    }
    // ─── Case Alerts ──────────────────────────────────────────────────────────
    async hasNotificationPermission() {
        try {
            return await chrome.permissions.contains({ permissions: ['notifications'] });
        }
        catch {
            return false;
        }
    }
    /** Show the saved Case Alerts settings. The toggle reads "on" only if Chrome's permission is also granted. */
    async loadCaseAlerts(saved) {
        const alerts = resolveCaseAlertSettings(saved);
        const active = alerts.enabled && await this.hasNotificationPermission();
        if (this.caseAlertsToggle)
            this.caseAlertsToggle.checked = active;
        for (const [key, input] of this.caseAlertOptionInputs) {
            input.checked = alerts[key];
        }
        this.updateCaseAlertsVisibility(active);
        await this.renderCaseAlertsStatus(active);
    }
    async saveCaseAlerts(changes) {
        const settings = await StateManager.loadSettings();
        settings.caseAlerts = { ...resolveCaseAlertSettings(settings.caseAlerts), ...changes };
        await StateManager.saveSettings(settings);
    }
    updateCaseAlertsVisibility(active) {
        if (this.caseAlertsOptions)
            this.caseAlertsOptions.hidden = !active;
    }
    async onCaseAlertsToggled() {
        // The "notifications" permission is part of the manifest, so no prompt is needed here
        const wantOn = this.caseAlertsToggle?.checked === true;
        await this.saveCaseAlerts({ enabled: wantOn });
        this.updateCaseAlertsVisibility(wantOn);
        await this.renderCaseAlertsStatus(wantOn);
    }
    showCaseAlertsMessage(text, warn) {
        if (!this.caseAlertsStatus)
            return;
        this.caseAlertsStatus.textContent = text;
        this.caseAlertsStatus.classList.toggle('status-warn', warn);
        this.caseAlertsStatus.hidden = false;
    }
    /** One line under the toggle: what is being watched, or why nothing is. */
    async renderCaseAlertsStatus(active) {
        if (!this.caseAlertsStatus)
            return;
        if (!active) {
            this.caseAlertsStatus.hidden = true;
            return;
        }
        const stored = await chrome.storage.local.get(config_CASE_ALERT_CONFIG.STATUS_KEY);
        const status = stored[config_CASE_ALERT_CONFIG.STATUS_KEY];
        if (!status) {
            this.showCaseAlertsMessage('Linking to your ServiceNow instance…', false);
            return;
        }
        let host = '';
        try {
            host = new URL(status.instance).hostname;
        }
        catch { /* no instance yet */ }
        switch (status.error) {
            case '':
                this.showCaseAlertsMessage(`Watching ${host} · checked ${new Date(status.lastPollAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`, false);
                break;
            case 'no-instance':
                this.showCaseAlertsMessage('Open your case workspace in a Chrome tab once so Case Alerts can find your instance.', true);
                break;
            case 'auth':
                this.showCaseAlertsMessage('Case Alerts needs a live ServiceNow session. Refresh a ServiceNow tab, or sign in again.', true);
                break;
            case 'access':
                this.showCaseAlertsMessage(`Cannot read cases on ${host}. Open your case workspace in a tab to retry.`, true);
                break;
            case 'network':
                this.showCaseAlertsMessage('Cannot reach ServiceNow. Will retry automatically.', true);
                break;
            default:
                this.showCaseAlertsMessage('ServiceNow returned an unexpected response. Will retry automatically.', true);
        }
    }
    /**
     * Setup event listeners
     */
    setupEventListeners() {
        // Enable/disable toggle
        if (this.enabledToggle) {
            this.enabledToggle.addEventListener('change', async () => {
                const settings = await StateManager.loadSettings();
                settings.enabled = this.enabledToggle.checked;
                await StateManager.saveSettings(settings);
                this.updateStatus(settings.enabled);
                // Notify content scripts
                this.broadcastSettingsUpdate(settings);
            });
        }
        // Spell check toggle
        if (this.spellCheckToggle) {
            this.spellCheckToggle.addEventListener('change', async () => {
                const settings = await StateManager.loadSettings();
                settings.spellCheckEnabled = this.spellCheckToggle.checked;
                if (!settings.spellCheckEnabled) {
                    settings.spellCheckPreload = false;
                    if (this.preloadToggle)
                        this.preloadToggle.checked = false;
                }
                await StateManager.saveSettings(settings);
                this.updatePreloadVisibility(settings.spellCheckEnabled);
                this.broadcastSettingsUpdate(settings);
            });
        }
        // Pre-load dictionary toggle
        if (this.preloadToggle) {
            this.preloadToggle.addEventListener('change', async () => {
                const settings = await StateManager.loadSettings();
                settings.spellCheckPreload = this.preloadToggle.checked;
                await StateManager.saveSettings(settings);
                this.broadcastSettingsUpdate(settings);
            });
        }
        // Esc to Copy toggle
        if (this.escCopyToggle) {
            this.escCopyToggle.addEventListener('change', async () => {
                const settings = await StateManager.loadSettings();
                settings.escCopyEnabled = this.escCopyToggle.checked;
                await StateManager.saveSettings(settings);
                this.broadcastSettingsUpdate(settings);
            });
        }
        // Copy on Select toggle
        if (this.copyOnSelectToggle) {
            this.copyOnSelectToggle.addEventListener('change', async () => {
                const settings = await StateManager.loadSettings();
                settings.copyOnSelectEnabled = this.copyOnSelectToggle.checked;
                await StateManager.saveSettings(settings);
                this.broadcastSettingsUpdate(settings);
            });
        }
        // Case Alerts master toggle and per-alert options
        if (this.caseAlertsToggle) {
            this.caseAlertsToggle.addEventListener('change', () => { void this.onCaseAlertsToggled(); });
        }
        for (const [key, input] of this.caseAlertOptionInputs) {
            input.addEventListener('change', () => { void this.saveCaseAlerts({ [key]: input.checked }); });
        }
        // Debug logging: other tabs and the service worker follow the saved flag immediately, no reload
        if (this.debugLoggingToggle) {
            this.debugLoggingToggle.addEventListener('change', () => {
                writeDebugLogging(this.debugLoggingToggle.checked).catch(error => popup_log.error('Could not save the debug logging switch:', error));
            });
        }
        // Keep the status line current while the popup is open (the first poll can finish after it opens)
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && changes[config_CASE_ALERT_CONFIG.STATUS_KEY]) {
                void this.renderCaseAlertsStatus(this.caseAlertsToggle?.checked === true);
            }
        });
        // Help button
        const helpButton = document.getElementById('help-button');
        if (helpButton) {
            helpButton.addEventListener('click', () => {
                chrome.tabs.create({
                    url: 'https://support.servicenow.com/kb?id=kb_article_view&sysparm_article=KB2744097'
                });
            });
        }
        // Feedback button
        const feedbackButton = document.getElementById('feedback-button');
        if (feedbackButton) {
            feedbackButton.addEventListener('click', () => {
                chrome.tabs.create({
                    url: 'mailto:kalp.patel@servicenow.com?subject=Feedback%3A%20ServiceNow%20MarKdown%20Composer'
                });
            });
        }
    }
    /**
     * Update status display
     */
    updateStatus(enabled) {
        if (!this.statusText)
            return;
        if (enabled) {
            this.statusText.textContent = 'Active on ServiceNow pages';
            this.statusText.className = 'status-active';
        }
        else {
            this.statusText.textContent = 'Disabled';
            this.statusText.className = 'status-inactive';
        }
    }
    /**
     * Show/hide pre-load option based on spell check state
     */
    updatePreloadVisibility(spellCheckEnabled) {
        if (this.preloadSetting) {
            this.preloadSetting.style.display = spellCheckEnabled ? '' : 'none';
        }
    }
    /**
     * Check if current page is ServiceNow
     */
    async checkCurrentPage() {
        try {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (tab && tab.url) {
                const isServiceNow = tab.url.includes('service-now.com') || tab.url.includes('servicenow.com') || tab.url.includes('servicenowcloud.com');
                if (this.statusText && isServiceNow) {
                    const settings = await StateManager.loadSettings();
                    if (settings.enabled) {
                        this.statusText.textContent = 'Active on this ServiceNow page';
                    }
                }
            }
        }
        catch (error) {
            popup_log.error('Error checking current page:', error);
        }
    }
    /**
     * Broadcast settings update to content scripts
     */
    broadcastSettingsUpdate(settings) {
        chrome.runtime.sendMessage({
            type: MessageType.SETTINGS_UPDATED,
            payload: settings
        });
    }
}
// Initialize popup when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    new PopupController();
});

/******/ })()
;