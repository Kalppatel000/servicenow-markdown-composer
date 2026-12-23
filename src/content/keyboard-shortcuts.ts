/**
 * Keyboard Shortcuts Handler
 *
 * Handles keyboard shortcuts for formatting actions
 */

import { Shortcut } from '../shared/types';

export class KeyboardShortcuts {
  private shortcuts: Map<string, Shortcut> = new Map();
  private container: HTMLElement;
  private boundHandleKeyDown: (event: KeyboardEvent) => void;

  constructor(container: HTMLElement) {
    this.container = container;
    this.boundHandleKeyDown = this.handleKeyDown.bind(this);
    this.bindEvents();
  }

  /**
   * Register a keyboard shortcut
   */
  register(shortcut: Shortcut): void {
    const key = this.getKeyString(shortcut);
    this.shortcuts.set(key, shortcut);
  }

  /**
   * Register multiple shortcuts
   */
  registerMultiple(shortcuts: Shortcut[]): void {
    shortcuts.forEach(shortcut => this.register(shortcut));
  }

  /**
   * Bind keyboard event listeners
   */
  private bindEvents(): void {
    this.container.addEventListener('keydown', this.boundHandleKeyDown, true);
  }

  /**
   * Handle keydown event
   */
  private handleKeyDown(event: KeyboardEvent): void {
    const keyCombo = this.getKeyComboFromEvent(event);
    const shortcut = this.shortcuts.get(keyCombo);

    if (shortcut) {
      event.preventDefault();
      event.stopPropagation();
      shortcut.action();
    }
  }

  /**
   * Get key combination string from event
   */
  private getKeyComboFromEvent(event: KeyboardEvent): string {
    const parts: string[] = [];

    if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
    if (event.shiftKey) parts.push('Shift');
    if (event.altKey) parts.push('Alt');

    parts.push(event.key.toLowerCase());

    return parts.join('+');
  }

  /**
   * Get key string from shortcut object
   */
  private getKeyString(shortcut: Shortcut): string {
    const parts: string[] = [];

    if (shortcut.ctrl || shortcut.meta) parts.push('Ctrl');
    if (shortcut.shift) parts.push('Shift');
    if (shortcut.alt) parts.push('Alt');

    parts.push(shortcut.key.toLowerCase());

    return parts.join('+');
  }

  /**
   * Unregister a shortcut
   */
  unregister(key: string): void {
    this.shortcuts.delete(key);
  }

  /**
   * Clear all shortcuts
   */
  clearAll(): void {
    this.shortcuts.clear();
  }

  /**
   * Destroy and cleanup
   */
  destroy(): void {
    this.shortcuts.clear();
    this.container.removeEventListener('keydown', this.boundHandleKeyDown, true);
  }
}
