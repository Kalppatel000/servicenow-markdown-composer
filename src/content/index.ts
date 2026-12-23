/**
 * Content Script Entry Point
 *
 * Initializes the ServiceNow Markdown Composer extension
 */

import { ServiceNowDetector } from './detector';
import { MarkdownComposer } from './composer';
import { StateManager } from '../shared/state-manager';
import { GlobalSettings } from '../shared/types';
import { querySelectorDeep, getDeepActiveElement } from './dom-utils';
import { SELECTORS, STORAGE_KEYS } from '../shared/config';
import { initializeSpellChecker } from './spellcheck-engine';
import { idbGet, idbSet, idbDelete, IDB_STORES } from '../shared/indexed-db';
import { trackEvent } from '../shared/analytics';
import { ServiceNowContextDetector } from './servicenow-context';
import { initAttachmentCopy } from './attachment-copy';
import { initCopyOnSelect } from './copy-on-select';
import { loadTabGroup } from './tab-capture';
import { MessageType } from '../shared/types';
import { createLogger } from '../shared/logger';

const log = createLogger('content');

class ContentScriptController {
  private detector: ServiceNowDetector;
  private composers: Map<string, MarkdownComposer> = new Map();
  private settings: GlobalSettings | null = null;
  private retryInterval: number | null = null;
  private retryCount: number = 0;
  private maxRetries: number = 30; // Try for 60 seconds (30 * 2 seconds)
  private messageHandler: ((message: any, sender: any, sendResponse: any) => void) | null = null;
  private globalShortcutHandler: ((e: KeyboardEvent) => void) | null = null;
  private shortcutHandledByKeydown = false;
  /** Dynamic check — re-evaluates on every access to handle SPA navigation */
  private get isCWFWorkspace(): boolean {
    try {
      const topPath = window.top?.location?.pathname || '';
      const selfPath = window.location.pathname;
      return topPath.includes('/now/cwf/') ||
             topPath.includes('/now/workspace/') ||
             selfPath.includes('/now/cwf/') ||
             selfPath.includes('/now/workspace/');
    } catch {
      return window.location.pathname.includes('/now/cwf/') ||
             window.location.pathname.includes('/now/workspace/');
    }
  }

  constructor() {
    this.detector = new ServiceNowDetector();
  }

  /**
   * Initialize the extension
   */
  async initialize(): Promise<void> {
    try {
      // Load settings
      this.settings = await StateManager.loadSettings();

      if (!this.settings.enabled) {
        log.debug('Extension is disabled');
        return;
      }

      // Detect ServiceNow page
      if (!this.detector.detectPage()) {
        log.debug('Not a ServiceNow page');
        return;
      }

      log.debug('ServiceNow page detected, initializing...');

      // Track extension load with version (once per page load)
      trackEvent('extension_loaded', { version: chrome.runtime.getManifest().version });

      if (this.isCWFWorkspace) {
        log.debug('CWF workspace detected — using toolbar mode (copy-only)');
      } else {
        // Classic layout: find comment fields and add per-field buttons
        this.processCommentFields();
        this.startFieldRetry();

        // Observe for new fields (SPA navigation)
        this.detector.observePageChanges((newFields) => {
          log.debug('New fields detected:', newFields.length);
          newFields.forEach(field => this.addComposerButton(field));
        });
      }

      // Listen for CWF toolbar button clicks (page-bridge injects button into Canvas Toolbar)
      this.setupToolbarListener();

      // Setup global keyboard shortcut to open composer
      this.setupGlobalShortcut();

      // Pre-load spell check dictionary if setting is enabled
      if (this.settings.spellCheckEnabled && this.settings.spellCheckPreload) {
        initializeSpellChecker().then(() => {
          log.debug('Spell check dictionary pre-loaded');
        }).catch(() => { /* ignore — will retry on first use */ });
      }

      // Listen for settings updates from popup
      this.messageHandler = (message, _sender, sendResponse) => {
        // Case Alerts (service worker) needs the session's CSRF token: ServiceNow rejects Table API
        // calls that carry only the session cookie. Answer in the top frame only.
        if (message.type === MessageType.GET_CSRF_TOKEN) {
          if (window.top === window) {
            sendResponse({ csrfToken: ServiceNowContextDetector.getCsrfToken() ?? '' });
          }
          return;
        }

        if (message.type === 'SETTINGS_UPDATED') {
          this.settings = message.payload;
          log.debug('Settings updated');

          // Pre-load spell checker if newly enabled
          if (this.settings.spellCheckEnabled && this.settings.spellCheckPreload) {
            initializeSpellChecker().catch(() => { /* ignore */ });
          }
        }

        // Chrome commands API: open composer via Cmd+Shift+M (works in iframes/shadow DOM)
        if (message.type === 'OPEN_COMPOSER') {
          // Skip if keydown handler already handled this shortcut press
          if (this.shortcutHandledByKeydown) return;
          const targetField = this.findTargetField();
          if (targetField) {
            this.openComposer(targetField);
          }
          // findTargetField() handles CWF toolbar mode internally
        }
      };
      chrome.runtime.onMessage.addListener(this.messageHandler);

      log.debug('Initialization complete');
    } catch (error) {
      log.error('Initialization error:', error);
    }
  }

