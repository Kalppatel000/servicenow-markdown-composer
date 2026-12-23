/**
 * Markdown Composer
 *
 * Main orchestrator that coordinates all components
 */

import { UIInjector } from './injector';
import { EditorComponent } from './editor';
import { PreviewComponent } from './preview';
import { Toolbar } from './toolbar';
import { KeyboardShortcuts } from './keyboard-shortcuts';
import { ServiceNowDOMManipulator } from './dom-manipulator';
import { querySelectorDeep } from './dom-utils';
import { ServiceNowContextDetector } from './servicenow-context';
import { StateManager } from '../shared/state-manager';
import { MarkdownConverter } from '../shared/markdown-converter';
import { FormatStripper } from '../shared/format-stripper';
import { ImageUploadManager } from '../services/image-upload-manager';
import { UPLOAD_CONFIG, EDITOR_CONFIG, CUSTOMER_FACING_FIELD_TYPES, SIGNATURE_PREVIEW_MIN_LINES } from '../shared/config';
import { TemplateManager } from './template-manager';
import { Shortcut, GlobalSettings, Template, TemplateVariable, MentionContext, ServiceNowUserInfo, ServiceNowContext } from '../shared/types';
import { DEFAULT_SETTINGS, TEMPLATE_CONFIG, STORAGE_KEYS, CLAUDE_CHAT_ENABLED } from '../shared/config';
import { MARKDOWN_FORMAT_PROMPT } from '../shared/claude-prompts';
import { openSearchPanel } from '@codemirror/search';
import { clearMentionCache, fetchCaseContextUsers, createMentionCompletionSource, getCaseContactName } from './mention-source';
import { greetingSuggestion, buildGreetingLine } from './greeting-suggestion';
import { PREVIEW_FORMAT_BY_TOOLBAR, PreviewFormat } from './preview-editing';
import { normalizeHorizontalRules } from './preview-blocks';
import { attachKBArticlesFromContent, clearKBCache, createKBCompletionSource, kbPasteCompletionTrigger, kbAudienceCache } from './kb-link-source';
import { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { autocompletion, Completion } from '@codemirror/autocomplete';
import { trackEvent, countNonBlankLines } from '../shared/analytics';
import { createSpellCheckExtension, toggleSpellCheckExtension } from './spellcheck-extension';
import { ClaudeChatComponent } from './claude-chat';
import { TabCaptureComponent } from './tab-capture';
import { ContextPanelComponent } from './context-panel';
import { redactPII, unredactPII } from '../shared/pii-redactor';
import { escapeHtml } from '../shared/html-sanitizer';
import { createLogger } from '../shared/logger';

const log = createLogger('composer');

// Strip a leading ```[language] ... ``` wrapper that Claude sometimes adds.
// Handles ```markdown, ```md, or bare ``` fences.
function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```[a-zA-Z]*\n([\s\S]*)\n```$/);
  return match ? match[1] : text;
}

export class MarkdownComposer {
  private injector: UIInjector;
  private editor: EditorComponent | null = null;
  private preview: PreviewComponent | null = null;
  private toolbar: Toolbar | null = null;
  private shortcuts: KeyboardShortcuts | null = null;
  private targetField: HTMLElement;
  private fieldId: string;
  private shadowRoot: ShadowRoot | null = null;
  private modal: HTMLElement | null = null;
  private syncFieldSelector: HTMLSelectElement | null = null;

  // Signature settings
  private signatureSettings: { enabled: boolean; text: string } = {
    enabled: DEFAULT_SETTINGS.signatureEnabled,
    text: DEFAULT_SETTINGS.signatureText
  };

  // Current user info (fetched once on open)
  private currentUserInfo: ServiceNowUserInfo | null = null;

  // Theme state
  private isDarkMode = false;

  // Template manager
  private templateManager: TemplateManager;
  private currentEditingTemplateId: string | null = null;
  private pendingTemplateInsert: Template | null = null;

  // Auto-save draft state
  private autoSaveInterval: number | null = null;
  private lastSavedContent: string = '';
  private caseContext: ServiceNowContext | null = null;

  // Resize state: 0 = 1x, 1 = 1.5x, 2 = 2x
  private resizeState: number = 0;

  // Guard flag to prevent async operations after close
  private isClosed = false;

  // Analytics: timestamp when composer was opened (for session duration)
  private openedAt: number = 0;


  // Toolbar mode: copy-only composer opened from CWF Canvas Toolbar (no target field)
  private toolbarMode = false;

  // Claude Chat component
  private claudeChat: ClaudeChatComponent | null = null;

  // PII reverse-map stored when "Ask Claude" is clicked; consumed by "Paste from Claude"
  private pendingClaudePiiMap: Record<string, string> = {};

  // Tab Capture component
  private tabCapture: TabCaptureComponent | null = null;

  // Context Panel component (Classic mode only)
  private contextPanel: ContextPanelComponent | null = null;

  // Fires once, on the user's first real edit, to auto-switch off the default Context tab
  private hasAutoSwitchedToPreview = false;

  // True once field import + draft restore have finished, so the greeting suggestion
  // can't flash up and then vanish when a restored draft lands
  private greetingReady = false;

  // Which pane the user last focused — toolbar buttons and shortcuts act on it
  private activeSurface: 'editor' | 'preview' = 'editor';

  // Kept so the Preview's @mention popup suggests the same people as the editor
  private mentionContext: MentionContext | null = null;

  // Analytics: events that should count once per composer session, and how often the Preview was edited
  private trackedOnce = new Set<string>();
  private previewEditCount = 0;


  // In-memory drafts per field type (preserved across sync switches until insert/close)
  private fieldDrafts = new Map<string, string>();
  private currentSyncFieldType: string = '';

  // Field selectors for sync dropdown
  private static readonly FIELD_SELECTORS: Record<string, string[]> = {
    comments: [
      '#activity-stream-comments-textarea',
      'textarea[data-stream-text-input="comments"]',
      'textarea[aria-label*="Additional comments" i]',
      'textarea.now-textarea-field[name="comments"]',
      // Case Task
      '#sn_customerservice_task\\.comments',
      'textarea[name="sn_customerservice_task.comments"]',
      // CWF TinyMCE HTML editor
      'now-record-html-editor[name="comments"]'
    ],
    work_notes: [
      '#activity-stream-work_notes-textarea',
      'textarea[data-stream-text-input="work_notes"]',
      'textarea[aria-label="Work notes"]',
      'textarea.now-textarea-field[name="work_notes"]',
      // Case Task
      '#sn_customerservice_task\\.work_notes',
      'textarea[name="sn_customerservice_task.work_notes"]',
      // CWF TinyMCE HTML editor
      'now-record-html-editor[name="work_notes"]'
    ],
    resolution_notes: [
      '#sn_customerservice_case\\.close_notes',
      'textarea[name="sn_customerservice_case.close_notes"]',
      'textarea[aria-label*="Resolution notes" i]',
      'textarea.now-textarea-field[name="close_notes"]',
      // Case Task
      '#sn_customerservice_task\\.close_notes',
      'textarea[name="sn_customerservice_task.close_notes"]'
    ]
  };

  constructor(targetField: HTMLElement, options?: { toolbarMode?: boolean }) {
    this.targetField = targetField;
    this.fieldId = StateManager.generateFieldId(targetField);
    this.toolbarMode = options?.toolbarMode ?? false;
    this.injector = new UIInjector();
    this.templateManager = new TemplateManager();
  }

  /**
   * Find a ServiceNow field by type using FIELD_SELECTORS with shadow DOM support.
   */
  private findField(fieldType: string): HTMLElement | null {
    const selectors = MarkdownComposer.FIELD_SELECTORS[fieldType];
    if (!selectors) return null;
    for (const selector of selectors) {
      const el = querySelectorDeep(selector);
      if (el) return el;
    }
    return null;
  }

  /**
   * Open the composer
   */
  async open(): Promise<void> {
    trackEvent('composer_open');
    this.openedAt = Date.now();

    // Ask the page-bridge to save the currently focused element (traverses closed shadow roots)
    document.dispatchEvent(new CustomEvent('sn-composer:save-focus'));

    // Ensure markdown converter is initialized
    await MarkdownConverter.initialize();

    // Inject UI
    const { shadowRoot, modal } = this.injector.inject();
    this.shadowRoot = shadowRoot;
    this.modal = modal;

    // Get containers
    const toolbarContainer = modal.querySelector('.composer-toolbar') as HTMLElement;
    const editorContainer = modal.querySelector('.editor-container') as HTMLElement;
    const previewContainer = modal.querySelector('.preview-content') as HTMLElement;

    // Fetch current user info in background (needed for the signature at insert time and in the preview)
    ServiceNowContextDetector.getCurrentUser().then(info => {
      if (!this.isClosed) {
        this.currentUserInfo = info;
        // Signature placeholders ({{user_name}} etc.) can now resolve to real values
        this.refreshSignaturePreview();
      }
    });

    // Build additional editor extensions (e.g., @mention autocomplete)
    const additionalExtensions: Extension[] = [];
    const snContext = ServiceNowContextDetector.detectContext();
    const csrfToken = ServiceNowContextDetector.getCsrfToken();

    if (snContext && csrfToken) {
      const mentionContext: MentionContext = {
        tableName: snContext.tableName,
        sysId: snContext.sysId,
        csrfToken
      };
      this.mentionContext = mentionContext;
      // Combined autocomplete: @mentions + KB auto-link in a single CM6 extension
      // (CM6 only allows one autocompletion() instance per editor state)
      additionalExtensions.push(autocompletion({
        override: [
          createMentionCompletionSource(mentionContext),
          createKBCompletionSource(csrfToken, snContext)
        ],
        activateOnTypingDelay: 50,
        icons: false,
        selectOnOpen: false,
        addToOptions: [
          {
            // Render initials avatar for @mention completions only
            render: (completion: Completion) => {
              if (completion.type !== 'mention') return null;
              const span = document.createElement('span');
              span.className = 'cm-mention-avatar';
              const parts = completion.label.split(' ');
              const initials = parts.length >= 2
                ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
                : completion.label.substring(0, 2).toUpperCase();
              span.textContent = initials;
              return span;
            },
            position: 20
          },
          {
            // Render coloured audience badge for KB completions.
            // Looks up audience from kbAudienceCache (keyed by KB number)
            // rather than relying on a custom property on the Completion object.
            render: (completion: Completion) => {
              if (completion.type !== 'kb') return null;
              const kbNumber = completion.label.split(' ')[0]; // "KB2587444"
              const audience = kbAudienceCache.get(kbNumber) || '';
              if (!audience) return null;
              const span = document.createElement('span');
              span.textContent = audience;
              const a = audience.toLowerCase();
              const [color, bg] = a === 'internal'
                ? ['#dc2626', '#fee2e2']
                : a.includes('customer')
                  ? ['#d97706', '#fef3c7']
                  : a === 'public'
                    ? ['#16a34a', '#dcfce7']
                    : ['#6b7280', '#e5e7eb'];
              span.style.cssText = `color:${color};background:${bg};border-radius:3px;padding:1px 6px;font-size:11px;margin-left:8px;flex-shrink:0;`;
              return span;
            },
            position: 60
          }
        ]
      }));
      additionalExtensions.push(kbPasteCompletionTrigger());
      // Gmail-style "Hi @[Contact]," ghost text, Tab to accept. Classic mode only — never CWF.
      if (!this.toolbarMode) {
        additionalExtensions.push(greetingSuggestion(() => trackEvent('greeting_accepted')));
      }
      // Pre-fetch case-context users (watchlist, assigned_to, etc.) in background.
      // This also resolves the case contact, so re-evaluate the greeting once it lands.
      fetchCaseContextUsers(mentionContext).then(() => this.refreshGreeting());
      log.debug('Mention + KB auto-link autocomplete enabled');
    } else {
      log.debug('Mention autocomplete disabled (missing context or CSRF token)');
    }

    // Add paste image handler
    additionalExtensions.push(this.createPasteImageExtension());

    // Add spell check extension (load setting to determine initial state)
    const settings = await StateManager.loadSettings();
    additionalExtensions.push(createSpellCheckExtension(settings.spellCheckEnabled !== false));
    log.debug(`Spell check ${settings.spellCheckEnabled !== false ? 'enabled' : 'disabled'}`);

    // Initialize components
    this.editor = new EditorComponent(editorContainer, (markdown, origin) => {
      if (origin === 'preview') {
        // The change came from editing the Preview itself: leave its content (and the caret)
        // alone and only refresh the signature preview, which depends on the new content
        this.preview?.setSignature(this.getSignatureForPreview(markdown));
        return;
      }
      this.updatePreview(markdown);
    }, additionalExtensions, () => {
      // First real keystroke (not a draft restore/template/programmatic setContent) —
      // switch off the default Context tab once, then leave tab choice to the user.
      if (this.toolbarMode || this.hasAutoSwitchedToPreview) return;
      this.hasAutoSwitchedToPreview = true;
      this.activateTab('preview');
    });

    this.preview = new PreviewComponent(
      previewContainer,
      (sysId: string, alt: string, width: number | null) => {
        // Callback when image is resized
        if (this.editor) {
          this.editor.updateImageWidth(sysId, alt, width);
        }
      },
      {
        // Editing text in the Preview patches the matching block in the editor's markdown
        onEdit: edit => {
          const applied = this.editor?.replaceFromPreview(edit.from, edit.to, edit.expected, edit.insert) ?? false;
          if (applied) {
            this.previewEditCount++;
            this.trackOnce('preview_edit');
          }
          return applied;
        },
        onRejected: () => {
          trackEvent('preview_edit_rejected'); // health signal: the editor had moved on under a Preview edit
          this.refreshPreviewFromEditor();
        },
        // A table row/column was added or removed: redraw the Preview from the editor to show it
        onStructureChanged: () => this.refreshPreviewFromEditor()
      }
    );
    this.preview.setMentionContext(this.mentionContext);

    // Track which pane has focus so the toolbar and shortcuts act on it
    editorContainer.addEventListener('focusin', () => { this.activeSurface = 'editor'; });
    previewContainer.addEventListener('focusin', () => { this.activeSurface = 'preview'; });

    this.toolbar = new Toolbar(toolbarContainer, (action, data) => {
      this.handleFormatAction(action, data);
    });
    this.toolbar.render();

    // Initialize keyboard shortcuts
    this.shortcuts = new KeyboardShortcuts(modal);
    this.registerShortcuts();

    // Setup action buttons
    this.setupActionButtons();

    // Load settings in parallel (all independent chrome.storage reads)
    await Promise.all([
      this.loadThemePreference(),
      this.toolbarMode ? Promise.resolve() : this.setupFieldSyncSelector(),
      this.setupSignatureSettings(),
      this.setupClaudePromptSettings(),
      this.setupTemplates(),
      this.restoreResizeState()
    ]);

    // Wire settings modal tabs and shared save/reset (must run after above populates values)
    this.setupSettingsModal();

    // Wait for editor to be fully initialized, then import existing field content
    await this.editor.waitForInit();
    this.importFieldContent();

    // In toolbar mode, setup copy-only UI (hide insert buttons, show copy button)
    if (this.toolbarMode) {
      this.setupToolbarModeUI();
    }

    // Enable drag-to-move on the toolbar header
    this.setupDragBehavior();

    // Sync scrolling between Write and Preview panes
    this.setupScrollSync();

    // Initialize Claude Chat in the right pane
    this.setupClaudeChat();

    // Initialize Tab Capture in the right pane
    this.setupTabCapture();

    // Initialize Context Panel in the right pane (Classic mode only)
    this.setupContextPanel();

    // Setup tab switching between Preview, Context, Claude Chat, and Tabs
    this.setupRightPaneTabs();

    // Store case context and restore draft if available (non-blocking to avoid delay)
    this.caseContext = snContext || null;
    this.restoreDraft().then(() => {
      if (!this.isClosed) {
        this.startAutoSave();
      }
      // Field import and draft restore are done — now it's safe to offer the greeting
      this.greetingReady = true;
      this.refreshGreeting();
    });

    // Fetch Context Panel data once per session (Classic mode only)
    if (!this.toolbarMode && this.caseContext) {
      const contextCsrfToken = ServiceNowContextDetector.getCsrfToken();
      if (contextCsrfToken) {
        this.contextPanel?.load(this.caseContext, contextCsrfToken);
      }
    }

    // Load attachments for preview
    if (this.preview) {
      await this.preview.loadAttachments(this.fieldId);
    }

    // Focus editor
    this.editor.focus();
  }

