/**
 * Preview Component
 *
 * Renders live markdown preview with syntax highlighting
 */

import { MarkdownConverter } from '../shared/markdown-converter';
import { StateManager } from '../shared/state-manager';
import { AttachmentMetadata, MentionContext } from '../shared/types';
import { AttachmentResolver } from '../services/attachment-resolver';
import { EDITOR_CONFIG } from '../shared/config';
import { canSplitIntoBlocks, normalizeHorizontalRules, splitMarkdownBlocks } from './preview-blocks';
import { PreviewEdit, PreviewEditController, PreviewFormat } from './preview-editing';
import { PreviewTableControls } from './preview-tables';
import { createLogger } from '../shared/logger';

const log = createLogger('preview');

// Caption above the dimmed signature preview. Neutral wording: Classic appends it on Insert, CWF on Copy.
const SIGNATURE_PREVIEW_LABEL = 'Signature · added automatically';

/** Hooks that make the Preview editable; omit for a read-only Preview. */
export interface PreviewEditingOptions {
  /** Apply a change to the editor's markdown. Return false if the editor's text no longer matches. */
  onEdit: (edit: PreviewEdit) => boolean;
  /** An edit was rejected — rebuild the Preview from the editor. */
  onRejected: () => void;
  /** A table row/column was added or removed — rebuild the Preview from the editor to show it. */
  onStructureChanged: () => void;
}

export class PreviewComponent {
  private container: HTMLElement;
  private debounceTimer: number | null = null;
  private prismLoaded = false;
  private resolver: AttachmentResolver;
  private onImageResizeCallback?: (sysId: string, alt: string, width: number | null) => void;
  private documentListeners: Array<{ event: string; handler: EventListener }> = [];
  private editing: PreviewEditController | null = null;
  private tables: PreviewTableControls | null = null;

  constructor(
    container: HTMLElement,
    onImageResize?: (sysId: string, alt: string, width: number | null) => void,
    editingOptions?: PreviewEditingOptions
  ) {
    this.container = container;
    this.onImageResizeCallback = onImageResize;
    this.editing = editingOptions
      ? new PreviewEditController(
          container,
          editingOptions.onEdit,
          editingOptions.onRejected,
          editingOptions.onStructureChanged
        )
      : null;
    // Right-click / hover controls to add and remove table rows and columns
    this.tables = this.editing ? new PreviewTableControls(container, this.editing) : null;

    // Initialize attachment resolver
    const instanceUrl = window.location.origin;
    this.resolver = new AttachmentResolver(instanceUrl);
    MarkdownConverter.setAttachmentResolver(this.resolver);

    this.loadPrism();
  }

  /**
   * Load Prism.js for syntax highlighting
   */
  private async loadPrism(): Promise<void> {
    if (window.Prism) {
      this.prismLoaded = true;
      return;
    }

    try {
      // Load Prism CSS into shadow DOM (not document.head) to avoid leaking styles
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = chrome.runtime.getURL('lib/prism.css');
      const root = this.container.getRootNode();
      if (root instanceof ShadowRoot) {
        root.appendChild(css);
      } else {
        document.head.appendChild(css);
      }

      // Load Prism JS
      const script = document.createElement('script');
      script.src = chrome.runtime.getURL('lib/prism.min.js');

      await new Promise<void>((resolve, reject) => {
        script.onload = () => {
          this.prismLoaded = true;
          resolve();
        };
        script.onerror = reject;
        document.head.appendChild(script);
      });
    } catch (error) {
      log.warn('Prism.js loading failed:', error);
    }
  }

  /**
   * Update preview with debouncing
   *
   * @param signature Resolved signature markdown to show dimmed below the content
   *                  (a preview of what gets appended on insert/copy), or null for none.
   */
  update(markdown: string, signature: string | null = null): void {
    // Clear existing timer
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    // Set new timer
    this.debounceTimer = window.setTimeout(() => {
      this.render(markdown, signature);
    }, EDITOR_CONFIG.DEBOUNCE_DELAY);
  }