  /**
   * Process all comment fields on page
   */
  private processCommentFields(): void {
    const fields = this.detector.findCommentFields();

    log.debug('Found comment fields:', fields.length);

    fields.forEach(field => {
      this.addComposerButton(field);
    });

    // Stop retrying if we found fields
    if (fields.length > 0) {
      this.stopFieldRetry();
    }
  }

  /**
   * Start periodic retry to find fields on slowly loading pages
   */
  private startFieldRetry(): void {
    log.debug('Starting field detection retry (every 2 seconds for 60 seconds)');

    this.retryInterval = window.setInterval(() => {
      this.retryCount++;

      // Re-check: SPA may have navigated to CWF workspace since init
      if (this.isCWFWorkspace) {
        log.debug('CWF workspace detected on retry — stopping field detection');
        this.stopFieldRetry();
        return;
      }

      const fields = this.detector.findCommentFields();

      if (fields.length > 0) {
        log.debug(`Found ${fields.length} fields on retry ${this.retryCount}`);
        fields.forEach(field => this.addComposerButton(field));
        this.stopFieldRetry();
      } else if (this.retryCount >= this.maxRetries) {
        log.debug('Max retries reached, stopping field detection');
        this.stopFieldRetry();
      }
    }, 2000); // Check every 2 seconds
  }

  /**
   * Stop field retry interval
   */
  private stopFieldRetry(): void {
    if (this.retryInterval) {
      log.debug('Stopping field detection retry');
      window.clearInterval(this.retryInterval);
      this.retryInterval = null;
    }
  }

  /**
   * Setup global keyboard shortcut to open composer (Cmd+Shift+M / Ctrl+Shift+M)
   */
  private setupGlobalShortcut(): void {
    this.globalShortcutHandler = (e: KeyboardEvent) => {
      // Check for Cmd+Shift+M (Mac) or Ctrl+Shift+M (Windows)
      const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
      const modifierKey = isMac ? e.metaKey : e.ctrlKey;

      if (modifierKey && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        e.stopPropagation();

        trackEvent('shortcut_used', { shortcut: 'cmd_shift_m' });

        // Debounce flag: prevent Chrome commands API from also firing
        this.shortcutHandledByKeydown = true;
        setTimeout(() => { this.shortcutHandledByKeydown = false; }, 500);

        // Try to find the target field
        const targetField = this.findTargetField();

        if (targetField) {
          this.openComposer(targetField);
        } else {
          log.debug('No comment field found to open composer');
        }
      }
    };
    document.addEventListener('keydown', this.globalShortcutHandler);

    log.debug('Global shortcut registered (Cmd/Ctrl+Shift+M)');
  }