  /**
   * Handle formatting action from toolbar
   */
  private handleFormatAction(action: string, data: string | File): void {
    if (!this.editor) return;

    // The Write pane's cursor is wherever it was last left — often the very top. When the Preview
    // is the active pane, move that cursor to the Preview caret first, so whatever the Write pane
    // ends up inserting (tables, images, templates…) lands where the user is working.
    if (this.activeSurface === 'preview' && action !== 'resize') {
      const offset = this.preview?.getInsertionOffset();
      if (offset !== null && offset !== undefined) this.editor.setSelection(offset, offset);
    }

    // Handle resize action
    if (action === 'resize') {
      this.cycleResize();
      return;
    }

    // Handle find action separately
    if (action === 'find') {
      this.openFindPanel();
      return;
    }

    // Handle image upload separately
    if (action === 'upload' && data instanceof File) {
      this.handleImageUpload(data);
      return;
    }

    // Handle templates panel toggle
    if (action === 'templates-show') {
      this.showTemplatesPanel();
      return;
    }

    // When the Preview is the active pane, format its selection. Anything it can't do
    // (code block, table, hr…) falls through to the Write pane as before.
    if (this.activeSurface === 'preview' && typeof data === 'string') {
      const format = PREVIEW_FORMAT_BY_TOOLBAR[`${action}|${data}`];
      if (format && this.applyPreviewFormat(format)) return;
    }

    // Handle string-based markdown actions
    if (typeof data !== 'string') return;

    switch (action) {
      case 'wrap':
        const [prefix, suffix] = this.splitMarkdown(data);
        this.editor.wrapSelection(prefix, suffix);
        break;

      case 'prefix':
        const selection = this.editor.getSelection();
        this.editor.insertText(data, selection.from, selection.from);
        break;

      case 'list':
        this.insertListItem(data);
        break;

      case 'template':
        this.insertTemplate(data);
        break;

      case 'block':
        this.insertBlock(data);
        break;
    }
  }

  /**
   * Cycle composer modal through 3 sizes: 1x → 1.5x → 2x → 1x
   */
  private cycleResize(): void {
    if (!this.modal || !this.shadowRoot) return;

    this.resizeState = (this.resizeState + 1) % 3;
    this.applyResizeState();

    const sizeLabels = ['1x', '1.5x', '2x'];
    trackEvent('resize', { size: sizeLabels[this.resizeState] });

    // Persist preference
    StateManager.saveResizeState(this.resizeState);
  }

  /**
   * Apply the current resize state to the modal and button
   */
  private applyResizeState(): void {
    if (!this.modal || !this.shadowRoot) return;

    const sizes = [
      { width: '80%', height: '70%', maxWidth: '1200px', maxHeight: '800px' },
      { width: '90%', height: '82%', maxWidth: '1600px', maxHeight: '1000px' },
      { width: '96%', height: '94%', maxWidth: '4000px', maxHeight: '3000px' },
    ];
    const tooltips = ['Expand composer (1.5x)', 'Expand composer (2x)', 'Reset composer size (1x)'];
    const labels = ['1x', '1.5x', '2x'];

    const size = sizes[this.resizeState];
    this.modal.style.width = size.width;
    this.modal.style.height = size.height;
    this.modal.style.maxWidth = size.maxWidth;
    this.modal.style.maxHeight = size.maxHeight;

    const resizeBtn = this.shadowRoot.querySelector('[data-button-id="resize"]') as HTMLElement;
    if (resizeBtn) {
      resizeBtn.title = tooltips[this.resizeState];
      resizeBtn.textContent = `⛶ ${labels[this.resizeState]}`;
    }
  }

  /**
   * Restore saved resize state from storage
   */
  private async restoreResizeState(): Promise<void> {
    const saved = await StateManager.loadResizeState();
    if (saved > 0) {
      this.resizeState = saved;
      this.applyResizeState();
    }
  }

  /**
   * Handle image upload
   */
  private async handleImageUpload(file: File): Promise<void> {
    if (!this.editor) return;

    // Validate file type
    if (!UPLOAD_CONFIG.ALLOWED_TYPES.includes(file.type)) {
      alert(`Unsupported file type: ${file.type}`);
      return;
    }

    // Validate file size
    if (file.size > UPLOAD_CONFIG.MAX_FILE_SIZE) {
      const maxSizeMB = Math.round(UPLOAD_CONFIG.MAX_FILE_SIZE / (1024 * 1024));
      alert(`File too large. Maximum size is ${maxSizeMB}MB`);
      return;
    }

    // Insert loading indicator
    const selection = this.editor.getSelection();
    const loadingText = `![Uploading ${file.name}...](uploading)`;
    this.editor.insertText(loadingText, selection.from, selection.to);
    const loadingStart = selection.from;
    const loadingEnd = selection.from + loadingText.length;

    try {
      // Detect ServiceNow context
      const context = ServiceNowContextDetector.detectContext();
      if (!context) {
        throw new Error('Cannot detect ServiceNow record. Please save the record first.');
      }

      // Upload image
      const manager = new ImageUploadManager();
      const attachment = await manager.upload(file, context.tableName, context.sysId);

      // Replace loading text with image tag
      const imageMarkdown = `<img src="attachment:${attachment.sysId}" alt="${file.name}">`;
      this.editor.insertText(imageMarkdown, loadingStart, loadingEnd);

      // Store metadata
      await StateManager.saveAttachmentMetadata(this.fieldId, attachment);

      // Add to preview resolver
      if (this.preview) {
        this.preview.addAttachment(attachment);
      }

      log.debug('Image uploaded successfully:', attachment);
      trackEvent('image_upload');
    } catch (error) {
      log.error('Upload failed:', error);
      trackEvent('error_occurred', { error_type: 'image_upload', context: error instanceof Error ? error.message : 'unknown' });

      // Remove loading text
      this.editor.insertText('', loadingStart, loadingEnd);

      // Show error to user
      const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
      alert(`Upload failed: ${errorMessage}`);
    }
  }

  /**
   * Create a CodeMirror extension that intercepts paste events containing images
   */
  private createPasteImageExtension(): Extension {
    return EditorView.domEventHandlers({
      paste: (event: ClipboardEvent, view: EditorView) => {
        const clipboardData = event.clipboardData;
        if (!clipboardData) return false;

        // Strip [code]/[/code] wrapper from pasted text (e.g., re-pasting esc-copy output)
        const text = clipboardData.getData('text/plain');
        if (text) {
          const codeMatch = text.match(/^\[code\]([\s\S]*)\[\/code\]$/);
          if (codeMatch) {
            event.preventDefault();
            const stripped = codeMatch[1];
            const cursor = view.state.selection.main.head;
            view.dispatch({
              changes: { from: cursor, insert: stripped }
            });
            return true;
          }
        }

        const items = Array.from(clipboardData.items);
        const imageItem = items.find(item => item.type.startsWith('image/'));
        if (!imageItem) return false;

        const file = imageItem.getAsFile();
        if (!file) return false;

        event.preventDefault();
        this.handleImageUpload(file);
        return true;
      }
    });
  }

  /**
   * Split markdown into prefix and suffix (for wrap action)
   */
  private splitMarkdown(markdown: string): [string, string] {
    for (const placeholder of ['text', 'code']) {
      const index = markdown.indexOf(placeholder);
      if (index !== -1) {
        return [
          markdown.substring(0, index),
          markdown.substring(index + placeholder.length)
        ];
      }
    }

    // Default: split in half
    const mid = Math.floor(markdown.length / 2);
    return [markdown.substring(0, mid), markdown.substring(mid)];
  }

  /**
   * Insert list item
   */
  private insertListItem(marker: string): void {
    if (!this.editor) return;

    const selection = this.editor.getSelection();
    const content = this.editor.getContent();

    // Expand selection to cover full lines
    const lineStart = content.lastIndexOf('\n', selection.from - 1) + 1;
    const lineEnd = content.indexOf('\n', selection.to);
    const actualEnd = lineEnd === -1 ? content.length : lineEnd;

    const selectedText = content.substring(lineStart, actualEnd);
    const lines = selectedText.split('\n');

    const isOrdered = /^\d+\.\s/.test(marker);
    let counter = 1;

    const formatted = lines.map(line => {
      if (line.trim() === '') return line;
      const prefix = isOrdered ? `${counter++}. ` : marker;
      return prefix + line;
    }).join('\n');

    this.editor.insertText(formatted, lineStart, actualEnd);
  }

  /**
   * Insert template (like [text](url))
   */
  private insertTemplate(template: string): void {
    if (!this.editor) return;

    const selection = this.editor.getSelection();
    const selectedText = selection.text || 'text';

    let result = template.replace('text', selectedText);

    this.editor.insertText(result, selection.from, selection.to);

    // Position cursor in URL field
    const urlIndex = result.indexOf('url');
    if (urlIndex !== -1) {
      this.editor.setSelection(
        selection.from + urlIndex,
        selection.from + urlIndex + 3
      );
    }
  }

