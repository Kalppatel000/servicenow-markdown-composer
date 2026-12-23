/**
 * DOM Manipulator
 *
 * Handles insertion of formatted markdown content into ServiceNow comment fields
 */

import { MarkdownConverter } from '../shared/markdown-converter';
import { createLogger } from '../shared/logger';

const log = createLogger('dom-manipulator');

export class ServiceNowDOMManipulator {
  /**
   * Insert markdown content into ServiceNow field
   */
  static insertIntoField(markdown: string, field: HTMLElement): void {
    // Resolve attachment: URLs to full URLs
    const resolvedMarkdown = this.resolveAttachmentUrls(markdown);

    // Convert markdown to HTML
    const html = MarkdownConverter.markdownToHtmlForExport(resolvedMarkdown);

    // Convert HTML links to ServiceNow wiki format to prevent URL modification
    const processedHtml = this.convertLinksToServiceNowFormat(html);

    // Wrap in [code][/code] tags for ServiceNow
    const wrapped = this.wrapInCodeTags(processedHtml);

    // Determine field type and insert
    if (field instanceof HTMLTextAreaElement) {
      this.insertIntoTextarea(field, wrapped);
    } else if (field.tagName === 'IFRAME') {
      this.insertIntoIframe(field as HTMLIFrameElement, wrapped);
    } else if (field.contentEditable === 'true') {
      this.insertIntoContentEditable(field, wrapped);
    } else if (field.tagName === 'NOW-RECORD-HTML-EDITOR') {
      // TinyMCE: insert raw HTML (not [code]-wrapped) directly into iframe body
      this.insertIntoTinyMCE(field, processedHtml);
    } else {
      log.error('Unsupported field type:', field.tagName);
      return;
    }

    // Trigger ServiceNow change events
    this.triggerChangeEvents(field);

    // Focus the field
    field.focus();
  }

  /**
   * Insert content into textarea element
   */
  private static insertIntoTextarea(textarea: HTMLTextAreaElement, content: string): void {
    const start = textarea.selectionStart || 0;
    const end = textarea.selectionEnd || 0;
    const value = textarea.value;

    // Insert content at cursor position
    const newValue = value.substring(0, start) + content + value.substring(end);

    // Use native setter to bypass CWF web component framework wrappers
    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype, 'value'
    )?.set;
    if (nativeSetter) {
      nativeSetter.call(textarea, newValue);
    } else {
      textarea.value = newValue;
    }

    // Position cursor after inserted content
    const newPos = start + content.length;
    textarea.selectionStart = newPos;
    textarea.selectionEnd = newPos;

