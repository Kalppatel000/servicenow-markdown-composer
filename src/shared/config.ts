/**
 * Configuration constants for ServiceNow Markdown Composer
 */

import { SelectorConfig, EditorConfig, KeyboardShortcutsConfig, GlobalSettings, CaseAlertSettings } from './types';

// ServiceNow host suffixes. Keep in sync with manifest.json (see .claude/rules/sncomposer.md → ServiceNow Domains).
export const SN_HOST_SUFFIXES: readonly string[] = ['.service-now.com', '.servicenow.com', '.servicenowcloud.com'];

// Case Alerts defaults. Off until the user switches it on in the popup (that also asks for the
// optional "notifications" permission); once on, every alert type is on.
export const DEFAULT_CASE_ALERT_SETTINGS: CaseAlertSettings = {
  enabled: true,
  newAssignment: true,
  reopened: true,
  customerReply: true,
  priorityChange: true,
  stateChange: true,
  hideTitles: false
};

// ServiceNow Page and Field Selectors
export const SELECTORS: SelectorConfig = {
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
export const EDITOR_CONFIG: EditorConfig = {
  DEBOUNCE_DELAY: 300, // ms - delay before preview updates
  MAX_CONTENT_LENGTH: 50000, // characters
  PREVIEW_MAX_HEIGHT: 400, // px
  AUTO_SAVE_INTERVAL: 2000 // ms - auto-save draft every 2 seconds
};

// Target field types whose content the customer sees. The "Hi @[Contact]," greeting
// suggestion is offered only for these (never for internal work notes).
export const CUSTOMER_FACING_FIELD_TYPES: readonly string[] = ['comments', 'resolution_notes'];

// Non-blank lines the user must write before the signature preview appears in the Preview pane
export const SIGNATURE_PREVIEW_MIN_LINES = 3;

// @mention popup in the editable Preview
export const PREVIEW_MENTION_DEBOUNCE_MS = 150;
export const PREVIEW_MENTION_MAX_RESULTS = 10;

// Keyboard Shortcuts Configuration
export const KEYBOARD_SHORTCUTS: KeyboardShortcutsConfig = {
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
export const DEFAULT_SETTINGS: GlobalSettings = {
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
export const SHOWDOWN_CONFIG = {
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
export const GA4_CONFIG = {
  MEASUREMENT_ID: 'G-LWXHF0DS3S'
};

// Preview table controls (insert / delete rows and columns)
export const PREVIEW_TABLE_CONFIG = {
  HANDLE_SIZE_PX: 20,       // the round "+" insert button
  HANDLE_REACH_PX: 16,      // how near the table's left/top edge the pointer must be for a "+" to appear
  BOUNDARY_SNAP_PX: 14,     // how near a row/column line the pointer must be
  MENU_EDGE_MARGIN_PX: 8    // keep the right-click menu this far inside the Preview
};

// Id of the composer's overlay host element (set in injector.ts). Copy on select ignores events inside it.
export const COMPOSER_OVERLAY_ID = 'sn-composer-overlay';

// Copy on select — the brief "Copied" hint shown next to the pointer
export const COPY_ON_SELECT_CONFIG = {
  TOAST_ID: 'sn-composer-copy-toast',
  TOAST_TEXT: 'Copied',
  TOAST_MS: 1000,
  TOAST_OFFSET_X: 12,
  TOAST_OFFSET_Y: 18,
  TOAST_WIDTH_ESTIMATE: 72,   // used only to keep the hint inside the viewport
  TOAST_HEIGHT_ESTIMATE: 28,
  VIEWPORT_MARGIN: 4
};

// Contact CSAT (Context panel). Mirrors the Now Support list
// task_assessment_detail_list: CSAT-question answers a contact submitted in the window.
// Ratings are strings like "0 = Extremely Dissatisfied", "7", "10 = Extremely Satisfied".
export const CSAT_CONFIG = {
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
export const CASE_STATE = {
  NEW: '1',
  WORK_IN_PROGRESS: '10',
  AWAITING_INFO: '18',
  SOLUTION_PROPOSED: '6',
  CLOSED: '3'
};

// Case Alerts — background polling of the signed-in user's cases (service worker)
export const CASE_ALERT_CONFIG = {
  ALARM_NAME: 'sn-case-alerts-poll',
  POLL_PERIOD_MINUTES: 1,                    // Chrome's minimum is 0.5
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
  CLOSED_LOOKUP_LIMIT: 50,                   // cases that left the active list, checked in one request
  MAX_NOTIFICATIONS_PER_POLL: 5,             // the rest are folded into one summary notification
  NOTIFICATION_PREFIX: 'sn-case-alert|',
  SUMMARY_ID: 'sn-case-alert|summary',
  AUTH_ID: 'sn-case-alert|auth',
  SNAPSHOT_KEY: 'sn_case_alert_snapshot',    // chrome.storage.local: last seen state of each case
  INSTANCE_KEY: 'sn_case_alert_instance',    // chrome.storage.local: origin of the case instance
  STATUS_KEY: 'sn_case_alert_status',        // chrome.storage.local: shown in the popup
  TOKEN_KEY: 'sn_case_alert_tokens',         // chrome.storage.session (memory only): origin -> CSRF token
  CASE_WORKSPACE_PATTERN: /\/now\/cwf\/agent\/|sn_customerservice_(case|task)/,
  // A clicked notification opens the classic case form, not the CWF workspace
  CASE_FORM_PATH: '/sn_customerservice_case.do',
  CASE_NUMBER_PATTERN: /^[A-Za-z]{2,}\d+$/,  // e.g. CS9975818; checked before it goes into a URL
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
export const STORAGE_KEYS = {
  SETTINGS: 'sn_markdown_settings',
  DRAFT_PREFIX: 'draft_',
  CASE_DRAFT_PREFIX: 'case_draft_',
  ATTACHMENT_PREFIX: 'attachment_',
  SYNC_FIELD_PREFERENCE: 'sn_sync_field_preference',
  RESIZE_STATE: 'sn_resize_state',
  TEMPLATES: 'sn_templates',
  THEME: 'sn_theme_preference',
  GA4_CLIENT_ID: 'sn_ga4_client_id',
  CUSTOM_DICTIONARY: 'sn_custom_dictionary',  // legacy key, used during migration
};

// Debug logging (see shared/logger.ts): off by default, switched on from the popup.
export const DEBUG_LOG_CONFIG = {
  STORAGE_KEY: 'sn_debug_logging',        // chrome.storage.local: true while debug logging is on
  DOM_FLAG: 'data-sn-debug',              // mirrored on <html> so the page-bridge (no chrome.*) can read it
  PREFIX: '[SNComposer',                  // every line starts with "[SNComposer:<area>]"
  MAX_QUEUED: 100                         // debug lines held until the saved flag has been read
} as const;

// Template Configuration
export const TEMPLATE_CONFIG = {
  MAX_TEMPLATES: 20,
  MAX_NAME_LENGTH: 50,
  MAX_CONTENT_LENGTH: 10000
};

// Upload Configuration
export const UPLOAD_CONFIG = {
  MAX_FILE_SIZE: 10 * 1024 * 1024,  // 10MB
  ALLOWED_TYPES: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'],
  // Composer images are stored as inline images: table_name "ZZ_YY" + the record's table, the
  // ServiceNow convention for images embedded in HTML fields. They stay tied to the record but
  // are kept out of its attachment list, so a customer doesn't see a screenshot before the
  // comment that shows it is posted. Set to '' to attach to the record itself (previous behavior).
  INLINE_IMAGE_TABLE_PREFIX: 'ZZ_YY'
};

// Feature Flags
// To enable Claude Chat: set CLAUDE_CHAT_ENABLED to true and rebuild.
export const CLAUDE_CHAT_ENABLED = false;