  /**
   * Render markdown immediately
   */
  render(markdown: string, signature: string | null = null): void {
    try {
      const html = this.renderBlocks(markdown) + this.buildSignatureHtml(signature);

      // Store scroll position
      const scrollTop = this.container.scrollTop;

      // Anything drawn over the old content (table menu / "+" handle) goes with it
      this.tables?.reset();

      // Update content
      this.container.innerHTML = html;

      // Restore scroll position
      this.container.scrollTop = scrollTop;

      // Apply syntax highlighting to code blocks
      this.highlightCodeBlocks();

      // Add resize functionality to images
      this.makeImagesResizable();

      // The blocks' offsets refer to exactly this markdown. Done last, so the editing layer's
      // snapshots include what highlighting and image wrapping added and don't mistake it for an edit.
      this.editing?.setSource(markdown);
      this.editing?.enhance();
    } catch (error) {
      log.error('Preview render failed:', error);
      this.container.innerHTML = '<p class="error">Failed to render preview</p>';
    }
  }

  /**
   * Render markdown as one wrapper per top-level block, each tagged with its source range
   * so an edit in the Preview can patch just that block's markdown. Falls back to a single
   * read-only render for documents that can't be split safely (e.g. reference-style links).
   */
  private renderBlocks(markdown: string): string {
    if (!canSplitIntoBlocks(markdown)) {
      return MarkdownConverter.markdownToHtml(normalizeHorizontalRules(markdown));
    }

    return splitMarkdownBlocks(markdown)
      .map(block => {
        const html = MarkdownConverter.markdownToHtml(normalizeHorizontalRules(block.text));
        return `<div class="preview-block" data-from="${block.from}" data-to="${block.to}">${html}</div>`;
      })
      .join('');
  }

  /**
   * Signature preview: rendered through the same converter as the content, in its own block
   * so it can be styled apart from the user's text. Empty string when there is none.
   */
  private buildSignatureHtml(signature: string | null): string {
    if (!signature) return '';
    // contenteditable="false": it isn't part of the document, so it can't be edited or synced as markdown
    return `<div class="preview-signature" contenteditable="false"><div class="preview-signature-label">${SIGNATURE_PREVIEW_LABEL}</div>${MarkdownConverter.markdownToHtml(signature)}</div>`;
  }

  /**
   * Show, change or remove the signature preview without re-rendering the content
   * (re-rendering would drop the caret while the user is typing in the Preview).
   */
  setSignature(signature: string | null): void {
    this.container.querySelector('.preview-signature')?.remove();
    const html = this.buildSignatureHtml(signature);
    if (html) this.container.insertAdjacentHTML('beforeend', html);
  }

  /** Apply a formatting command to the Preview selection. False if there's nothing to format here. */
  applyFormat(format: PreviewFormat): boolean {
    return this.editing?.applyFormat(format) ?? false;
  }

  setMentionContext(context: MentionContext | null): void {
    this.editing?.setMentionContext(context);
  }

  /** Where in the markdown the Preview caret is (just after its block), or null if it isn't in the text. */
  getInsertionOffset(): number | null {
    return this.editing?.getInsertionOffset() ?? null;
  }

  /** Close the @mention popup or the table right-click menu if one is open. Returns true if it closed one. */
  closeMentionPopup(): boolean {
    const menuClosed = this.tables?.closeMenu() ?? false;
    const popupClosed = this.editing?.closeMentionPopup() ?? false;
    return menuClosed || popupClosed;
  }

  /**
   * Apply syntax highlighting to code blocks using Prism.js
   */
  private highlightCodeBlocks(): void {
    if (!this.prismLoaded || !window.Prism) {
      return;
    }

    const codeBlocks = this.container.querySelectorAll('pre code');

    codeBlocks.forEach(block => {
      try {
        // Detect language from class name (e.g., language-javascript)
        const className = block.className;
        const match = className.match(/language-(\w+)/);

        if (match) {
          const lang = match[1];
          if (window.Prism.languages[lang]) {
            window.Prism.highlightElement(block);
          }
        } else {
          // Try auto-highlighting
          window.Prism.highlightElement(block);
        }
      } catch (error) {
        log.warn('Code block highlighting failed:', error);
      }
    });
  }