  /**
   * Find the target field to open composer for.
   * In CWF workspace: always opens toolbar mode (copy-only).
   * In classic layout: 1) focused field, 2) first comment field, 3) toolbar fallback.
   */
  private findTargetField(): HTMLElement | null {
    // CWF workspace: always use toolbar mode
    if (this.isCWFWorkspace) {
      this.openToolbarComposer();
      return null;
    }

    // Classic layout: try to find a direct field
    const activeElement = getDeepActiveElement() as HTMLElement;
    if (activeElement && this.isCommentField(activeElement)) {
      return activeElement;
    }

    for (const selector of SELECTORS.COMMENT_FIELDS) {
      try {
        const field = querySelectorDeep(selector);
        if (field) return field;
      } catch {
        // Skip invalid selectors
      }
    }

    const button = querySelectorDeep('[data-sn-composer-button="true"]');
    if (button && button.nextElementSibling) {
      return button.nextElementSibling as HTMLElement;
    }

    return null;
  }

  /**
   * Check if element is a comment field
   */
  private isCommentField(element: HTMLElement): boolean {
    const selectors = [
      '#activity-stream-comments-textarea',
      'textarea[data-stream-text-input="comments"]',
      'textarea[aria-label*="Additional comments" i]',
      '#sn_customerservice_case\\.close_notes',
      'textarea[name="sn_customerservice_case.close_notes"]',
      'textarea[aria-label*="Resolution notes" i]',
      'textarea.now-textarea-field[name="comments"]',
      'textarea.now-textarea-field[name="work_notes"]',
      // Case Task fields
      '#sn_customerservice_task\\.work_notes',
      'textarea[name="sn_customerservice_task.work_notes"]',
      '#sn_customerservice_task\\.comments',
      'textarea[name="sn_customerservice_task.comments"]',
      // CWF TinyMCE HTML editor fields
      'now-record-html-editor[name="comments"]',
      'now-record-html-editor[name="work_notes"]'
    ];

    return selectors.some(selector => {
      try {
        return element.matches(selector);
      } catch {
        return false;
      }
    });
  }