  /**
   * Insert block (like code block or table)
   */
  private insertBlock(block: string): void {
    if (!this.editor) return;

    const selection = this.editor.getSelection();
    const content = this.editor.getContent();
    const selectedText = selection.text;

    // Extract prefix and suffix from block template
    const { prefix, suffix, hasPlaceholder } = this.parseBlockTemplate(block);

    // Check for toggle (unwrap) if we have a placeholder
    if (hasPlaceholder && selectedText) {
      const isWrapped = selectedText.startsWith(prefix) &&
                        selectedText.endsWith(suffix) &&
                        selectedText.length > prefix.length + suffix.length;

      if (isWrapped) {
        // Unwrap: remove prefix and suffix
        const unwrapped = selectedText.substring(prefix.length, selectedText.length - suffix.length);
        this.editor.insertText(unwrapped, selection.from, selection.to);
        return;
      }
    }

    // Wrap: replace placeholder with selected text
    let result = block;
    if (selectedText && hasPlaceholder) {
      result = block.replace('code', selectedText);
    }

    // Ensure blank lines around block
    let linePrefix = '';
    let lineSuffix = '';

    if (selection.from > 0 && content[selection.from - 1] !== '\n') {
      linePrefix = '\n\n';
    }

    if (selection.to < content.length && content[selection.to] !== '\n') {
      lineSuffix = '\n\n';
    }

    const insertion = linePrefix + result + lineSuffix;
    this.editor.insertText(insertion, selection.from, selection.to);
  }

  /**
   * Parse block template to extract prefix and suffix
   */
  private parseBlockTemplate(block: string): { prefix: string; suffix: string; hasPlaceholder: boolean } {
    if (block.includes('code')) {
      const parts = block.split('code');
      if (parts.length === 2) {
        return { prefix: parts[0], suffix: parts[1], hasPlaceholder: true };
      }
    }
    return { prefix: '', suffix: '', hasPlaceholder: false };
  }

  /**
   * Register keyboard shortcuts
   */
  /**
   * Run a formatting shortcut on the pane the user is working in: the Preview selection
   * when it's the active pane, otherwise (or if the Preview can't) the Write pane.
   */
  private runFormat(format: PreviewFormat, writePane: () => void): void {
    if (this.activeSurface === 'preview' && this.applyPreviewFormat(format)) return;
    writePane();
  }

  /** Format the Preview selection and record which format was used (the format's name only). */
  private applyPreviewFormat(format: PreviewFormat): boolean {
    const applied = this.preview?.applyFormat(format) ?? false;
    if (applied) trackEvent('preview_format', { format });
    return applied;
  }

  private registerShortcuts(): void {
    if (!this.shortcuts || !this.editor) return;

    const shortcuts: Shortcut[] = [
      { key: 'b', ctrl: true, action: () => this.runFormat('bold', () => this.editor?.wrapSelection('**', '**')) },
      { key: 'i', ctrl: true, action: () => this.runFormat('italic', () => this.editor?.wrapSelection('*', '*')) },
      { key: 'u', ctrl: true, action: () => this.runFormat('underline', () => this.editor?.wrapSelection('<u>', '</u>')) },
      { key: 'h', ctrl: true, shift: true, action: () => this.runFormat('highlight', () => this.editor?.wrapSelection('<mark>', '</mark>')) },
      { key: 'k', ctrl: true, action: () => this.runFormat('link', () => this.insertTemplate('[text](url)')) },
      { key: 'Enter', ctrl: true, action: () => { trackEvent('shortcut_used', { shortcut: 'cmd_enter' }); this.insertIntoServiceNow(); } },
      { key: 'Enter', alt: true, action: () => { trackEvent('shortcut_used', { shortcut: 'opt_enter' }); this.insertIntoWorkNotes(); } },
      { key: 'Enter', ctrl: true, shift: true, action: () => { trackEvent('shortcut_used', { shortcut: 'cmd_shift_enter' }); this.insertIntoResolutionNotes(); } },
      { key: 'Escape', action: () => this.handleEscape() }
    ];

    this.shortcuts.registerMultiple(shortcuts);
  }

  /**
   * Setup action buttons
   */
  private setupActionButtons(): void {
    if (!this.shadowRoot) return;

    // Setup split button dropdown toggle
    const dropdownToggle = this.shadowRoot.querySelector('[data-action="insert-dropdown"]');
    const dropdown = this.shadowRoot.querySelector('#insert-dropdown') as HTMLElement;

    if (dropdownToggle && dropdown) {
      dropdownToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const isVisible = dropdown.style.display !== 'none';
        dropdown.style.display = isVisible ? 'none' : 'block';
      });