  /**
   * Make images resizable with Gmail-like interface
   */
  private makeImagesResizable(): void {
    const images = this.container.querySelectorAll('img');

    images.forEach((img, index) => {
      // Skip if already wrapped
      if (img.parentElement?.classList.contains('sn-image-wrapper')) {
        return;
      }

      // The signature preview isn't part of the editor text, so its images can't be resized back into it
      if (img.closest('.preview-signature')) {
        return;
      }

      // Create wrapper for positioning
      const wrapper = document.createElement('div');
      wrapper.className = `sn-image-wrapper`;
      wrapper.setAttribute('data-image-index', String(index));
      wrapper.style.cssText = `
        position: relative;
        display: inline-block;
        max-width: 100%;
        margin: 8px 0;
      `;

      // Wrap image
      img.parentNode?.insertBefore(wrapper, img);
      wrapper.appendChild(img);

      // Set default styles on image
      img.style.maxWidth = '100%';
      img.style.height = 'auto';
      img.style.display = 'block';

      // Create resize handle
      const handle = this.createResizeHandle();
      wrapper.appendChild(handle);

      // Create toolbar
      const toolbar = this.createImageToolbar(img, wrapper);
      wrapper.appendChild(toolbar);

      // Setup resize functionality
      this.setupImageResize(img, handle, wrapper);

      // Show/hide controls on hover
      wrapper.addEventListener('mouseenter', () => {
        toolbar.style.opacity = '1';
        handle.style.opacity = '1';
      });

      wrapper.addEventListener('mouseleave', () => {
        toolbar.style.opacity = '0';
        handle.style.opacity = '0';
      });
    });
  }

  /**
   * Create resize handle element
   */
  private createResizeHandle(): HTMLElement {
    const handle = document.createElement('div');
    handle.className = 'sn-image-resize-handle';
    handle.style.cssText = `
      position: absolute;
      width: 16px;
      height: 16px;
      background: #0969da;
      border: 2px solid white;
      bottom: -8px;
      right: -8px;
      cursor: nwse-resize;
      border-radius: 3px;
      box-shadow: 0 2px 8px rgba(0,0,0,0.15);
      opacity: 0;
      transition: opacity 0.2s ease;
      z-index: 101;
    `;
    return handle;
  }

  /**
   * Create image toolbar with action buttons
   */
  private createImageToolbar(img: HTMLImageElement, wrapper: HTMLElement): HTMLElement {
    const toolbar = document.createElement('div');
    toolbar.className = 'sn-image-toolbar';
    toolbar.style.cssText = `
      position: absolute;
      top: -44px;
      left: 0;
      display: flex;
      gap: 4px;
      background: #ffffff;
      border: 1px solid #d0d7de;
      border-radius: 6px;
      padding: 6px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.12);
      opacity: 0;
      transition: opacity 0.2s ease;
      z-index: 100;
    `;

    // Reset size button
    const resetBtn = this.createToolbarButton('⟲', 'Original Size', () => {
      img.style.width = '';
      img.style.height = '';
      img.removeAttribute('width');
      this.syncImageToEditor(img, wrapper, null);
    });
    toolbar.appendChild(resetBtn);

    // Small preset
    const smallBtn = this.createToolbarButton('S', 'Small (300px)', () => {
      img.style.width = '300px';
      img.style.height = 'auto';
      this.syncImageToEditor(img, wrapper, 300);
    });
    toolbar.appendChild(smallBtn);

    // Medium preset
    const mediumBtn = this.createToolbarButton('M', 'Medium (600px)', () => {
      img.style.width = '600px';
      img.style.height = 'auto';
      this.syncImageToEditor(img, wrapper, 600);
    });
    toolbar.appendChild(mediumBtn);

    return toolbar;
  }