    // Sync value to parent CWF web components (now-textarea, sn-record-input-connected)
    this.syncCWFParentValue(textarea, newValue);
  }

  /**
   * Insert content into iframe (rich text editor)
   */
  private static insertIntoIframe(iframe: HTMLIFrameElement, content: string): void {
    try {
      const doc = iframe.contentDocument || iframe.contentWindow?.document;
      if (!doc) {
        log.error('Cannot access iframe document');
        return;
      }

      const editable = doc.querySelector('[contenteditable="true"]');
      if (editable) {
        this.insertIntoContentEditable(editable as HTMLElement, content);
      } else {
        // Try body if no contenteditable found
        if (doc.body && doc.body.contentEditable === 'true') {
          this.insertIntoContentEditable(doc.body, content);
        }
      }
    } catch (error) {
      log.error('Error inserting into iframe:', error);
    }
  }

  /**
   * Insert content into contenteditable element
   */
  private static insertIntoContentEditable(element: HTMLElement, content: string): void {
    element.focus();

    try {
      const selection = window.getSelection();
      if (!selection) return;

      const range = selection.rangeCount > 0
        ? selection.getRangeAt(0)
        : document.createRange();

      // Delete existing selection
      range.deleteContents();

      // Create text node with content
      const node = document.createTextNode(content);
      range.insertNode(node);

      // Move cursor after inserted content
      range.setStartAfter(node);
      range.setEndAfter(node);
      selection.removeAllRanges();
      selection.addRange(range);
    } catch (error) {
      log.error('Error inserting into contenteditable:', error);
      // Fallback: replace entire content
      element.textContent = (element.textContent || '') + content;
    }
  }

  /**
   * Sync value to parent CWF web components through shadow DOM boundaries.
   * CWF components (now-textarea, sn-record-input-connected) maintain their own
   * reactive state. Setting the inner textarea's .value via native setter doesn't
   * notify the component, so we traverse up and set each host's value property.
   */
  private static syncCWFParentValue(element: HTMLElement, value: string): void {
    let node: Node = element;
    while (true) {
      const root = node.getRootNode();
      if (!(root instanceof ShadowRoot)) break;
      const host = root.host;
      if ('value' in host) {
        try { (host as any).value = value; } catch {}
      }
      node = host;
    }
  }

  /**
   * Resolve the TinyMCE iframe inside a now-record-html-editor shadow root.
   */
  private static resolveTinyMCEIframe(editor: HTMLElement): HTMLIFrameElement | null {
    const root = editor.shadowRoot;
    if (!root) return null;
    return root.querySelector('iframe.tox-edit-area__iframe') as HTMLIFrameElement | null;
  }

  /**
   * Insert content into a now-record-html-editor TinyMCE field.
   * Uses multiple strategies since content script access to shadow DOM / iframe
   * can be limited. The html param is raw HTML from MarkdownConverter (no [code] wrapper).
   */
  private static insertIntoTinyMCE(editor: HTMLElement, html: string): void {
    const wrapped = this.wrapInCodeTags(html);
    let inserted = false;

    // Strategy 1: Set the component's value attribute (CWF reactive system)
    try {
      editor.setAttribute('value', wrapped);
      log.debug('TinyMCE Strategy 1: setAttribute value');
      inserted = true;
    } catch (e) {
      log.debug('TinyMCE Strategy 1 failed:', e);
    }

    // Strategy 2: Set hidden textarea inside shadow root (same pattern as regular textareas)
    const root = editor.shadowRoot;
    if (root) {
      const textarea = root.querySelector('textarea') as HTMLTextAreaElement | null;
      if (textarea) {
        try {
          const nativeSetter = Object.getOwnPropertyDescriptor(
            HTMLTextAreaElement.prototype, 'value'
          )?.set;
          if (nativeSetter) {
            nativeSetter.call(textarea, wrapped);
          } else {
            textarea.value = wrapped;
          }
          textarea.dispatchEvent(new InputEvent('input', {
            bubbles: true, cancelable: false, composed: true, inputType: 'insertText'
          }));
          textarea.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
          log.debug('TinyMCE Strategy 2: hidden textarea set');
          inserted = true;
        } catch (e) {
          log.debug('TinyMCE Strategy 2 failed:', e);
        }
      } else {
        log.debug('TinyMCE: no hidden textarea found in shadow root');
      }

      // Strategy 3: Set iframe body for visual feedback
      const iframe = root.querySelector('iframe.tox-edit-area__iframe') as HTMLIFrameElement | null;
      if (iframe) {
        try {
          const doc = iframe.contentDocument || iframe.contentWindow?.document;
          if (doc?.body) {
            // Trusted content from MarkdownConverter (user's own markdown)
            doc.body.innerHTML = html;  // eslint-disable-line no-unsanitized/property
            doc.body.dispatchEvent(new Event('input', { bubbles: true }));
            log.debug('TinyMCE Strategy 3: iframe body set');
          }
        } catch (e) {
          log.debug('TinyMCE Strategy 3 (iframe) failed:', e);
        }
      }
    } else {
      log.debug('TinyMCE: shadowRoot not accessible');
    }

    // Trigger change events on the component itself
    this.triggerChangeEvents(editor);

    if (!inserted) {
      log.error('Failed to insert into TinyMCE editor - all strategies failed');
    }
  }

  /**
   * Trigger change events on ServiceNow field
   */
  private static triggerChangeEvents(element: HTMLElement): void {
    // Dispatch beforeinput and input as InputEvent for CWF web component compatibility.
    // CWF reactive frameworks expect InputEvent (not generic Event) and composed: true
    // to cross shadow DOM boundaries.
    try {
      element.dispatchEvent(new InputEvent('beforeinput', {
        bubbles: true, cancelable: true, composed: true, inputType: 'insertText'
      }));
    } catch { /* ignore */ }

    try {
      element.dispatchEvent(new InputEvent('input', {
        bubbles: true, cancelable: false, composed: true, inputType: 'insertText'
      }));
    } catch { /* ignore */ }

    // Standard change/blur/keyup events with composed: true for shadow DOM crossing
    for (const eventType of ['change', 'blur', 'keyup']) {
      try {
        element.dispatchEvent(new Event(eventType, {
          bubbles: true, cancelable: true, composed: true
        }));
      } catch { /* ignore */ }
    }

    // Trigger custom ServiceNow events
    try {
      element.dispatchEvent(new CustomEvent('sn-change', {
        bubbles: true, composed: true
      }));
    } catch { /* ignore */ }
  }

  /**
   * Resolve attachment: URLs to full ServiceNow URLs
   */
  private static resolveAttachmentUrls(markdown: string): string {
    const instanceUrl = window.location.origin;

    return markdown.replace(
      /!\[([^\]]*)\]\(attachment:([a-f0-9]+)\)/gi,
      (match, altText, sysId) => {
        return `![${altText}](${instanceUrl}/sys_attachment.do?sys_id=${sysId})`;
      }
    );
  }

  /**
   * Wrap HTML content in ServiceNow [code] tags
   */
  static wrapInCodeTags(html: string): string {
    return `[code]${html}[/code]`;
  }

  /**
   * Process links to prevent ServiceNow from stripping URL protocols
   * Handles URLs with or without protocol prefix
   */
  private static convertLinksToServiceNowFormat(html: string): string {
    return html.replace(
      /<a\s+([^>]*)href=["']([^"']+)["']([^>]*)>([^<]+)<\/a>/gi,
      (match, before, url, after, text) => {
        let processedUrl = url.trim();

        // Skip internal anchors and javascript:
        if (processedUrl.startsWith('#') || processedUrl.startsWith('javascript:')) {
          return match;
        }

        // Add https:// if no protocol specified
        if (!processedUrl.match(/^https?:\/\//i)) {
          processedUrl = 'https://' + processedUrl;
        }

        // Encode the colon after http/https to bypass ServiceNow's URL sanitizer
        // https://www.google.com -> https&#58;//www.google.com
        const encodedUrl = processedUrl.replace(/^(https?):/, '$1&#58;');
        return `<a ${before}href="${encodedUrl}"${after}>${text}</a>`;
      }
    );
  }

  /**
   * Get current value from field
   */
  static getFieldValue(field: HTMLElement): string {
    if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
      return field.value;
    } else if (field.contentEditable === 'true') {
      return field.textContent || '';
    } else if (field.tagName === 'NOW-RECORD-HTML-EDITOR') {
      // Try component's value attribute first (most reliable for CWF)
      const attrValue = field.getAttribute('value');
      if (attrValue) return attrValue;
      // Fallback: try iframe
      const iframe = this.resolveTinyMCEIframe(field);
      if (iframe) {
        try {
          const doc = iframe.contentDocument || iframe.contentWindow?.document;
          return doc?.body?.innerHTML || '';
        } catch { return ''; }
      }
    }

    return '';
  }

  /**
   * Check if field has content
   */
  static hasContent(field: HTMLElement): boolean {
    const value = this.getFieldValue(field);
    return value.trim().length > 0;
  }

  /**
   * Clear field content
   */
  static clearField(field: HTMLElement): void {
    if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
      // Use native setter for CWF web component compatibility
      const proto = field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (nativeSetter) {
        nativeSetter.call(field, '');
      } else {
        field.value = '';
      }
      // Sync empty value to parent CWF web components
      this.syncCWFParentValue(field, '');
    } else if (field.contentEditable === 'true') {
      field.textContent = '';
    } else if (field.tagName === 'NOW-RECORD-HTML-EDITOR') {
      // Clear component value attribute
      try { field.setAttribute('value', ''); } catch {}
      // Clear hidden textarea in shadow root
      const root = field.shadowRoot;
      if (root) {
        const textarea = root.querySelector('textarea') as HTMLTextAreaElement | null;
        if (textarea) {
          const nativeSetter = Object.getOwnPropertyDescriptor(
            HTMLTextAreaElement.prototype, 'value'
          )?.set;
          if (nativeSetter) { nativeSetter.call(textarea, ''); } else { textarea.value = ''; }
        }
        // Clear iframe body
        const iframe = root.querySelector('iframe.tox-edit-area__iframe') as HTMLIFrameElement | null;
        if (iframe) {
          try {
            const doc = iframe.contentDocument || iframe.contentWindow?.document;
            if (doc?.body) doc.body.textContent = '';
          } catch {}
        }
      }
    }

    this.triggerChangeEvents(field);
  }

}