  /**
   * Add composer button near a comment field
   */
  private addComposerButton(field: HTMLElement): void {
    // Guard: never inject per-field buttons in CWF workspace (uses toolbar instead)
    if (this.isCWFWorkspace) return;

    // Check if button already exists
    const fieldId = StateManager.generateFieldId(field);

    if (this.hasButton(field)) {
      return;
    }

    // Create button
    const button = document.createElement('button');
    button.className = 'sn-composer-trigger';
    button.textContent = '✍ MarKdown Composer';
    button.setAttribute('data-sn-composer-button', 'true');

    // Style button
    button.style.cssText = `
      margin: 8px 0;
      padding: 6px 12px;
      background: #0969da;
      color: white;
      border: none;
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
      font-weight: 500;
      transition: background 0.2s;
    `;

    // Inject CSS for hover effect (only once)
    if (!document.getElementById('sn-composer-button-styles')) {
      const style = document.createElement('style');
      style.id = 'sn-composer-button-styles';
      style.textContent = `
        .sn-composer-trigger:hover {
          background: #0860ca !important;
        }
      `;
      document.head.appendChild(style);
    }

    // Click handler
    button.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.openComposer(field);
    });

    // Insert button near field
    if (field.parentElement) {
      field.parentElement.insertBefore(button, field);
    } else {
      log.debug('Cannot insert button, no parent element');
    }

    // For TinyMCE HTML editors, inject keyboard shortcut into the iframe
    if (field.tagName === 'NOW-RECORD-HTML-EDITOR') {
      this.attachIframeShortcut(field);
    }
  }

  /**
   * Attach Cmd/Ctrl+Shift+M shortcut listener inside a TinyMCE iframe.
   * TinyMCE iframes have their own document, so keydown events don't bubble
   * to the parent page. We inject a listener directly into the iframe's document.
   */
  private attachIframeShortcut(editor: HTMLElement): void {
    const fieldName = editor.getAttribute('name') || 'unknown';
    const tryAttach = (attempts: number) => {
      const root = editor.shadowRoot;
      if (!root) {
        log.debug(`iframe shortcut: shadowRoot not accessible for ${fieldName} (attempt ${attempts})`);
        if (attempts < 10) {
          setTimeout(() => tryAttach(attempts + 1), 1000);
        }
        return;
      }

      const iframe = root.querySelector('iframe.tox-edit-area__iframe') as HTMLIFrameElement | null;
      if (!iframe) {
        log.debug(`iframe shortcut: iframe not found for ${fieldName} (attempt ${attempts})`);
        if (attempts < 10) {
          setTimeout(() => tryAttach(attempts + 1), 1000);
        }
        return;
      }

      try {
        const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
        if (!iframeDoc) {
          log.debug(`iframe shortcut: contentDocument not accessible for ${fieldName} (attempt ${attempts})`);
          if (attempts < 10) {
            setTimeout(() => tryAttach(attempts + 1), 1000);
          }
          return;
        }

        iframeDoc.addEventListener('keydown', (e: KeyboardEvent) => {
          const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
          const modifierKey = isMac ? e.metaKey : e.ctrlKey;

          if (modifierKey && e.shiftKey && e.key.toLowerCase() === 'm') {
            e.preventDefault();
            e.stopPropagation();
            this.openComposer(editor);
          }
        });

        log.debug(`Attached iframe shortcut for ${fieldName}`);
      } catch (e) {
        log.warn(`iframe shortcut attach failed for ${fieldName}:`, e);
      }
    };

    tryAttach(0);
  }

  /**
   * Check if field already has a composer button
   */
  private hasButton(field: HTMLElement): boolean {
    if (!field.parentElement) return false;

    const button = field.parentElement.querySelector('[data-sn-composer-button="true"]');
    return button !== null;
  }

  /**
   * Open composer for a field
   */
  private async openComposer(field: HTMLElement): Promise<void> {
    const fieldId = StateManager.generateFieldId(field);

    // Close existing composer for this field if open
    if (this.composers.has(fieldId)) {
      const existing = this.composers.get(fieldId);
      existing?.close();
      this.composers.delete(fieldId);
    }

    // Create and open new composer
    const composer = new MarkdownComposer(field);
    this.composers.set(fieldId, composer);

    try {
      await composer.open();
    } catch (error) {
      log.error('Failed to open composer:', error);
      this.composers.delete(fieldId);
    }
  }

  // =========================================================================
  // CWF Toolbar Integration — Copy-Only Composer
  // =========================================================================

  /**
   * Listen for the toolbar button click from the page-bridge.
   * The bridge injects a button into the CWF Canvas Toolbar that dispatches
   * sn-composer:open with { mode: 'toolbar' }.
   */
  private setupToolbarListener(): void {
    document.addEventListener('sn-composer:open', (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.mode === 'toolbar') {
        this.openToolbarComposer();
      }
    });
  }

  /**
   * Open composer in toolbar/copy-only mode (CWF workspace).
   * No target field — composer is a standalone drafting tool.
   */
  private async openToolbarComposer(): Promise<void> {
    const toolbarId = 'sn-composer-toolbar';

    // Close existing toolbar composer if open
    if (this.composers.has(toolbarId)) {
      const existing = this.composers.get(toolbarId);
      existing?.close();
      this.composers.delete(toolbarId);
    }

    // Create a lightweight placeholder (no bridge metadata)
    const placeholder = document.createElement('div');
    placeholder.id = toolbarId;
    placeholder.style.display = 'none';
    document.body.appendChild(placeholder);

    const composer = new MarkdownComposer(placeholder, { toolbarMode: true });
    this.composers.set(toolbarId, composer);

    try {
      await composer.open();
    } catch (error) {
      log.error('Failed to open toolbar composer:', error);
      this.composers.delete(toolbarId);
      placeholder.remove();
    }
  }

  /**
   * Cleanup and reset
   */
  cleanup(): void {
    // Stop retry interval
    this.stopFieldRetry();

    // Remove message listener
    if (this.messageHandler) {
      chrome.runtime.onMessage.removeListener(this.messageHandler);
      this.messageHandler = null;
    }

    // Remove global keyboard shortcut
    if (this.globalShortcutHandler) {
      document.removeEventListener('keydown', this.globalShortcutHandler);
      this.globalShortcutHandler = null;
    }

    // Close all open composers
    this.composers.forEach(composer => composer.close());
    this.composers.clear();

    // Stop observing
    this.detector.reset();
  }
}

/**
 * One-time migration: move drafts, attachments, and custom dictionary
 * from chrome.storage.local to IndexedDB. The encryption key migration
 * is handled in crypto.ts (getOrCreateKey).
 */
