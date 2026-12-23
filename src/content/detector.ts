/**
 * ServiceNow Page and Comment Field Detector
 *
 * Detects ServiceNow pages and locates comment fields for markdown composer injection
 */

import { SELECTORS } from '../shared/config';
import { querySelectorAllDeep } from './dom-utils';
import { createLogger } from '../shared/logger';

const log = createLogger('detector');

export class ServiceNowDetector {
  private processedFields: WeakSet<HTMLElement> = new WeakSet();
  private observer: MutationObserver | null = null;
  private debounceTimer: number | null = null;

  /**
   * Detect if current page is a ServiceNow instance
   */
  detectPage(): boolean {
    // Check URL
    const hostname = window.location.hostname;
    if (!hostname.includes('service-now.com') && !hostname.includes('servicenow.com') && !hostname.includes('servicenowcloud.com')) {
      return false;
    }

    // For support.servicenow.com and other official ServiceNow domains, trust the URL
    if (hostname === 'support.servicenow.com' || hostname.includes('support.servicenow.com')) {
      log.debug('Detected ServiceNow support site');
      return true;
    }

    // For other ServiceNow pages, check for indicators
    const indicators = [
      document.querySelector('.sn-widget'),
      document.querySelector('#sysparm_domain'),
      (window as any).NOW !== undefined,
      document.querySelector('.form-container'),
      document.querySelector('.sn-form-stream-input-area'),
      document.querySelector('#multiple-input-journal-entry'),
      document.querySelector('[class*="sn-"]'), // Any element with sn- class
      document.querySelector('textarea[data-stream-text-input]')
    ];

    const hasIndicator = indicators.some(indicator => indicator);

    if (hasIndicator) {
      log.debug('Detected ServiceNow page via indicators');
    }

    return hasIndicator;
  }

  /**
   * Find all comment fields on the current page
   */
  findCommentFields(): HTMLElement[] {
    const fields: HTMLElement[] = [];
    const selectors = [...SELECTORS.COMMENT_FIELDS];

    for (const selector of selectors) {
      try {
        // Search both light DOM and shadow roots for CWF support
        const elements = querySelectorAllDeep(selector);
        elements.forEach(element => {
          if (this.isValidCommentField(element) && !this.processedFields.has(element)) {
            fields.push(element);
            this.processedFields.add(element);
          }
        });
      } catch (error) {
        log.warn(`Invalid selector: ${selector}`, error);
      }
    }

    return fields;
  }

  /**
   * Validate if element is a valid comment field
   */
  private isValidCommentField(element: HTMLElement): boolean {
    // Must be visible - use getBoundingClientRect for shadow DOM compatibility
    // (offsetParent returns null for elements inside shadow roots even when visible)
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      return false;
    }

    // Must be a textarea, contenteditable, or TinyMCE HTML editor
    if (element.tagName === 'TEXTAREA') {
      return !element.hasAttribute('disabled') && !element.hasAttribute('readonly');
    }

    if (element.contentEditable === 'true') {
      return true;
    }

    // CWF TinyMCE HTML editor (Case Task activity stream)
    if (element.tagName === 'NOW-RECORD-HTML-EDITOR') {
      return !element.hasAttribute('disabled');
    }

    return false;
  }

  /**
   * Observe DOM changes for dynamically added comment fields (SPA navigation)
   */
  observePageChanges(callback: (fields: HTMLElement[]) => void): void {
    if (this.observer) {
      this.observer.disconnect();
    }

    this.observer = new MutationObserver((mutations) => {
      // Check if any nodes were added
      const hasAddedNodes = mutations.some(mutation => mutation.addedNodes.length > 0);

      if (hasAddedNodes) {
        // Debounce to avoid excessive processing
        if (this.debounceTimer) {
          clearTimeout(this.debounceTimer);
        }

        this.debounceTimer = window.setTimeout(() => {
          this.debounceTimer = null;
          const newFields = this.findCommentFields();
          if (newFields.length > 0) {
            callback(newFields);
          }
        }, 500);
      }
    });

    this.observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  /**
   * Stop observing DOM changes
   */
  stopObserving(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }

  /**
   * Reset processed fields tracking
   */
  reset(): void {
    this.processedFields = new WeakSet();
    this.stopObserving();
  }

  /**
   * Check if field has already been processed
   */
  isFieldProcessed(field: HTMLElement): boolean {
    return this.processedFields.has(field);
  }

  /**
   * Mark field as processed
   */
  markFieldProcessed(field: HTMLElement): void {
    this.processedFields.add(field);
  }
}
