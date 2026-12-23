/**
 * State Manager
 *
 * Manages editor state, drafts persistence, and global settings
 */

import { EditorState, CaseDraft, GlobalSettings, AttachmentMetadata } from './types';
import { STORAGE_KEYS, DEFAULT_SETTINGS } from './config';
import { encrypt, decrypt } from './crypto';
import { idbGet, idbSet, idbDelete, idbGetAll, idbClear, IDB_STORES } from './indexed-db';
import { createLogger } from './logger';

const log = createLogger('state-manager');

export class StateManager {
  /**
   * Save draft content for a specific field
   */
  static async saveDraft(fieldId: string, content: string): Promise<void> {
    const encryptedContent = await encrypt(content);
    const state: EditorState = {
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
  static async loadDraft(fieldId: string): Promise<string | null> {
    const key = `${STORAGE_KEYS.DRAFT_PREFIX}${fieldId}`;
    const state = await idbGet<EditorState>(IDB_STORES.DRAFTS, key);

    if (state && state.content) {
      // Check if draft is not too old (24 hours)
      const hoursSinceCreation = (Date.now() - state.timestamp) / (1000 * 60 * 60);

      if (hoursSinceCreation < 24) {
        return await decrypt(state.content);
      } else {
        await this.clearDraft(fieldId);
        return null;
      }
    }

    return null;
  }

  /**
   * Clear draft for a specific field
   */
  static async clearDraft(fieldId: string): Promise<void> {
    const key = `${STORAGE_KEYS.DRAFT_PREFIX}${fieldId}`;
    await idbDelete(IDB_STORES.DRAFTS, key);
  }

  /**
   * Save attachment metadata for a specific field
   */
  static async saveAttachmentMetadata(
    fieldId: string,
    attachment: AttachmentMetadata
  ): Promise<void> {
    const key = `${STORAGE_KEYS.ATTACHMENT_PREFIX}${fieldId}`;
    const existing = await this.loadAttachmentMetadata(fieldId);
    existing.push(attachment);
    await idbSet(IDB_STORES.ATTACHMENTS, key, existing);
  }

  /**
   * Load all attachment metadata for a specific field
   */
  static async loadAttachmentMetadata(fieldId: string): Promise<AttachmentMetadata[]> {
    const key = `${STORAGE_KEYS.ATTACHMENT_PREFIX}${fieldId}`;
    return await idbGet<AttachmentMetadata[]>(IDB_STORES.ATTACHMENTS, key) || [];
  }

  /**
   * Clear attachment metadata for a specific field
   */
  static async clearAttachmentMetadata(fieldId: string): Promise<void> {
    const key = `${STORAGE_KEYS.ATTACHMENT_PREFIX}${fieldId}`;
    await idbDelete(IDB_STORES.ATTACHMENTS, key);
  }

  /**
   * Load global settings
   */
  static async loadSettings(): Promise<GlobalSettings> {
    const result = await chrome.storage.sync.get(STORAGE_KEYS.SETTINGS);
    const settings: GlobalSettings | undefined = result[STORAGE_KEYS.SETTINGS];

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
  static async saveSettings(settings: GlobalSettings): Promise<void> {
    // Clone to avoid mutating the caller's object
    const toSave = { ...settings };

    // Encrypt sensitive fields
    if (toSave.signatureText) {
      toSave.signatureText = await encrypt(toSave.signatureText);
    }
    if (toSave.templates) {
      toSave.templates = await Promise.all(
        toSave.templates.map(async (t) => ({
          ...t,
          content: t.content ? await encrypt(t.content) : t.content
        }))
      );
    }

    await chrome.storage.sync.set({ [STORAGE_KEYS.SETTINGS]: toSave });
  }

  /**
   * Get default settings
   */
  static getDefaultSettings(): GlobalSettings {
    return { ...DEFAULT_SETTINGS };
  }

  /**
   * Generate unique ID for a field based on its attributes and position
   */
  static generateFieldId(field: HTMLElement): string {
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
  private static getElementPath(element: HTMLElement): string {
    const path: string[] = [];
    let current: HTMLElement | null = element;

    while (current && current !== document.body) {
      let selector = current.tagName.toLowerCase();

      if (current.id) {
        selector += `#${current.id}`;
      } else if (current.className) {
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
  private static simpleHash(str: string): string {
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
  static async saveCaseDraft(tableName: string, sysId: string, content: string): Promise<void> {
    if (!content.trim()) return;

    const encryptedContent = await encrypt(content);
    const draft: CaseDraft = {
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
  static async loadCaseDraft(tableName: string, sysId: string): Promise<CaseDraft | null> {
    const key = `${STORAGE_KEYS.CASE_DRAFT_PREFIX}${tableName}_${sysId}`;
    const draft = await idbGet<CaseDraft>(IDB_STORES.CASE_DRAFTS, key);

    if (draft && draft.content) {
      const hoursSinceCreation = (Date.now() - draft.timestamp) / (1000 * 60 * 60);

      if (hoursSinceCreation < 12) {
        return { ...draft, content: await decrypt(draft.content) };
      } else {
        await this.clearCaseDraft(tableName, sysId);
        return null;
      }
    }

    return null;
  }

  /**
   * Clear case-level draft
   */
  static async clearCaseDraft(tableName: string, sysId: string): Promise<void> {
    const key = `${STORAGE_KEYS.CASE_DRAFT_PREFIX}${tableName}_${sysId}`;
    await idbDelete(IDB_STORES.CASE_DRAFTS, key);
  }

  /**
   * Cleanup all expired case drafts (call once on init)
   */
  static async cleanupExpiredDrafts(): Promise<void> {
    const entries = await idbGetAll<CaseDraft>(IDB_STORES.CASE_DRAFTS);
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
      log.debug(`Cleaned up ${cleaned} expired draft(s)`);
    }
  }

  /**
   * Clear all drafts (useful for cleanup)
   */
  static async clearAllDrafts(): Promise<void> {
    await idbClear(IDB_STORES.DRAFTS);
  }

  /**
   * Save sync field preference
   */
  static async saveSyncFieldPreference(fieldType: string): Promise<void> {
    await chrome.storage.local.set({
      [STORAGE_KEYS.SYNC_FIELD_PREFERENCE]: fieldType
    });
  }

  /**
   * Load sync field preference
   */
  static async loadSyncFieldPreference(): Promise<string | null> {
    const result = await chrome.storage.local.get(STORAGE_KEYS.SYNC_FIELD_PREFERENCE);
    return result[STORAGE_KEYS.SYNC_FIELD_PREFERENCE] || null;
  }

  /**
   * Save resize state (0=1x, 1=1.5x, 2=2x)
   */
  static async saveResizeState(state: number): Promise<void> {
    await chrome.storage.local.set({ [STORAGE_KEYS.RESIZE_STATE]: state });
  }

  /**
   * Load resize state
   */
  static async loadResizeState(): Promise<number> {
    const result = await chrome.storage.local.get(STORAGE_KEYS.RESIZE_STATE);
    return result[STORAGE_KEYS.RESIZE_STATE] || 0;
  }
}