async function migrateStorageToIndexedDB(): Promise<void> {
  const migrated = await idbGet<boolean>(IDB_STORES.KEYS, 'migration_done');
  if (migrated) return;

  try {
    const allData = await chrome.storage.local.get(null);
    const keysToRemove: string[] = [];

    for (const [key, value] of Object.entries(allData)) {
      if (key.startsWith(STORAGE_KEYS.DRAFT_PREFIX) && !key.startsWith(STORAGE_KEYS.CASE_DRAFT_PREFIX)) {
        await idbSet(IDB_STORES.DRAFTS, key, value);
        keysToRemove.push(key);
      } else if (key.startsWith(STORAGE_KEYS.CASE_DRAFT_PREFIX)) {
        await idbSet(IDB_STORES.CASE_DRAFTS, key, value);
        keysToRemove.push(key);
      } else if (key.startsWith(STORAGE_KEYS.ATTACHMENT_PREFIX)) {
        await idbSet(IDB_STORES.ATTACHMENTS, key, value);
        keysToRemove.push(key);
      } else if (key === STORAGE_KEYS.CUSTOM_DICTIONARY) {
        await idbSet(IDB_STORES.DICTIONARY, 'words', value);
        keysToRemove.push(key);
      }
    }

    if (keysToRemove.length > 0) {
      await chrome.storage.local.remove(keysToRemove);
      log.debug(`Migrated ${keysToRemove.length} items from chrome.storage to IndexedDB`);
    }
  } catch (e) {
    log.warn('Storage migration failed (will retry next load):', e);
    return; // Don't mark as done — retry on next page load
  }

  await idbSet(IDB_STORES.KEYS, 'migration_done', true);
}


/**
 * Intercept clicks on "↩ Reopen all" links in SN work notes.
 *
 * Work note content renders inside a declarative open shadow DOM
 * (<template shadowrootmode="open">). Standard e.target is retargeted
 * to the shadow host when the event crosses the shadow boundary, so
 * closest() fails. e.composedPath()[0] returns the actual clicked
 * element inside the open shadow root, which is what we need.
 */
function initTabReopenScanner(): void {
  document.addEventListener('click', async (e: MouseEvent) => {
    const path = e.composedPath();
    if (!path.length) return;

    const actualTarget = path[0] as HTMLElement;
    const link = actualTarget?.closest<HTMLAnchorElement>('a[href^="#snc-tabs-"]');
    if (!link) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const uuid = (link.getAttribute('href') ?? '').slice('#snc-tabs-'.length);
    if (!uuid) return;

    const group = await loadTabGroup(uuid);
    if (!group) {
      const orig = link.textContent;
      link.textContent = '⚠️ Tab session expired — use Composer → Tabs panel';
      link.style.color = '#d29922';
      setTimeout(() => { link.textContent = orig; link.style.color = ''; }, 4000);
      return;
    }

    const urls = group.tabs.map(t => t.url).filter(Boolean);
    try {
      await chrome.runtime.sendMessage({ type: MessageType.OPEN_TABS, urls });
    } catch (err) {
      log.error('Failed to open tabs:', err);
    }
  }, true); // capture phase — fires before SN's own activity-stream handler
}

// Initialize when DOM is ready
function init() {
  log.debug('Content script loaded');

  const controller = new ContentScriptController();
  controller.initialize();

  // Attachment copy to CaseTask feature
  initAttachmentCopy();

  // Copy text to the clipboard as soon as it's selected (popup toggle; works in every frame)
  const stopCopyOnSelect = initCopyOnSelect();

  // Reopen-all scanner — intercepts clicks on tab session links in SN work notes
  initTabReopenScanner();

  // Migrate data from chrome.storage.local to IndexedDB (one-time)
  migrateStorageToIndexedDB().catch(e => log.warn('Migration error:', e));

  // Cleanup expired case drafts (12-hour TTL)
  StateManager.cleanupExpiredDrafts();

  // Cleanup on page unload
  window.addEventListener('beforeunload', () => {
    controller.cleanup();
    stopCopyOnSelect();
  });
}

// Wait for DOM ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
