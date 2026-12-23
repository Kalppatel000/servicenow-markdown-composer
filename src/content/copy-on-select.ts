/**
 * Copy on Select
 *
 * Copies text to the clipboard as soon as it is selected with the mouse on a ServiceNow
 * page (in every frame — classic forms live in an iframe), and flashes a brief "Copied"
 * hint next to the pointer. Switched on/off by the `copyOnSelectEnabled` setting.
 *
 * Deliberately NOT triggered for:
 *  - the composer overlay (it has its own copy flows and an editor)
 *  - editable fields and password fields — selecting text there is normally the first step of
 *    editing (e.g. select a word, then paste a replacement), and an auto-copy would overwrite
 *    the clipboard and silently paste the selected text back. Read-only fields (case number,
 *    sys_id, …) do copy.
 *
 * Self-contained on purpose: it reads the two flags straight from storage and follows
 * chrome.storage changes, so it works in every frame and updates live from the popup.
 */

import { COMPOSER_OVERLAY_ID, COPY_ON_SELECT_CONFIG, STORAGE_KEYS } from '../shared/config';
import { GlobalSettings } from '../shared/types';
import { getDeepActiveElement } from './dom-utils';
import { createLogger } from '../shared/logger';

const log = createLogger('copy-on-select');

const PRIMARY_MOUSE_BUTTON = 0;

/** Copy only when the extension is on and the feature isn't switched off (missing = on). */
function isCopyOnSelectEnabled(settings: Partial<GlobalSettings> | undefined): boolean {
  return settings?.enabled !== false && settings?.copyOnSelectEnabled !== false;
}

/** Fields whose selection means "about to edit", plus password fields (never copied). */
function isEditableElement(element: Element | null): boolean {
  if (element instanceof HTMLInputElement) {
    return element.type === 'password' || !(element.readOnly || element.disabled);
  }
  if (element instanceof HTMLTextAreaElement) {
    return !(element.readOnly || element.disabled);
  }
  return element instanceof HTMLElement && element.isContentEditable;
}

function isInsideComposer(event: MouseEvent): boolean {
  return event.composedPath().some(node => node instanceof Element && node.id === COMPOSER_OVERLAY_ID);
}

/** The selected text — read-only inputs/textareas keep their selection outside window.getSelection(). */
function getSelectedText(active: Element | null): string {
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    const { selectionStart, selectionEnd } = active;
    if (selectionStart !== null && selectionEnd !== null && selectionStart !== selectionEnd) {
      return active.value.substring(selectionStart, selectionEnd);
    }
  }
  return window.getSelection()?.toString() ?? '';
}

async function writeToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error: unknown) {
    // Blocked or unfocused in this frame — fall back to copying the live selection
    log.warn('Clipboard write failed, trying fallback:', error instanceof Error ? error.message : 'unknown');
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}

/** The "Copied" hint. Lives in its own closed shadow root so page CSS can't touch it. */
class CopiedHint {
  private host: HTMLElement | null = null;
  private timer: number | null = null;

  show(x: number, y: number): void {
    const cfg = COPY_ON_SELECT_CONFIG;
    const left = Math.max(cfg.VIEWPORT_MARGIN, Math.min(x + cfg.TOAST_OFFSET_X, window.innerWidth - cfg.TOAST_WIDTH_ESTIMATE - cfg.VIEWPORT_MARGIN));
    const top = Math.max(cfg.VIEWPORT_MARGIN, Math.min(y + cfg.TOAST_OFFSET_Y, window.innerHeight - cfg.TOAST_HEIGHT_ESTIMATE - cfg.VIEWPORT_MARGIN));

    const host = this.host ?? this.createHost();
    host.style.left = `${left}px`;
    host.style.top = `${top}px`;

    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.hide(), cfg.TOAST_MS);
  }

  hide(): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.host?.remove();
    this.host = null;
  }

  private createHost(): HTMLElement {
    const host = document.createElement('div');
    host.id = COPY_ON_SELECT_CONFIG.TOAST_ID;
    host.style.cssText = 'position: fixed; z-index: 2147483647; pointer-events: none;';

    const shadow = host.attachShadow({ mode: 'closed' });
    const pill = document.createElement('div');
    pill.textContent = COPY_ON_SELECT_CONFIG.TOAST_TEXT;
    pill.style.cssText = [
      'background: #1f2328',
      'color: #ffffff',
      'font: 600 12px/1 system-ui, -apple-system, "Segoe UI", sans-serif',
      'padding: 7px 10px',
      'border-radius: 6px',
      'box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3)'
    ].join('; ');
    shadow.appendChild(pill);

    document.documentElement.appendChild(host);
    this.host = host;
    return host;
  }
}

/**
 * Start copy-on-select for this frame. Returns a function that stops it (page unload).
 */
export function initCopyOnSelect(): () => void {
  let enabled = false; // off until the stored settings have been read
  const hint = new CopiedHint();

  const applySettings = (settings: Partial<GlobalSettings> | undefined): void => {
    enabled = isCopyOnSelectEnabled(settings);
    if (!enabled) hint.hide();
  };

  try {
    chrome.storage.sync.get(STORAGE_KEYS.SETTINGS)
      .then(result => applySettings(result[STORAGE_KEYS.SETTINGS]))
      .catch((error: unknown) => log.warn('Copy on select: could not read settings:', error));
  } catch {
    // Extension context invalidated — stay off
  }

  const onStorageChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string): void => {
    if (area === 'sync' && changes[STORAGE_KEYS.SETTINGS]) {
      applySettings(changes[STORAGE_KEYS.SETTINGS].newValue);
    }
  };
  try {
    chrome.storage.onChanged.addListener(onStorageChanged);
  } catch {
    // Extension context invalidated — nothing to follow
  }

  const copySelection = async (x: number, y: number): Promise<void> => {
    const active = getDeepActiveElement();
    if (isEditableElement(active)) return;

    const text = getSelectedText(active);
    if (!text.trim()) return; // a plain click or a whitespace-only selection must not clear the clipboard

    if (await writeToClipboard(text)) hint.show(x, y);
  };

  const onMouseUp = (event: MouseEvent): void => {
    if (!enabled || event.button !== PRIMARY_MOUSE_BUTTON) return;
    if (isInsideComposer(event)) return;

    // Let the selection settle first (e.g. a click inside a selection collapses it on mouseup)
    const { clientX, clientY } = event;
    window.setTimeout(() => { void copySelection(clientX, clientY); }, 0);
  };

  // Capture + passive: sees the event even if the page stops it; never blocks or alters it
  document.addEventListener('mouseup', onMouseUp, { capture: true, passive: true });

  return () => {
    document.removeEventListener('mouseup', onMouseUp, { capture: true });
    try {
      chrome.storage.onChanged.removeListener(onStorageChanged);
    } catch {
      // Extension context invalidated
    }
    hint.hide();
  };
}