      // Close dropdown when clicking outside
      this.shadowRoot.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (!target.closest('.split-button-group')) {
          dropdown.style.display = 'none';
        }
      });
    }

    // Main insert button (uses default action based on sync selector)
    const mainInsertBtn = this.shadowRoot.querySelector('[data-action="insert-default"]');
    if (mainInsertBtn) {
      mainInsertBtn.addEventListener('click', () => this.insertBasedOnSyncSelection());
    }

    // Dropdown items
    this.shadowRoot.querySelectorAll('.dropdown-item').forEach(item => {
      const action = item.getAttribute('data-action');
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        if (dropdown) dropdown.style.display = 'none';
        this.handleInsertAction(action);
      });
    });

    // Secondary buttons
    const clearDraftBtn = this.shadowRoot.querySelector('[data-action="clear-draft"]');
    if (clearDraftBtn) {
      clearDraftBtn.addEventListener('click', () => this.clearDraft());
    }

    // "Ask Claude" button — inject dynamically after Clear Draft
    // Hidden for contractors (employee_number starts with 'C')
    const actionBar = this.shadowRoot.querySelector('.composer-actions') as HTMLElement;
    if (actionBar && clearDraftBtn) {
      const claudeBtn = document.createElement('button');
      claudeBtn.setAttribute('data-action', 'send-to-claude');
      claudeBtn.setAttribute('title', 'Open Claude with your text pre-filled — review the prompt before submitting');
      claudeBtn.textContent = 'Ask Claude';
      claudeBtn.style.cssText = `
        padding: 6px 12px;
        background: transparent;
        color: var(--text-secondary);
        border: 1px solid var(--border-color);
        border-radius: 6px;
        cursor: pointer;
        font-size: 12px;
        transition: background 0.2s, color 0.2s;
        display: none;
      `;
      claudeBtn.addEventListener('mouseover', () => {
        claudeBtn.style.background = 'var(--bg-tertiary)';
        claudeBtn.style.color = 'var(--text-primary)';
      });
      claudeBtn.addEventListener('mouseout', () => {
        claudeBtn.style.background = 'transparent';
        claudeBtn.style.color = 'var(--text-secondary)';
      });
      claudeBtn.addEventListener('click', () => { void this.switchToClaudeChat(); });
      // Insert after clear draft button
      clearDraftBtn.insertAdjacentElement('afterend', claudeBtn);

      // Check contractor status and show button + chat tab only for non-contractors
      ServiceNowContextDetector.isContractor().then(isContractor => {
        if (!isContractor) {
          claudeBtn.style.display = '';
        } else {
          // Also hide the Claude Chat tab for contractors
          const chatTab = this.shadowRoot?.querySelector('.right-pane-tab[data-tab="claude-chat"]') as HTMLElement;
          if (chatTab) chatTab.style.display = 'none';
          log.debug('Ask Claude hidden (contractor employee)');
        }
      }).catch(() => {
        // Default to showing if check fails
        claudeBtn.style.display = '';
      });
    }

    const settingsBtn = this.shadowRoot.querySelector('[data-action="settings"]');
    if (settingsBtn) {
      settingsBtn.addEventListener('click', () => this.toggleSettingsPanel());
    }

    const themeToggleBtn = this.shadowRoot.querySelector('[data-action="toggle-theme"]');
    if (themeToggleBtn) {
      themeToggleBtn.addEventListener('click', () => this.toggleTheme());
    }

    const spellCheckBtn = this.shadowRoot.querySelector('[data-action="toggle-spellcheck"]');
    if (spellCheckBtn) {
      spellCheckBtn.addEventListener('click', () => this.toggleSpellCheck());
      this.updateSpellCheckButtonState(spellCheckBtn as HTMLElement);
    }

    const closeBtn = this.shadowRoot.querySelector('[data-action="close"]');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => this.close());
    }

    // Settings modal close button
    const settingsCloseBtn = this.shadowRoot.querySelector('[data-action="settings-close"]');
    if (settingsCloseBtn) {
      settingsCloseBtn.addEventListener('click', () => this.toggleSettingsPanel());
    }

    // Close settings modal when clicking overlay background
    const settingsOverlay = this.shadowRoot.querySelector('#settings-modal');
    if (settingsOverlay) {
      settingsOverlay.addEventListener('click', (e) => {
        if (e.target === settingsOverlay) {
          this.toggleSettingsPanel();
        }
      });
    }
  }

  /**
   * Insert content based on current sync selector value
   */
  private insertBasedOnSyncSelection(): void {
    const syncValue = this.syncFieldSelector?.value || 'comments';
    if (syncValue === 'work_notes') {
      this.insertIntoWorkNotes();
    } else if (syncValue === 'resolution_notes') {
      this.insertIntoResolutionNotes();
    } else {
      this.insertIntoServiceNow();
    }
  }

  /**
   * Handle insert dropdown action
   */
  private handleInsertAction(action: string | null): void {
    switch (action) {
      case 'insert':
        this.insertIntoServiceNow();
        break;
      case 'insert-work-notes':
        this.insertIntoWorkNotes();
        break;
      case 'insert-resolution-notes':
        this.insertIntoResolutionNotes();
        break;
      case 'insert-copy':
        this.insertIntoServiceNow();
        this.copyToClipboard();
        break;
      case 'clear-format':
        this.clearFormat();
        break;
    }
  }

  /**
   * Toggle settings modal visibility
   */
  private toggleSettingsPanel(): void {
    if (!this.shadowRoot) return;
    const modal = this.shadowRoot.querySelector('#settings-modal') as HTMLElement;
    if (modal) {
      const isHidden = modal.style.display === 'none';
      modal.style.display = isHidden ? 'flex' : 'none';
    }
  }

  /**
   * Toggle dark/light theme
   */
  private async toggleTheme(): Promise<void> {
    this.isDarkMode = !this.isDarkMode;
    this.applyTheme();
    trackEvent('theme_toggle', { theme: this.isDarkMode ? 'dark' : 'light' });
    await this.saveThemePreference();
  }

  /**
   * Toggle spell check on/off immediately
   */
  private async toggleSpellCheck(): Promise<void> {
    if (!this.editor) return;

    const settings = await StateManager.loadSettings();
    settings.spellCheckEnabled = !settings.spellCheckEnabled;
    await StateManager.saveSettings(settings);

    const view = this.editor.getView();
    if (view) {
      toggleSpellCheckExtension(view, settings.spellCheckEnabled);
    }

    const state = settings.spellCheckEnabled ? 'enabled' : 'disabled';
    this.showToast(`Spell check ${state}`, 'success');
    trackEvent('spellcheck_toggle', { enabled: state });

    const btn = this.shadowRoot?.querySelector('[data-action="toggle-spellcheck"]') as HTMLElement;
    if (btn) this.updateSpellCheckButtonState(btn);
  }

  /**
   * Update spell check button visual state
   */
  private updateSpellCheckButtonState(btn: HTMLElement): void {
    StateManager.loadSettings().then(settings => {
      if (settings.spellCheckEnabled !== false) {
        btn.classList.add('active');
        btn.title = 'Spell check ON (click to disable)';
      } else {
        btn.classList.remove('active');
        btn.title = 'Spell check OFF (click to enable)';
      }
    });
  }

  /**
   * Apply current theme to the UI
   */
  private applyTheme(): void {
    if (!this.shadowRoot) return;

    const host = this.shadowRoot.host as HTMLElement;
    const themeBtn = this.shadowRoot.querySelector('[data-action="toggle-theme"]');

    if (this.isDarkMode) {
      host.classList.add('dark-theme');
      if (themeBtn) themeBtn.textContent = '☀️';
    } else {
      host.classList.remove('dark-theme');
      if (themeBtn) themeBtn.textContent = '🌙';
    }
  }

  /**
   * Load theme preference from storage
   */
  private async loadThemePreference(): Promise<void> {
    try {
      const result = await chrome.storage.sync.get(STORAGE_KEYS.THEME);
      this.isDarkMode = result[STORAGE_KEYS.THEME] === 'dark';
      this.applyTheme();
    } catch (error) {
      log.error('Failed to load theme preference:', error);
    }
  }

  /**
   * Save theme preference to storage
   */
  private async saveThemePreference(): Promise<void> {
    try {
      await chrome.storage.sync.set({
        [STORAGE_KEYS.THEME]: this.isDarkMode ? 'dark' : 'light'
      });
    } catch (error) {
      log.error('Failed to save theme preference:', error);
    }
  }

  /**
   * Setup field sync selector dropdown
   */
  private async setupFieldSyncSelector(): Promise<void> {
    if (!this.shadowRoot) return;

    this.syncFieldSelector = this.shadowRoot.querySelector('#field-sync-selector') as HTMLSelectElement;
    if (!this.syncFieldSelector) return;

    // Try to load saved preference first
    const savedPreference = await StateManager.loadSyncFieldPreference();

    if (savedPreference) {
      // Check if the saved field exists on this page
      if (MarkdownComposer.FIELD_SELECTORS[savedPreference]) {
        const fieldExists = !!this.findField(savedPreference);

        if (fieldExists) {
          this.syncFieldSelector.value = savedPreference;
          // Switch to the saved field
          this.onFieldSyncChange(false); // Don't save again when loading
          log.debug(`Loaded saved sync preference: ${savedPreference}`);
        } else {
          // Fall back to current target field
          const initialValue = this.detectCurrentFieldType();
          if (initialValue) {
            this.syncFieldSelector.value = initialValue;
            this.currentSyncFieldType = initialValue;
          }
        }
      }
    } else {
      // First run — default to work_notes and show field choice prompt
      this.syncFieldSelector.value = 'work_notes';
      this.currentSyncFieldType = 'work_notes';
      this.showSyncFieldPrompt();
    }

    // Handle field change
    this.syncFieldSelector.addEventListener('change', () => {
      this.onFieldSyncChange(true); // Save preference on user change
    });
  }

  /**
   * Show first-run sync field selection prompt
   */
  private showSyncFieldPrompt(): void {
    if (!this.shadowRoot || !this.syncFieldSelector) return;

    const overlay = this.shadowRoot.querySelector('#sync-field-prompt-overlay') as HTMLElement;
    if (!overlay) return;

    overlay.style.display = 'flex';

    overlay.querySelectorAll('.sync-field-option').forEach(btn => {
      btn.addEventListener('click', () => {
        const fieldType = btn.getAttribute('data-field');
        if (!fieldType || !this.syncFieldSelector) return;

        this.syncFieldSelector.value = fieldType;
        StateManager.saveSyncFieldPreference(fieldType);
        this.onFieldSyncChange(false);
        overlay.style.display = 'none';

        log.debug(`First-run sync preference set: ${fieldType}`);
      });
    });
  }

  /**
   * Detect the type of the current target field
   */
  private detectCurrentFieldType(): string | null {
    const fieldId = this.targetField.id?.toLowerCase() || '';
    const ariaLabel = this.targetField.getAttribute('aria-label')?.toLowerCase() || '';
    const dataStreamInput = this.targetField.getAttribute('data-stream-text-input')?.toLowerCase() || '';
    const name = this.targetField.getAttribute('name')?.toLowerCase() || '';

    if (name === 'comments' || fieldId.includes('comments') || ariaLabel.includes('additional comments') || dataStreamInput === 'comments') {
      return 'comments';
    }
    if (name === 'work_notes' || fieldId.includes('work_notes') || ariaLabel.includes('work notes') || dataStreamInput === 'work_notes') {
      return 'work_notes';
    }
    if (name === 'close_notes' || fieldId.includes('close_notes') || ariaLabel.includes('resolution')) {
      return 'resolution_notes';
    }
    return 'work_notes'; // default
  }

  /**
   * Handle field sync selector change
   */
  private onFieldSyncChange(savePreference: boolean = true): void {
    if (!this.syncFieldSelector || !this.editor) return;

    const selectedValue = this.syncFieldSelector.value;

    if (!MarkdownComposer.FIELD_SELECTORS[selectedValue]) return;

    // Save current editor content as draft for the field we're leaving
    if (this.currentSyncFieldType) {
      const currentContent = this.editor.getContent();
      if (currentContent.trim()) {
        this.fieldDrafts.set(this.currentSyncFieldType, currentContent);
      } else {
        this.fieldDrafts.delete(this.currentSyncFieldType);
      }
    }

    // Find the new target field (search shadow roots for CWF support)
    const newField = this.findField(selectedValue);

    if (!newField) {
      alert(`${this.getFieldDisplayName(selectedValue)} field not found on this page.`);
      // Revert dropdown to previous value
      this.syncFieldSelector.value = this.currentSyncFieldType;
      return;
    }

    // Update target field
    this.targetField = newField;
    this.fieldId = StateManager.generateFieldId(newField);

    // Restore draft if we have one for this field, otherwise import from actual field
    const draft = this.fieldDrafts.get(selectedValue);
    if (draft !== undefined) {
      this.editor.setContent(draft);
      this.updatePreview(draft);
    } else {
      this.importFieldContent();
    }

    // Track current field type
    this.currentSyncFieldType = selectedValue;

    // Greeting and signature preview only apply to customer-facing fields — re-evaluate for the new target
    this.refreshGreeting();
    this.refreshSignaturePreview();

    // Save preference if requested (user action, not initial load)
    if (savePreference) {
      StateManager.saveSyncFieldPreference(selectedValue);
      log.debug(`Saved sync preference: ${selectedValue}`);
    }

    log.debug(`Synced to ${this.getFieldDisplayName(selectedValue)} field`);
  }

  /**
   * Get display name for field type
   */
  private getFieldDisplayName(value: string): string {
    const names: Record<string, string> = {
      comments: 'Additional Comments',
      work_notes: 'Work Notes',
      resolution_notes: 'Resolution Notes'
    };
    return names[value] || value;
  }

  /**
   * Setup signature settings panel
   */
  private async setupSignatureSettings(): Promise<void> {
    if (!this.shadowRoot) return;

    const settings = await StateManager.loadSettings();
    this.signatureSettings = {
      enabled: settings.signatureEnabled,
      text: settings.signatureText
    };

    // One-time migration: replace old-style placeholders with dynamic placeholders
    let migrated = false;
    if (this.signatureSettings.text.includes('[Your Name]')) {
      this.signatureSettings.text = this.signatureSettings.text.replace(/\[Your Name\]/g, '{{user_name}}');
      migrated = true;
    }
    if (this.signatureSettings.text.includes('Support Engineer') && !this.signatureSettings.text.includes('{{user_title}}')) {
      this.signatureSettings.text = this.signatureSettings.text.replace(/Support Engineer/g, '{{user_title}}');
      migrated = true;
    }
    if (migrated) {
      settings.signatureText = this.signatureSettings.text;
      await StateManager.saveSettings(settings);
      log.debug('Migrated signature to use dynamic placeholders');
    }

    const enabledCheckbox = this.shadowRoot.querySelector('#signature-enabled-checkbox') as HTMLInputElement;
    const textarea = this.shadowRoot.querySelector('#signature-textarea') as HTMLTextAreaElement;
    if (!enabledCheckbox || !textarea) return;
    enabledCheckbox.checked = this.signatureSettings.enabled;
    textarea.value = this.signatureSettings.text;
  }

  private async setupClaudePromptSettings(): Promise<void> {
    if (!this.shadowRoot) return;
    const textarea = this.shadowRoot.querySelector('#claude-prompt-textarea') as HTMLTextAreaElement;
    if (!textarea) return;
    const settings = await StateManager.loadSettings();
    textarea.value = settings.claudeFormatPrompt?.trim()
      ? settings.claudeFormatPrompt
      : MARKDOWN_FORMAT_PROMPT.trimEnd();
  }

  /**
   * Wire settings modal tabs and the shared Save / Reset buttons.
   * Called once after the DOM is ready; the two populate methods above must
   * have already run (values come from storage, not from this method).
   */
  private setupSettingsModal(): void {
    if (!this.shadowRoot) return;

    let activeTab: 'signature' | 'claude-prompt' = 'signature';

    const tabs = this.shadowRoot.querySelectorAll<HTMLButtonElement>('[data-settings-tab]');
    const panels = this.shadowRoot.querySelectorAll<HTMLElement>('.settings-tab-panel');
    const saveBtn = this.shadowRoot.querySelector('#settings-save-btn');
    const resetBtn = this.shadowRoot.querySelector('#settings-reset-btn');

    const switchTab = (tab: 'signature' | 'claude-prompt'): void => {
      activeTab = tab;
      tabs.forEach(t => t.classList.toggle('active', t.dataset.settingsTab === tab));
      panels.forEach(p => p.classList.toggle('active', p.id === `settings-panel-${tab}`));
    };

    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        switchTab(tab.dataset.settingsTab as 'signature' | 'claude-prompt');
      });
    });

    if (saveBtn) {
      saveBtn.addEventListener('click', async () => {
        const btn = saveBtn as HTMLButtonElement;
        const original = btn.textContent ?? 'Save';
        btn.disabled = true;
        btn.textContent = 'Saving…';
        try {
          await this.saveActiveTab(() => activeTab);
        } finally {
          btn.disabled = false;
          btn.textContent = original;
        }
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', async () => {
        const btn = resetBtn as HTMLButtonElement;
        btn.disabled = true;
        try {
          await this.resetActiveTab(() => activeTab);
        } finally {
          btn.disabled = false;
        }
      });
    }
  }

  private async saveActiveTab(getTab: () => 'signature' | 'claude-prompt'): Promise<void> {
    if (!this.shadowRoot) return;
    const settings = await StateManager.loadSettings();

    if (getTab() === 'signature') {
      const checkbox = this.shadowRoot.querySelector('#signature-enabled-checkbox') as HTMLInputElement;
      const textarea = this.shadowRoot.querySelector('#signature-textarea') as HTMLTextAreaElement;
      if (!checkbox || !textarea) return;
      this.signatureSettings = { enabled: checkbox.checked, text: textarea.value };
      this.refreshSignaturePreview();
      settings.signatureEnabled = checkbox.checked;
      settings.signatureText = textarea.value;
      await StateManager.saveSettings(settings);
      this.showToast('Signature saved', 'success');
    } else {
      const textarea = this.shadowRoot.querySelector('#claude-prompt-textarea') as HTMLTextAreaElement;
      if (!textarea) return;
      settings.claudeFormatPrompt = textarea.value.trim() === MARKDOWN_FORMAT_PROMPT.trim()
        ? ''
        : textarea.value;
      await StateManager.saveSettings(settings);
      this.showToast('Claude prompt saved', 'success');
    }
  }

  private async resetActiveTab(getTab: () => 'signature' | 'claude-prompt'): Promise<void> {
    if (!this.shadowRoot) return;
    const settings = await StateManager.loadSettings();

    if (getTab() === 'signature') {
      const checkbox = this.shadowRoot.querySelector('#signature-enabled-checkbox') as HTMLInputElement;
      const textarea = this.shadowRoot.querySelector('#signature-textarea') as HTMLTextAreaElement;
      if (!checkbox || !textarea) return;
      checkbox.checked = DEFAULT_SETTINGS.signatureEnabled;
      textarea.value = DEFAULT_SETTINGS.signatureText;
      this.signatureSettings = { enabled: DEFAULT_SETTINGS.signatureEnabled, text: DEFAULT_SETTINGS.signatureText };
      this.refreshSignaturePreview();
      settings.signatureEnabled = DEFAULT_SETTINGS.signatureEnabled;
      settings.signatureText = DEFAULT_SETTINGS.signatureText;
      await StateManager.saveSettings(settings);
      this.showToast('Signature reset to default', 'success');
    } else {
      const textarea = this.shadowRoot.querySelector('#claude-prompt-textarea') as HTMLTextAreaElement;
      if (!textarea) return;
      textarea.value = MARKDOWN_FORMAT_PROMPT.trimEnd();
      settings.claudeFormatPrompt = '';
      await StateManager.saveSettings(settings);
      this.showToast('Claude prompt reset to default', 'success');
    }
  }

  /**
   * Normalize horizontal rules in markdown
   * Ensures --- has a blank line before it to prevent it from being interpreted as H2
   */
  private normalizeHorizontalRules(markdown: string): string {
    return normalizeHorizontalRules(markdown);
  }

  /**
   * Get content with signature appended (if enabled)
   */
  /**
   * Strip markdown/HTML formatting for plain-text comparison
   */
  private stripMarkdownForComparison(text: string): string {
    return text
      .replace(/<[^>]+>/g, '')           // Remove HTML tags
      .replace(/\*\*([^*]+)\*\*/g, '$1') // Remove bold
      .replace(/\*([^*]+)\*/g, '$1')     // Remove italic
      .replace(/_([^_]+)_/g, '$1')       // Remove underscore italic
      .toLowerCase();
  }

  /**
   * Extract key identifiable phrases from signature for matching
   */
  private getSignatureKeyPhrases(signature: string): string[] {
    const normalized = this.stripMarkdownForComparison(signature)
      .replace(/---+/g, '')
      .trim();

    // Split into lines and filter for meaningful phrases (at least 10 chars)
    return normalized.split('\n')
      .map(line => line.trim())
      .filter(line => line.length >= 10)
      .slice(0, 3);
  }

  /**
   * Check if content already contains the signature
   */
  private contentContainsSignature(content: string, signature: string): boolean {
    const keyPhrases = this.getSignatureKeyPhrases(signature);
    if (keyPhrases.length === 0) return false;

    const normalizedContent = this.stripMarkdownForComparison(content);
    return keyPhrases.every(phrase => normalizedContent.includes(phrase));
  }

  /**
   * Resolve dynamic placeholders in signature text
   */
  private resolveSignaturePlaceholders(signatureText: string): string {
    let result = signatureText;

    if (this.currentUserInfo) {
      result = result.replace(/\{\{user_name\}\}/g, this.currentUserInfo.displayName);
      result = result.replace(/\{\{user_first_name\}\}/g, this.currentUserInfo.firstName);
      result = result.replace(/\{\{user_last_name\}\}/g, this.currentUserInfo.lastName);
      result = result.replace(/\{\{user_email\}\}/g, this.currentUserInfo.email);
      result = result.replace(/\{\{user_title\}\}/g, this.currentUserInfo.title);
    } else {
      result = result.replace(/\{\{user_name\}\}/g, '[Your Name]');
      result = result.replace(/\{\{user_first_name\}\}/g, '');
      result = result.replace(/\{\{user_last_name\}\}/g, '');
      result = result.replace(/\{\{user_email\}\}/g, '');
      result = result.replace(/\{\{user_title\}\}/g, '');
    }

    result = result.replace(/\{\{date\}\}/g, new Date().toISOString().split('T')[0]);

    return result;
  }

  private getContentWithSignature(): string {
    if (!this.editor) return '';

    const content = this.editor.getContent();

    if (!this.signatureSettings.enabled || !this.signatureSettings.text.trim()) {
      return this.normalizeHorizontalRules(content);
    }

    const trimmedContent = content.trim();
    const resolvedSignature = this.resolveSignaturePlaceholders(this.signatureSettings.text.trim());

    // Check if content already contains the signature (avoid duplicates)
    if (this.contentContainsSignature(trimmedContent, resolvedSignature)) {
      log.debug('Signature already detected in content, skipping append');
      return this.normalizeHorizontalRules(content);
    }

    log.debug('Appending signature to content');
    const combined = trimmedContent + '\n\n' + resolvedSignature;
    return this.normalizeHorizontalRules(combined);
  }

  /**
   * The field type the primary Insert will target — the "Sync with" dropdown value, the same
   * source insertBasedOnSyncSelection() uses. Falls back to the detected field when there is
   * no dropdown. (CWF toolbar mode has no dropdown and no real target field.)
   */
  private getTargetFieldType(): string {
    return this.syncFieldSelector?.value || this.currentSyncFieldType || this.detectCurrentFieldType() || '';
  }

  /**
   * The resolved signature to preview below the content, or null when none should show.
   * Mirrors what getContentWithSignature() will append, so the preview matches the output:
   * signature enabled, not already typed by the user, and — in Classic — a target field that
   * receives the signature on insert (never Work Notes). CWF has no sync field, and its
   * Copy / Esc-copy always append the signature, so it is previewed there too.
   * Appears only after SIGNATURE_PREVIEW_MIN_LINES non-blank lines.
   */
  private getSignatureForPreview(content: string): string | null {
    if (!this.signatureSettings.enabled || !this.signatureSettings.text.trim()) return null;

    if (!this.toolbarMode && !CUSTOMER_FACING_FIELD_TYPES.includes(this.getTargetFieldType())) return null;

    const nonBlankLines = content.split('\n').filter(line => line.trim() !== '').length;
    if (nonBlankLines < SIGNATURE_PREVIEW_MIN_LINES) return null;

    const resolvedSignature = this.resolveSignaturePlaceholders(this.signatureSettings.text.trim());
    if (this.contentContainsSignature(content.trim(), resolvedSignature)) return null;

    // First time the user is actually shown a signature preview this session
    this.trackOnce('signature_preview_shown', { mode: this.toolbarMode ? 'toolbar' : 'classic' });
    return resolvedSignature;
  }

  /**
   * Render the preview for the given editor content, with the signature preview when it applies.
   */
  private updatePreview(markdown: string): void {
    if (!this.preview) return;
    // Pass the raw markdown: the Preview maps each block to its source offsets and
    // normalizes horizontal rules per block
    this.preview.update(markdown, this.getSignatureForPreview(markdown));
  }

  /**
   * Rebuild the Preview from the editor right now. Used when an edit made in the Preview
   * was refused because the editor's text had moved on.
   */
  private refreshPreviewFromEditor(): void {
    if (!this.editor || !this.preview || this.isClosed) return;
    const content = this.editor.getContent();
    this.preview.render(content, this.getSignatureForPreview(content));
  }

  /**
   * Re-render the preview after something other than the content changed (field switch,
   * signature settings, user info arriving). Empty content has nothing to attach a signature to.
   */
  private refreshSignaturePreview(): void {
    if (!this.editor || this.isClosed) return;
    const content = this.editor.getContent();
    if (!content.trim()) return;
    this.updatePreview(content);
  }

  /**
   * Unified insert: validates content, finds the target field, inserts, clears draft, and closes.
   * For bridge fields (CWF closed shadow DOM), delegates to the page-bridge via CustomEvent.
   */
  private async insertIntoField(fieldType: string, withSignature: boolean): Promise<void> {
    if (!this.editor) return;

    const markdown = withSignature
      ? this.getContentWithSignature()
      : this.normalizeHorizontalRules(this.editor.getContent());

    if (!markdown.trim()) {
      alert('Please enter some content first');
      return;
    }

    // Find the field in the DOM and insert directly
    // Prefer the stored target field if it matches the requested type and is still visible.
    // This avoids multi-panel collisions in CWF Workspace where querySelectorDeep
    // might return a field from a different (hidden) panel.
    let field: HTMLElement | null = null;
    const currentFieldType = this.detectCurrentFieldType();
    if (currentFieldType === fieldType && this.targetField.isConnected) {
      const rect = this.targetField.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        field = this.targetField;
      }
    }

    // Fall back to global search only if target field is unavailable
    if (!field) {
      field = this.findField(fieldType);
    }

    const displayName = this.getFieldDisplayName(fieldType);
    log.debug(`Found ${displayName} field:`, field?.id);

    if (!field) {
      alert(`${displayName} field not found on this page. Please make sure the ${displayName} field is visible.`);
      return;
    }

    ServiceNowDOMManipulator.clearField(field);
    ServiceNowDOMManipulator.insertIntoField(markdown, field);
    log.debug(`Content inserted into ${displayName} field`);
    // line_count = non-blank lines the user wrote (the signature isn't counted). Size only, never content.
    trackEvent('content_insert', {
      field_type: fieldType,
      line_count: countNonBlankLines(this.editor?.getContent() ?? '')
    });

    // Attach any autocompleted KB articles to the case (fire-and-forget)
    if (this.caseContext) {
      const csrfTokenForAttach = ServiceNowContextDetector.getCsrfToken();
      if (csrfTokenForAttach) {
        attachKBArticlesFromContent(markdown, csrfTokenForAttach, this.caseContext).catch(() => {});
      }
    }

    // Clear the field draft for the inserted field type
    this.fieldDrafts.delete(fieldType);

    if (this.caseContext) {
      try { StateManager.clearCaseDraft(this.caseContext.tableName, this.caseContext.sysId); } catch {}
    }

    this.close();
  }

  private insertIntoServiceNow(): void { void this.insertIntoField('comments', true); }
  private insertIntoWorkNotes(): void { void this.insertIntoField('work_notes', false); }
  private insertIntoResolutionNotes(): void { void this.insertIntoField('resolution_notes', true); }

  /**
   * Copy formatted content to clipboard
   */
  private async copyToClipboard(): Promise<void> {
    if (!this.editor) return;

    const markdown = this.editor.getContent();

    // Attach any autocompleted KB articles to the case (fire-and-forget)
    if (this.caseContext) {
      const csrfTokenForAttach = ServiceNowContextDetector.getCsrfToken();
      if (csrfTokenForAttach) {
        attachKBArticlesFromContent(markdown, csrfTokenForAttach, this.caseContext).catch(() => {});
      }
    }

    const html = MarkdownConverter.markdownToHtmlForExport(markdown);
    const wrapped = ServiceNowDOMManipulator.wrapInCodeTags(html);

    try {
      await navigator.clipboard.writeText(wrapped);
      trackEvent('copy_to_clipboard', { line_count: countNonBlankLines(markdown) });
      alert('Copied to clipboard!');
    } catch (error) {
      log.error('Copy failed:', error);
      alert('Failed to copy to clipboard');
    }
  }

  /**
   * Record an event once per composer session — for "this feature was shown/used" signals,
   * so repeats within one session don't inflate reach. Same privacy rules as trackEvent:
   * counts and fixed labels only.
   */
  private trackOnce(eventName: string, params?: Record<string, string | number>): void {
    if (this.trackedOnce.has(eventName)) return;
    this.trackedOnce.add(eventName);
    trackEvent(eventName, params);
  }

  // ============================================
  // Greeting Suggestion
  // ============================================

  /**
   * Offer the "Hi @[Contact]," ghost text when it applies: Classic mode only (never CWF),
   * a customer-facing target field, a known contact, and an empty editor (the editor itself
   * ignores the suggestion if anything is already in it). Safe to call repeatedly.
   */
  private refreshGreeting(): void {
    if (!this.editor || this.isClosed || !this.greetingReady || this.toolbarMode) return;

    const fieldType = this.getTargetFieldType();
    const contactName = getCaseContactName();
    const show = contactName !== '' && CUSTOMER_FACING_FIELD_TYPES.includes(fieldType);

    this.editor.setGreetingSuggestion(show ? buildGreetingLine(contactName) : null);

    // "Shown" only counts when the ghost text is actually visible (empty editor), so that
    // greeting_accepted / greeting_shown is a true acceptance rate
    if (show && this.editor.getContent().trim() === '') this.trackOnce('greeting_shown');
  }

  /**
   * True when the content is just the accepted greeting — not worth saving as a draft
   * (otherwise reopening would "restore" a draft that only says "Hi @[Contact],").
   */
  private isGreetingOnly(content: string): boolean {
    const contactName = getCaseContactName();
    return contactName !== '' && content.trim() === buildGreetingLine(contactName);
  }

  // ============================================
  // Draft Auto-Save Methods
  // ============================================

  /**
   * Restore draft from storage if available
   */
  private async restoreDraft(): Promise<void> {
    if (!this.caseContext || !this.editor) return;

    try {
      const draft = await StateManager.loadCaseDraft(
        this.caseContext.tableName,
        this.caseContext.sysId
      );

      if (draft) {
        const currentContent = this.editor.getContent().trim();
        // Restore draft if editor is empty or draft has meaningful content
        if (!currentContent || draft.content.length > currentContent.length) {
          this.editor.setContent(draft.content);
          this.updatePreview(draft.content);
          this.lastSavedContent = draft.content;

          const minutesAgo = Math.round((Date.now() - draft.timestamp) / (1000 * 60));
          const timeLabel = minutesAgo < 1 ? 'just now' :
            minutesAgo < 60 ? `${minutesAgo}m ago` :
            `${Math.round(minutesAgo / 60)}h ago`;
          this.showDraftToast(`Draft restored (saved ${timeLabel})`);
          trackEvent('draft_restored', { age_seconds: Math.floor((Date.now() - draft.timestamp) / 1000) });
          log.debug('Draft restored for case:', this.caseContext.sysId);
        }
      }
    } catch (error) {
      log.warn('Failed to restore draft:', error);
    }
  }

  /**
   * Check if the Chrome extension context is still valid
   */
  private isExtensionContextValid(): boolean {
    try {
      return !!chrome.runtime?.id;
    } catch {
      return false;
    }
  }

  /**
   * Start auto-save interval
   */
  private startAutoSave(): void {
    if (!this.caseContext) return;

    this.lastSavedContent = this.getContent();

    this.autoSaveInterval = window.setInterval(async () => {
      if (!this.editor || !this.caseContext) return;

      const currentContent = this.editor.getContent();

      // Only save if content changed and is non-empty (a bare accepted greeting isn't a draft)
      if (currentContent !== this.lastSavedContent && currentContent.trim() && !this.isGreetingOnly(currentContent)) {
        try {
          await StateManager.saveCaseDraft(
            this.caseContext.tableName,
            this.caseContext.sysId,
            currentContent
          );
          this.lastSavedContent = currentContent;
        } catch (error) {
          // Extension context invalidated (e.g., extension reloaded)
          if (!this.isExtensionContextValid()) {
            log.debug('Extension context invalidated, stopping auto-save');
            this.stopAutoSave();
          } else {
            log.warn('Auto-save failed:', error);
          }
        }
      }
    }, EDITOR_CONFIG.AUTO_SAVE_INTERVAL);
  }

  /**
   * Stop auto-save interval
   */
  private stopAutoSave(): void {
    if (this.autoSaveInterval) {
      window.clearInterval(this.autoSaveInterval);
      this.autoSaveInterval = null;
    }
  }

  /**
   * Clear saved draft manually
   */
  private async clearDraft(): Promise<void> {
    if (!this.editor) return;

    const content = this.editor.getContent();
    if (!content.trim()) {
      // Nothing to clear
      if (this.caseContext) {
        try { await StateManager.clearCaseDraft(this.caseContext.tableName, this.caseContext.sysId); } catch {}
      }
      this.lastSavedContent = '';
      this.showDraftToast('Draft cleared');
      return;
    }

    // Show inline confirmation instead of browser confirm()
    this.showConfirmToast('Clear all content and saved draft?', async () => {
      if (!this.editor) return;

      this.editor.setContent('');
      if (this.preview) {
        this.preview.clear();
      }

      if (this.caseContext) {
        try { await StateManager.clearCaseDraft(this.caseContext.tableName, this.caseContext.sysId); } catch {}
      }
      this.lastSavedContent = '';
      this.showDraftToast('Draft cleared');
      log.debug('Draft cleared');
    });
  }

  /**
   * Show a brief draft toast notification (reuses existing toast system)
   */
  private showDraftToast(message: string): void {
    this.showToast(message, 'success');
  }

  /**
   * Show an inline confirmation toast with Yes/No buttons
   */
  private showConfirmToast(message: string, onConfirm: () => void): void {
    if (!this.shadowRoot) return;

    // Remove any existing confirm toast
    const existing = this.shadowRoot.querySelector('.toast.confirm');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = 'toast confirm';
    toast.innerHTML = `
      <span class="toast-msg">${message}</span>
      <div class="toast-actions">
        <button class="toast-btn toast-btn-yes">Yes</button>
        <button class="toast-btn toast-btn-no">No</button>
      </div>
    `;

    toast.querySelector('.toast-btn-yes')!.addEventListener('click', () => {
      toast.remove();
      onConfirm();
    });

    toast.querySelector('.toast-btn-no')!.addEventListener('click', () => {
      toast.remove();
    });

    const contentArea = this.shadowRoot.querySelector('.composer-content');
    if (contentArea) {
      contentArea.appendChild(toast);
    }
  }

  /**
   * Clear formatting from editor content (keep plain text)
   */
  private clearFormat(): void {
    if (!this.editor) return;

    const markdown = this.editor.getContent();

    if (!markdown.trim()) {
      alert('No content to clear formatting from');
      return;
    }

    // Show confirmation
    if (!confirm('Remove all markdown formatting? This will convert formatted text to plain text.')) {
      return;
    }

    // Strip formatting
    const plainText = FormatStripper.strip(markdown);

    // Update editor
    this.editor.setContent(plainText);

    // Update preview
    if (this.preview) {
      this.preview.render(plainText, this.getSignatureForPreview(plainText));
    }

    log.debug('Formatting cleared');
  }

  /**
   * Open find and replace panel
   */
  private openFindPanel(): void {
    if (!this.editor) return;

    const view = this.editor.getView();
    if (!view) return;

    // Open the search panel
    openSearchPanel(view);

    // Focus the editor so panel appears
    this.editor.focus();

    log.debug('Find panel opened');
  }

  /**
   * Helper to cleanup a component
   */
  private cleanupComponent<T extends { destroy(): void }>(
    component: T | null
  ): null {
    if (component) component.destroy();
    return null;
  }

  // =========================================================================
  // Toolbar Mode — Copy-Only Composer (CWF Workspace)
  // =========================================================================

  /**
   * Transform the action bar for toolbar mode: hide insert/sync elements,
   * show a single "Copy to Clipboard" primary button.
   */
  private setupToolbarModeUI(): void {
    if (!this.shadowRoot) return;

    // Hide insert-related elements
    const syncGroup = this.shadowRoot.querySelector('.sync-selector-group') as HTMLElement;
    if (syncGroup) syncGroup.style.display = 'none';

    const splitGroup = this.shadowRoot.querySelector('.split-button-group') as HTMLElement;
    if (splitGroup) splitGroup.style.display = 'none';

    // Keep Clear Draft and Settings buttons visible — user needs them in toolbar mode
    // Clear Draft: only way to explicitly remove draft (copy no longer clears it)
    // Settings: signature configuration for copy output

    // Create and inject "Copy to Clipboard" button
    const actionBar = this.shadowRoot.querySelector('.composer-actions') as HTMLElement;
    if (actionBar) {
      const copyBtn = document.createElement('button');
      copyBtn.className = 'toolbar-copy-btn';
      copyBtn.textContent = 'Copy to Clipboard';
      copyBtn.style.cssText = `
        padding: 8px 20px;
        background: #0969da;
        color: white;
        border: none;
        border-radius: 6px;
        cursor: pointer;
        font-size: 13px;
        font-weight: 600;
        transition: background 0.2s;
      `;
      copyBtn.addEventListener('mouseover', () => { copyBtn.style.background = '#0860ca'; });
      copyBtn.addEventListener('mouseout', () => { copyBtn.style.background = '#0969da'; });
      copyBtn.addEventListener('click', () => { void this.copyAndClose(); });

      // Insert at the start of the action bar
      actionBar.insertBefore(copyBtn, actionBar.firstChild);
    }
  }

  /**
   * Enable drag-to-move on the toolbar header.
   * Drag the toolbar to reposition the modal; double-click to reset to center.
   */
  private setupDragBehavior(): void {
    if (!this.modal || !this.shadowRoot) return;

    const toolbar = this.shadowRoot.querySelector('.composer-toolbar') as HTMLElement;
    if (!toolbar) return;

    let isDragging = false;
    let startX = 0, startY = 0;
    let offsetX = 0, offsetY = 0;

    toolbar.addEventListener('mousedown', (e: MouseEvent) => {
      // Only drag from toolbar background, not from buttons/inputs inside it
      if ((e.target as HTMLElement).closest('button, select, input')) return;

      isDragging = true;
      startX = e.clientX - offsetX;
      startY = e.clientY - offsetY;
      this.modal!.classList.add('is-dragging');
      e.preventDefault();
    });

    // Listen on the shadow root to capture mouse events even outside the modal
    const root = this.modal.getRootNode() as ShadowRoot;

    root.addEventListener('mousemove', (e: Event) => {
      if (!isDragging) return;
      const me = e as MouseEvent;
      offsetX = me.clientX - startX;
      offsetY = me.clientY - startY;
      this.modal!.style.transform = `translate(${offsetX}px, ${offsetY}px)`;
    });

    root.addEventListener('mouseup', () => {
      if (!isDragging) return;
      isDragging = false;
      this.modal!.classList.remove('is-dragging');
    });

    // Double-click toolbar to reset position to center
    toolbar.addEventListener('dblclick', (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest('button, select, input')) return;
      offsetX = 0;
      offsetY = 0;
      this.modal!.style.transform = '';
    });
  }

  /**
   * Proportional scroll sync between Write (CodeMirror) and Preview panes.
   * When one pane scrolls, the other follows at the same percentage.
   */
  private setupScrollSync(): void {
    if (!this.shadowRoot) return;

    const editorPane = this.shadowRoot.querySelector('.editor-container') as HTMLElement;
    const previewPane = this.shadowRoot.querySelector('.preview-content') as HTMLElement;
    if (!editorPane || !previewPane) return;

    const cmScroller = editorPane.querySelector('.cm-scroller') as HTMLElement;
    if (!cmScroller) return;

    let isSyncing = false;

    cmScroller.addEventListener('scroll', () => {
      if (isSyncing) return;
      isSyncing = true;
      const maxScroll = cmScroller.scrollHeight - cmScroller.clientHeight;
      const ratio = maxScroll > 0 ? cmScroller.scrollTop / maxScroll : 0;
      previewPane.scrollTop = ratio * (previewPane.scrollHeight - previewPane.clientHeight);
      requestAnimationFrame(() => { isSyncing = false; });
    });

    previewPane.addEventListener('scroll', () => {
      if (isSyncing) return;
      isSyncing = true;
      const maxScroll = previewPane.scrollHeight - previewPane.clientHeight;
      const ratio = maxScroll > 0 ? previewPane.scrollTop / maxScroll : 0;
      cmScroller.scrollTop = ratio * (cmScroller.scrollHeight - cmScroller.clientHeight);
      requestAnimationFrame(() => { isSyncing = false; });
    });
  }

  /**
   * Open claude.ai/new with the editor content pre-filled as the prompt.
   * The user can review and edit before submitting — no clipboard required.
   */
  private async switchToClaudeChat(): Promise<void> {
    const content = this.editor?.getContent() ?? '';
    if (!content.trim()) {
      this.showToast('Write something first, then Ask Claude', 'error');
      return;
    }

    const settings = await StateManager.loadSettings();
    const prompt = settings.claudeFormatPrompt?.trim()
      ? settings.claudeFormatPrompt.trimEnd() + '\n\n'
      : MARKDOWN_FORMAT_PROMPT;

    const { redacted, map } = redactPII(content);
    this.pendingClaudePiiMap = map;
    const url = `https://claude.ai/new?q=${encodeURIComponent(prompt + redacted)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
    trackEvent('send_to_claude');
    this.showPasteFromClaudeButton();
  }

  private showPasteFromClaudeButton(): void {
    // Remove stale DOM only — do NOT clear pendingClaudePiiMap here; that is set by the caller
    this.shadowRoot?.querySelector('[data-action="paste-from-claude-wrapper"]')?.remove();

    const actionBar = this.shadowRoot?.querySelector('.composer-actions') as HTMLElement | null;
    if (!actionBar) return;

    const wrapper = document.createElement('span');
    wrapper.setAttribute('data-action', 'paste-from-claude-wrapper');
    wrapper.style.cssText = 'display: inline-flex; align-items: center; gap: 0;';

    const pasteBtn = document.createElement('button');
    pasteBtn.setAttribute('data-action', 'paste-from-claude');
    pasteBtn.setAttribute('title', 'Paste Claude\'s response and restore any redacted values');
    pasteBtn.textContent = '↵ Paste from Claude';
    pasteBtn.style.cssText = `
      padding: 6px 12px;
      background: #7c3aed;
      color: #fff;
      border: none;
      border-radius: 6px 0 0 6px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 500;
      transition: opacity 0.15s;
    `;
    pasteBtn.addEventListener('mouseover', () => { pasteBtn.style.opacity = '0.85'; });
    pasteBtn.addEventListener('mouseout',  () => { pasteBtn.style.opacity = '1'; });
    pasteBtn.addEventListener('click', () => void this.pasteFromClaude());

    const dismissBtn = document.createElement('button');
    dismissBtn.setAttribute('title', 'Dismiss');
    dismissBtn.textContent = '×';
    dismissBtn.style.cssText = `
      padding: 6px 8px;
      background: #7c3aed;
      color: #fff;
      border: none;
      border-left: 1px solid rgba(255,255,255,0.3);
      border-radius: 0 6px 6px 0;
      cursor: pointer;
      font-size: 14px;
      line-height: 1;
      transition: opacity 0.15s;
    `;
    dismissBtn.addEventListener('mouseover', () => { dismissBtn.style.opacity = '0.7'; });
    dismissBtn.addEventListener('mouseout',  () => { dismissBtn.style.opacity = '1'; });
    dismissBtn.addEventListener('click', () => this.hidePasteFromClaudeButton());

    wrapper.appendChild(pasteBtn);
    wrapper.appendChild(dismissBtn);

    // Place immediately after the Ask Claude button
    const askClaudeBtn = actionBar.querySelector('[data-action="send-to-claude"]');
    if (askClaudeBtn) {
      askClaudeBtn.insertAdjacentElement('afterend', wrapper);
    } else {
      actionBar.appendChild(wrapper);
    }
  }

  private hidePasteFromClaudeButton(): void {
    this.shadowRoot?.querySelector('[data-action="paste-from-claude-wrapper"]')?.remove();
    this.pendingClaudePiiMap = {};
  }

  private async pasteFromClaude(): Promise<void> {
    try {
      const raw = await navigator.clipboard.readText();
      if (!raw.trim()) {
        this.showToast('Clipboard is empty — copy Claude\'s response first', 'error');
        return;
      }
      const text = stripCodeFence(raw);
      const restored = unredactPII(text, this.pendingClaudePiiMap);
      this.editor?.setContent(restored);
      this.hidePasteFromClaudeButton();
      this.showDraftToast('Response pasted — redacted values restored');
      trackEvent('paste_from_claude');
    } catch {
      this.showToast('Clipboard access denied — paste manually with Ctrl+V', 'error');
    }
  }

  /**
   * Setup Claude Chat component in the right pane
   */
  private setupClaudeChat(): void {
    if (!CLAUDE_CHAT_ENABLED) return;
    if (!this.shadowRoot) return;
    const chatContainer = this.shadowRoot.querySelector('.claude-chat-container') as HTMLElement;
    if (!chatContainer) return;

    this.claudeChat = new ClaudeChatComponent(chatContainer, {
      onUseInEditor: (text: string) => {
        if (this.editor) {
          this.editor.setContent(text);
          // Switch back to Preview to see the result
          this.activateTab('preview');
          this.showDraftToast('Response inserted into editor');
        }
      },
      getEditorContent: () => {
        return this.editor?.getContent() || '';
      }
    });
  }

  /**
   * Setup Tab Capture component in the right pane
   */
  private setupTabCapture(): void {
    if (!this.shadowRoot) return;
    const container = this.shadowRoot.querySelector('.tab-capture-container') as HTMLElement;
    if (!container) return;

    this.tabCapture = new TabCaptureComponent(container, {
      onInsertContent: (markdown: string) => {
        if (!this.editor) return;
        const current = this.editor.getContent().trim();
        const newContent = current ? `${current}\n\n---\n\n${markdown}` : markdown;
        this.editor.setContent(newContent);
        this.activateTab('preview');
        trackEvent('tab_capture_insert');
        this.showDraftToast('Tab session inserted — click Insert or Copy when ready');
      },
      getCaseId: () => this.caseContext?.sysId ?? '',
    });
  }

  /**
   * Setup Context Panel component in the right pane (Classic mode only)
   */
  private setupContextPanel(): void {
    if (this.toolbarMode) return;
    if (!this.shadowRoot) return;
    const container = this.shadowRoot.querySelector('.context-panel-container') as HTMLElement;
    if (!container) return;

    this.contextPanel = new ContextPanelComponent(container);
  }

  /**
   * Show the given right-pane tab and hide the others. Shared by tab clicks
   * and programmatic switches (default-on-open, Claude Chat/Tabs insert, first-edit auto-switch).
   */
  private activateTab(tabName: 'preview' | 'context' | 'claude-chat' | 'tabs'): void {
    if (!this.shadowRoot) return;
    const tabs = this.shadowRoot.querySelectorAll('.right-pane-tab');
    const previewContent   = this.shadowRoot.querySelector('.preview-content')         as HTMLElement;
    const contextContainer = this.shadowRoot.querySelector('.context-panel-container') as HTMLElement;
    const chatContainer    = this.shadowRoot.querySelector('.claude-chat-container')    as HTMLElement;
    const tabsContainer    = this.shadowRoot.querySelector('.tab-capture-container')    as HTMLElement;

    if (!previewContent || !contextContainer || !chatContainer || !tabsContainer) return;

    tabs.forEach(t => t.classList.toggle('active', (t as HTMLElement).dataset.tab === tabName));
    previewContent.style.display   = tabName === 'preview'    ? '' : 'none';
    contextContainer.style.display = tabName === 'context'    ? 'flex' : 'none';
    chatContainer.style.display    = tabName === 'claude-chat' ? 'flex' : 'none';
    tabsContainer.style.display    = tabName === 'tabs'        ? 'flex' : 'none';
  }

  /**
   * Setup tab switching between Preview, Context, Claude Chat, and Tabs.
   * Classic mode defaults to the Context tab on open; it switches to Preview
   * automatically on the user's first real edit (see the editor's onUserEdit
   * callback in open()), and stays wherever the user leaves it after that.
   */
  private setupRightPaneTabs(): void {
    if (!this.shadowRoot) return;
    const tabs = this.shadowRoot.querySelectorAll('.right-pane-tab');

    // Hide the Claude Chat tab when the feature is disabled
    if (!CLAUDE_CHAT_ENABLED) {
      const chatTab = this.shadowRoot.querySelector('.right-pane-tab[data-tab="claude-chat"]') as HTMLElement;
      if (chatTab) chatTab.style.display = 'none';
    }

    // Context is Classic-mode-only — CWF toolbar mode stays copy-only
    if (this.toolbarMode) {
      const contextTab = this.shadowRoot.querySelector('.right-pane-tab[data-tab="context"]') as HTMLElement;
      if (contextTab) contextTab.style.display = 'none';
    } else {
      this.activateTab('context');
    }

    tabs.forEach(tab => {
      tab.addEventListener('click', () => {
        const targetTab = (tab as HTMLElement).dataset.tab as 'preview' | 'context' | 'claude-chat' | 'tabs';
        this.activateTab(targetTab);
      });
    });
  }

  /**
   * Copy formatted content to clipboard and close the composer.
   * Used in toolbar mode as the primary action.
   */
  private async copyAndClose(): Promise<void> {
    if (!this.editor) return;

    const markdown = this.getContentWithSignature();
    if (!markdown.trim()) {
      this.showDraftToast('Nothing to copy');
      return;
    }

    // Attach any autocompleted KB articles to the case (fire-and-forget)
    if (this.caseContext) {
      const csrfTokenForAttach = ServiceNowContextDetector.getCsrfToken();
      if (csrfTokenForAttach) {
        attachKBArticlesFromContent(markdown, csrfTokenForAttach, this.caseContext).catch(() => {});
      }
    }

    const html = MarkdownConverter.markdownToHtmlForExport(markdown);
    const wrapped = ServiceNowDOMManipulator.wrapInCodeTags(html);

    try {
      await navigator.clipboard.writeText(wrapped);
      // `markdown` here includes the signature; count only what the user wrote
      trackEvent('toolbar_copy', { line_count: countNonBlankLines(this.editor?.getContent() ?? '') });
      this.showDraftToast('Copied to clipboard!');

      // Draft intentionally NOT cleared — persists until user explicitly clears it,
      // TTL expires (12h), or content is inserted into a field (classic mode).
      // This lets users re-copy, paste into multiple fields, or recover from mistakes.

      // Brief delay for toast visibility before closing
      setTimeout(() => this.close(), 300);
    } catch (error) {
      log.error('Copy failed:', error);
      this.showDraftToast('Failed to copy to clipboard');
    }
  }

  /**
   * Handle Escape key press.
   * In toolbar mode with esc-copy enabled: copies content and closes.
   * Otherwise: just closes.
   */
  private async handleEscape(): Promise<void> {
    // Esc closes the Preview's @mention popup first, instead of the whole composer
    if (this.preview?.closeMentionPopup()) return;

    if (this.toolbarMode && this.editor?.getContent().trim()) {
      try {
        const settings = await StateManager.loadSettings();
        if (settings.escCopyEnabled) {
          trackEvent('esc_copy');
          trackEvent('shortcut_used', { shortcut: 'esc_copy' });
          await this.copyAndClose();
          return;
        }
      } catch { /* fall through to normal close */ }
    }
    this.close();
  }

  /**
   * Close composer
   */
  close(): void {
    // Track session duration and mode
    if (this.openedAt > 0) {
      trackEvent('composer_close', {
        session_duration_ms: Date.now() - this.openedAt,
        mode: this.toolbarMode ? 'toolbar' : 'classic',
        preview_edits: this.previewEditCount
      });
    }

    this.isClosed = true;

    // Remove toolbar placeholder element
    if (this.targetField.id === 'sn-composer-toolbar') {
      try { this.targetField.remove(); } catch {}
    }

    // Each step wrapped individually so a failure in one doesn't skip the rest.
    // The most critical step (injector.cleanup) MUST run to remove the DOM overlay.
    try { this.stopAutoSave(); } catch (e) { log.warn('stopAutoSave failed:', e); }
    try { clearMentionCache(); } catch (e) { log.warn('clearMentionCache failed:', e); }
    try { clearKBCache(); } catch (e) { log.warn('clearKBCache failed:', e); }
    try { ServiceNowContextDetector.clearUserCache(); } catch (e) { log.warn('clearUserCache failed:', e); }
    // NOTE: We intentionally do NOT destroy the spell checker here.
    // Keeping the nspell dictionary in memory (~551KB) avoids re-fetching
    // and re-parsing on every composer open. The engine persists until page unload.
    try { this.hidePasteFromClaudeButton(); } catch (e) { log.warn('hidePasteFromClaudeButton cleanup failed:', e); }
    try { this.claudeChat?.destroy(); this.claudeChat = null; } catch (e) { log.warn('claudeChat cleanup failed:', e); }
    try { this.contextPanel?.destroy(); this.contextPanel = null; } catch (e) { log.warn('contextPanel cleanup failed:', e); }
    try { this.editor = this.cleanupComponent(this.editor); } catch (e) { log.warn('editor cleanup failed:', e); }
    try { this.preview = this.cleanupComponent(this.preview); } catch (e) { log.warn('preview cleanup failed:', e); }
    try { this.toolbar = this.cleanupComponent(this.toolbar); } catch (e) { log.warn('toolbar cleanup failed:', e); }
    try { this.shortcuts = this.cleanupComponent(this.shortcuts); } catch (e) { log.warn('shortcuts cleanup failed:', e); }
    try { this.injector.cleanup(); } catch (e) { log.warn('injector cleanup failed:', e); }

    // Ask the page-bridge to restore focus to the element saved before open()
    // Uses setTimeout(0) internally to defer after all cleanup completes
    document.dispatchEvent(new CustomEvent('sn-composer:restore-focus'));

    this.shadowRoot = null;
    this.modal = null;
    this.syncFieldSelector = null;
    this.currentUserInfo = null;
    this.caseContext = null;
    this.pendingTemplateInsert = null;
    this.fieldDrafts.clear();
    this.currentSyncFieldType = '';
  }

  /**
   * Import existing content from the target field.
   * For bridge fields (CWF closed shadow DOM), skip import entirely —
   * the placeholder div has no content, and the actual field behind the
   * closed shadow root may contain stale data from a different record tab.
   */
  private importFieldContent(): void {
    if (!this.editor) return;

    // Bridge fields: never import from the placeholder or the underlying field.
    // Content comes exclusively from drafts (restoreDraft), not from the SN field.
    // Toolbar mode: no target field to import from — editor starts empty
    if (this.toolbarMode) {
      this.editor.setContent('');
      if (this.preview) this.preview.clear();
      return;
    }

    // Debug logging
    log.debug('Target field:', this.targetField);
    log.debug('Target field tagName:', this.targetField.tagName);
    log.debug('Target field id:', this.targetField.id);

    const fieldContent = ServiceNowDOMManipulator.getFieldValue(this.targetField);
    log.debug('Field content retrieved:', fieldContent);

    if (!fieldContent || !fieldContent.trim()) {
      log.debug('No content to import (empty or whitespace only)');
      this.editor.setContent('');
      if (this.preview) {
        this.preview.clear();
      }
      return;
    }

    try {
      // Extract content from [code]...[/code] wrapper if present
      let content = fieldContent;
      const codeMatch = content.match(/\[code\]([\s\S]*?)\[\/code\]/i);
      if (codeMatch) {
        content = codeMatch[1];
      }

      // Check if content looks like HTML (contains tags)
      const hasHtmlTags = /<[^>]+>/.test(content);

      if (hasHtmlTags) {
        // Convert HTML to markdown
        const markdown = MarkdownConverter.htmlToMarkdown(content);
        this.editor.setContent(markdown);
      } else {
        // Plain text - use as-is
        this.editor.setContent(content);
      }

      // Update preview
      this.updatePreview(this.editor.getContent());

      log.debug('Imported existing field content');
    } catch (error) {
      log.error('Failed to import field content:', error);
    }
  }

  /**
   * Get current content
   */
  getContent(): string {
    return this.editor ? this.editor.getContent() : '';
  }

  /**
   * Set content
   */
  setContent(markdown: string): void {
    if (this.editor) {
      this.editor.setContent(markdown);
    }
  }

  // ============================================
  // Template Management Methods
  // ============================================

  /**
   * Setup templates functionality
   */
  private async setupTemplates(): Promise<void> {
    if (!this.shadowRoot) return;

    // Load templates
    await this.templateManager.loadTemplates();

    // Setup templates panel close button
    const closeBtn = this.shadowRoot.querySelector('#templates-close-btn');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => this.hideTemplatesPanel());
    }

    // Setup "Save Current as Template" button
    const saveCurrentBtn = this.shadowRoot.querySelector('#templates-save-current-btn');
    if (saveCurrentBtn) {
      saveCurrentBtn.addEventListener('click', () => this.showSaveTemplateForm());
    }

    // Setup template form close button
    const formCloseBtn = this.shadowRoot.querySelector('#template-form-close-btn');
    if (formCloseBtn) {
      formCloseBtn.addEventListener('click', () => this.hideSaveTemplateForm());
    }

    // Setup template form cancel button
    const cancelBtn = this.shadowRoot.querySelector('#template-cancel-btn');
    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => this.hideSaveTemplateForm());
    }

    // Setup template form save button
    const saveBtn = this.shadowRoot.querySelector('#template-save-btn');
    if (saveBtn) {
      saveBtn.addEventListener('click', () => this.saveCurrentAsTemplate());
    }

    // Setup template content input change listener (to detect variables)
    const contentInput = this.shadowRoot.querySelector('#template-content-input') as HTMLTextAreaElement;
    if (contentInput) {
      contentInput.addEventListener('input', () => this.updateVariablesInfo());
    }

    // Setup variable prompt cancel button
    const variableCancelBtn = this.shadowRoot.querySelector('#variable-cancel-btn');
    if (variableCancelBtn) {
      variableCancelBtn.addEventListener('click', () => this.hideVariablePrompt());
    }

    // Setup variable prompt insert button
    const variableInsertBtn = this.shadowRoot.querySelector('#variable-insert-btn');
    if (variableInsertBtn) {
      variableInsertBtn.addEventListener('click', () => this.insertTemplateWithVariables());
    }
  }

  /**
   * Show templates panel
   */
  private showTemplatesPanel(): void {
    if (!this.shadowRoot) return;

    const panel = this.shadowRoot.querySelector('#templates-panel') as HTMLElement;
    if (panel) {
      this.renderTemplatesList();
      panel.style.display = 'flex';
    }
  }

  /**
   * Hide templates panel
   */
  private hideTemplatesPanel(): void {
    if (!this.shadowRoot) return;

    const panel = this.shadowRoot.querySelector('#templates-panel') as HTMLElement;
    if (panel) {
      panel.style.display = 'none';
    }
  }

  /**
   * Render templates list in the panel
   */
  private renderTemplatesList(): void {
    if (!this.shadowRoot) return;

    const listContainer = this.shadowRoot.querySelector('#templates-list') as HTMLElement;
    if (!listContainer) return;

    const templates = this.templateManager.getAll();

    if (templates.length === 0) {
      listContainer.innerHTML = '<div class="templates-empty">No templates yet. Save your first template!</div>';
      return;
    }

    // Sort by most used
    const sortedTemplates = [...templates].sort((a, b) => b.useCount - a.useCount);

    listContainer.innerHTML = sortedTemplates.map(template => `
      <div class="template-item" data-template-id="${template.id}">
        <div class="template-item-info">
          <div class="template-item-name">${this.escapeHtml(template.name)}</div>
          <div class="template-item-meta">
            ${template.variables.length > 0 ? `Variables: ${template.variables.join(', ')}` : 'No variables'}
            ${template.useCount > 0 ? ` · Used ${template.useCount}x` : ''}
          </div>
        </div>
        <div class="template-item-actions">
          <button class="template-action-btn edit" data-action="edit" title="Edit">✏️</button>
          <button class="template-action-btn delete" data-action="delete" title="Delete">🗑️</button>
        </div>
      </div>
    `).join('');

    // Add click handlers
    listContainer.querySelectorAll('.template-item').forEach(item => {
      const templateId = item.getAttribute('data-template-id');
      if (!templateId) return;

      // Click on item to insert
      item.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.closest('.template-action-btn')) return; // Ignore action button clicks
        this.insertUserTemplate(templateId);
      });

      // Edit button
      const editBtn = item.querySelector('[data-action="edit"]');
      if (editBtn) {
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.showEditTemplateForm(templateId);
        });
      }

      // Delete button
      const deleteBtn = item.querySelector('[data-action="delete"]');
      if (deleteBtn) {
        deleteBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.deleteTemplate(templateId);
        });
      }
    });
  }

  /**
   * Show save template form
   */
  private showSaveTemplateForm(): void {
    if (!this.shadowRoot || !this.editor) return;

    this.hideTemplatesPanel();

    const formPanel = this.shadowRoot.querySelector('#template-form-panel') as HTMLElement;
    const titleEl = this.shadowRoot.querySelector('#template-form-title');
    const nameInput = this.shadowRoot.querySelector('#template-name-input') as HTMLInputElement;
    const contentInput = this.shadowRoot.querySelector('#template-content-input') as HTMLTextAreaElement;

    if (!formPanel || !nameInput || !contentInput) return;

    // Reset form
    this.currentEditingTemplateId = null;
    if (titleEl) titleEl.textContent = 'Save as Template';
    nameInput.value = '';
    contentInput.value = this.editor.getContent();

    // Update variables info
    this.updateVariablesInfo();

    formPanel.style.display = 'flex';
    nameInput.focus();
  }

  /**
   * Show edit template form
   */
  private showEditTemplateForm(templateId: string): void {
    if (!this.shadowRoot) return;

    const template = this.templateManager.getById(templateId);
    if (!template) return;

    this.hideTemplatesPanel();

    const formPanel = this.shadowRoot.querySelector('#template-form-panel') as HTMLElement;
    const titleEl = this.shadowRoot.querySelector('#template-form-title');
    const nameInput = this.shadowRoot.querySelector('#template-name-input') as HTMLInputElement;
    const contentInput = this.shadowRoot.querySelector('#template-content-input') as HTMLTextAreaElement;

    if (!formPanel || !nameInput || !contentInput) return;

    // Set form for editing
    this.currentEditingTemplateId = templateId;
    if (titleEl) titleEl.textContent = 'Edit Template';
    nameInput.value = template.name;
    contentInput.value = template.content;

    // Update variables info
    this.updateVariablesInfo();

    formPanel.style.display = 'flex';
    nameInput.focus();
  }

  /**
   * Hide save template form
   */
  private hideSaveTemplateForm(): void {
    if (!this.shadowRoot) return;

    const formPanel = this.shadowRoot.querySelector('#template-form-panel') as HTMLElement;
    if (formPanel) {
      formPanel.style.display = 'none';
    }
    this.currentEditingTemplateId = null;
  }

  /**
   * Update variables info display
   */
  private updateVariablesInfo(): void {
    if (!this.shadowRoot) return;

    const contentInput = this.shadowRoot.querySelector('#template-content-input') as HTMLTextAreaElement;
    const variablesInfo = this.shadowRoot.querySelector('#template-variables-info') as HTMLElement;
    const variablesList = this.shadowRoot.querySelector('#template-variables-list');

    if (!contentInput || !variablesInfo || !variablesList) return;

    const variables = this.templateManager.extractVariables(contentInput.value);

    if (variables.length > 0) {
      variablesList.textContent = variables.map(v => `{{${v}}}`).join(', ');
      variablesInfo.style.display = 'block';
    } else {
      variablesInfo.style.display = 'none';
    }
  }

  /**
   * Save current content as template
   */
  private async saveCurrentAsTemplate(): Promise<void> {
    if (!this.shadowRoot) return;

    const nameInput = this.shadowRoot.querySelector('#template-name-input') as HTMLInputElement;
    const contentInput = this.shadowRoot.querySelector('#template-content-input') as HTMLTextAreaElement;

    if (!nameInput || !contentInput) return;

    const name = nameInput.value.trim();
    const content = contentInput.value.trim();

    if (!name) {
      this.showToast('Please enter a template name', 'error');
      nameInput.focus();
      return;
    }

    if (!content) {
      this.showToast('Template content cannot be empty', 'error');
      contentInput.focus();
      return;
    }

    try {
      if (this.currentEditingTemplateId) {
        // Update existing template
        await this.templateManager.updateTemplate(this.currentEditingTemplateId, { name, content });
        this.showToast('Template updated!', 'success');
      } else {
        // Create new template
        if (!this.templateManager.canAddMore()) {
          this.showToast(`Maximum ${TEMPLATE_CONFIG.MAX_TEMPLATES} templates allowed. Delete one to add more.`, 'error');
          return;
        }
        await this.templateManager.createTemplate(name, content);
        this.showToast('Template saved!', 'success');
      }

      this.hideSaveTemplateForm();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to save template';
      this.showToast(message, 'error');
    }
  }

  /**
   * Delete a template
   */
  private async deleteTemplate(templateId: string): Promise<void> {
    const template = this.templateManager.getById(templateId);
    if (!template) return;

    if (!confirm(`Delete template "${template.name}"?`)) return;

    try {
      await this.templateManager.deleteTemplate(templateId);
      this.renderTemplatesList();
      this.showToast('Template deleted', 'success');
    } catch (error) {
      this.showToast('Failed to delete template', 'error');
    }
  }

  /**
   * Insert a user template (handles variables if needed)
   */
  private async insertUserTemplate(templateId: string): Promise<void> {
    const template = this.templateManager.getById(templateId);
    if (!template) return;

    if (template.variables.length > 0) {
      // Show variable prompt
      this.pendingTemplateInsert = template;
      this.showVariablePrompt(template);
    } else {
      // Insert directly
      this.insertTemplateContent(template.content);
      await this.templateManager.incrementUseCount(templateId);
      trackEvent('template_use');
      this.hideTemplatesPanel();
    }
  }

  /**
   * Show variable prompt modal
   */
  private showVariablePrompt(template: Template): void {
    if (!this.shadowRoot) return;

    this.hideTemplatesPanel();

    const overlay = this.shadowRoot.querySelector('#variable-prompt-overlay') as HTMLElement;
    const content = this.shadowRoot.querySelector('#variable-prompt-content') as HTMLElement;

    if (!overlay || !content) return;

    // Get variable info with defaults
    const variableInfo = this.templateManager.extractVariableInfo(template.content);

    // Generate input fields. Names and defaults are free text from the template ({{name|default}}),
    // so every one is escaped, in element content and in attribute values alike.
    content.innerHTML = variableInfo.map(({ name, defaultValue }) => {
      const safeName = this.escapeHtml(name);
      const label = this.formatVariableName(name);
      const placeholder = defaultValue || `Enter ${label.toLowerCase()}...`;
      return `
      <div class="variable-input-group">
        <label for="var-${safeName}">
          ${this.escapeHtml(label)}
          ${defaultValue ? `<span class="default-hint">(default: ${this.escapeHtml(defaultValue)})</span>` : ''}
        </label>
        <input type="text" id="var-${safeName}" data-variable="${safeName}"
               placeholder="${this.escapeHtml(placeholder)}"
               value="">
      </div>
    `;
    }).join('');

    overlay.style.display = 'flex';

    // Focus first input
    const firstInput = content.querySelector('input') as HTMLInputElement;
    if (firstInput) firstInput.focus();
  }

  /**
   * Hide variable prompt modal
   */
  private hideVariablePrompt(): void {
    if (!this.shadowRoot) return;

    const overlay = this.shadowRoot.querySelector('#variable-prompt-overlay') as HTMLElement;
    if (overlay) {
      overlay.style.display = 'none';
    }
    this.pendingTemplateInsert = null;
  }

  /**
   * Insert template with variables filled in
   */
  private async insertTemplateWithVariables(): Promise<void> {
    if (!this.shadowRoot || !this.pendingTemplateInsert) return;

    const template = this.pendingTemplateInsert;
    const content = this.shadowRoot.querySelector('#variable-prompt-content') as HTMLElement;

    if (!content) return;

    // Collect variable values
    const values: TemplateVariable[] = [];
    const inputs = content.querySelectorAll('input[data-variable]');

    inputs.forEach(input => {
      const inputEl = input as HTMLInputElement;
      const name = inputEl.getAttribute('data-variable');
      if (name) {
        // Use placeholder (which contains default) if value is empty
        const value = inputEl.value || inputEl.placeholder.replace(/^Enter .+\.\.\.$/, '');
        values.push({ name, value });
      }
    });

    // Process template
    const processedContent = this.templateManager.processTemplate(template, values);

    // Insert into editor
    this.insertTemplateContent(processedContent);
    await this.templateManager.incrementUseCount(template.id);
    trackEvent('template_use');

    this.hideVariablePrompt();
  }

  /**
   * Insert template content into editor at cursor position
   */
  private insertTemplateContent(content: string): void {
    if (!this.editor) return;

    const selection = this.editor.getSelection();
    this.editor.insertText(content, selection.from, selection.to);
  }

  /**
   * Format variable name for display (snake_case to Title Case)
   */
  private formatVariableName(name: string): string {
    return name
      .replace(/_/g, ' ')
      .replace(/\b\w/g, c => c.toUpperCase());
  }

  /**
   * Escape HTML for safe display, in element content or a quoted attribute value
   * (quotes are escaped too, which textContent → innerHTML does not do).
   */
  private escapeHtml(text: string): string {
    return escapeHtml(text);
  }

  /**
   * Show toast notification
   */
  private showToast(message: string, type: 'success' | 'error' = 'success'): void {
    if (!this.shadowRoot) return;

    // Remove existing toast
    const existingToast = this.shadowRoot.querySelector('.toast');
    if (existingToast) existingToast.remove();

    // Create new toast
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;

    // Add to shadow root (inside the content area)
    const contentArea = this.shadowRoot.querySelector('.composer-content');
    if (contentArea) {
      contentArea.appendChild(toast);
    }

    // Auto-remove after 3 seconds
    setTimeout(() => toast.remove(), 3000);
  }
}