  /**
   * Create toolbar button
   */
  private createToolbarButton(
    icon: string,
    title: string,
    onClick: () => void
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.textContent = icon;
    btn.title = title;
    btn.style.cssText = `
      padding: 6px 8px;
      border: 1px solid #d0d7de;
      background: #ffffff;
      cursor: pointer;
      border-radius: 4px;
      font-size: 13px;
      transition: all 0.15s ease;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      line-height: 1;
    `;

    btn.addEventListener('mouseenter', () => {
      btn.style.background = '#0969da';
      btn.style.color = 'white';
      btn.style.borderColor = '#0969da';
    });

    btn.addEventListener('mouseleave', () => {
      btn.style.background = '#ffffff';
      btn.style.color = 'inherit';
      btn.style.borderColor = '#d0d7de';
    });

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });

    return btn;
  }

  /**
   * Setup drag-to-resize functionality
   */
  private setupImageResize(
    img: HTMLImageElement,
    handle: HTMLElement,
    wrapper: HTMLElement
  ): void {
    let isResizing = false;
    let startX = 0;
    let startY = 0;
    let startWidth = 0;
    let startHeight = 0;
    let aspectRatio = 0;

    const doResize = (e: MouseEvent) => {
      if (!isResizing) return;

      const deltaX = e.clientX - startX;
      const deltaY = e.clientY - startY;

      // Use larger delta for smoother diagonal dragging
      const delta = Math.max(deltaX, deltaY);

      // Calculate new dimensions (maintain aspect ratio)
      const newWidth = Math.max(50, Math.min(startWidth + delta, this.container.offsetWidth));
      const newHeight = newWidth / aspectRatio;

      // Apply new size
      img.style.width = newWidth + 'px';
      img.style.height = newHeight + 'px';
    };

    const stopResize = () => {
      if (isResizing) {
        isResizing = false;
        handle.style.background = '#0969da';
        document.body.style.cursor = '';
        document.body.style.userSelect = '';

        // Sync to editor after resize completes
        this.syncImageToEditor(img, wrapper);
      }

      // Always remove document-level listeners when drag ends
      document.removeEventListener('mousemove', doResize);
      document.removeEventListener('mouseup', stopResize);
    };

    const startResize = (e: MouseEvent) => {
      isResizing = true;
      startX = e.clientX;
      startY = e.clientY;
      startWidth = img.offsetWidth;
      startHeight = img.offsetHeight;
      aspectRatio = startWidth / startHeight;

      handle.style.background = '#0969da';
      document.body.style.cursor = 'nwse-resize';
      document.body.style.userSelect = 'none';

      e.preventDefault();
      e.stopPropagation();

      // Add document-level listeners only during active drag
      document.addEventListener('mousemove', doResize);
      document.addEventListener('mouseup', stopResize);

      // Track for cleanup in case destroy() is called mid-drag
      this.documentListeners.push(
        { event: 'mousemove', handler: doResize as EventListener },
        { event: 'mouseup', handler: stopResize as EventListener }
      );
    };

    handle.addEventListener('mousedown', startResize);
  }

  /**
   * Sync image dimensions back to markdown editor
   */
  private syncImageToEditor(img: HTMLImageElement, wrapper: HTMLElement, explicitWidth?: number | null): void {
    // Get the image source (should contain attachment:sys_id)
    const src = img.getAttribute('src') || '';

    // Extract sys_id from ServiceNow URL
    const sysIdMatch = src.match(/sys_id=([a-f0-9]+)/);
    if (!sysIdMatch) return;

    const sysId = sysIdMatch[1];
    const alt = img.getAttribute('alt') || '';
    // Use explicit width if provided, null to remove width, otherwise fall back to rendered width
    const width = explicitWidth !== undefined ? explicitWidth : img.offsetWidth;

    // Find and update the image in the editor
    if (this.onImageResizeCallback) {
      this.onImageResizeCallback(sysId, alt, width);
    }
  }

  /**
   * Clear preview content
   */
  clear(): void {
    this.container.innerHTML = '<p class="placeholder">Preview will appear here...</p>';
    this.editing?.reset();
  }

  /**
   * Destroy component and cleanup
   */
  destroy(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    // Remove any document-level listeners (e.g., from an in-progress resize)
    for (const { event, handler } of this.documentListeners) {
      document.removeEventListener(event, handler);
    }
    this.documentListeners = [];

    this.tables?.destroy();
    this.tables = null;
    this.editing?.destroy();
    this.editing = null;

    this.container.innerHTML = '';
  }

  /**
   * Get container element
   */
  getContainer(): HTMLElement {
    return this.container;
  }

  /**
   * Add attachment metadata to resolver for preview
   */
  addAttachment(metadata: AttachmentMetadata): void {
    this.resolver.addAttachment(metadata);
  }

  /**
   * Load attachments from storage for a specific field
   */
  async loadAttachments(fieldId: string): Promise<void> {
    const attachments = await StateManager.loadAttachmentMetadata(fieldId);
    attachments.forEach(att => this.resolver.addAttachment(att));
  }
}
