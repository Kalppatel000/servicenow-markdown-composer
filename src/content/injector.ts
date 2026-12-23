/**
 * UI Injector
 *
 * Injects composer overlay with shadow DOM for style isolation
 */

import { COMPOSER_OVERLAY_ID } from '../shared/config';

export class UIInjector {
  private overlay: HTMLElement | null = null;
  private shadowRoot: ShadowRoot | null = null;

  /**
   * Inject composer overlay into page
   */
  inject(): { overlay: HTMLElement; shadowRoot: ShadowRoot; modal: HTMLElement } {
    // Create overlay container
    this.overlay = document.createElement('div');
    this.overlay.id = COMPOSER_OVERLAY_ID;
    this.overlay.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(0, 0, 0, 0.5);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 999999;
      animation: fadeIn 0.2s ease-out;
    `;

    // Attach shadow DOM for style isolation
    this.shadowRoot = this.overlay.attachShadow({ mode: 'closed' });

    // Inject styles into shadow DOM
    const styleElement = this.createStyles();
    this.shadowRoot.appendChild(styleElement);

    // Create modal structure
    const modal = this.createModal();
    this.shadowRoot.appendChild(modal);

    // Stop keyboard events from propagating to external extensions (e.g., SNUtils)
    // Uses bubble phase so events reach shadow DOM first (shortcuts + CodeMirror work),
    // then get stopped before reaching document (where SNUtils listens for "/")
    for (const eventType of ['keydown', 'keyup', 'keypress'] as const) {
      this.overlay.addEventListener(eventType, (e: KeyboardEvent) => {
        e.stopPropagation();
      });
    }

    // Append to body
    document.body.appendChild(this.overlay);

    return {
      overlay: this.overlay,
      shadowRoot: this.shadowRoot,
      modal: modal
    };
  }

  /**
   * Create styles element with all CSS
   */
  private createStyles(): HTMLStyleElement {
    const style = document.createElement('style');
    style.textContent = `
      /* Theme Variables - Light Mode (Default) */
      :host {
        --bg-primary: #ffffff;
        --bg-secondary: #f6f8fa;
        --bg-tertiary: #eef1f4;
        --bg-hover: #eaeef2;
        --border-color: #d0d7de;
        --border-light: rgba(255, 255, 255, 0.2);
        --text-primary: #24292f;
        --text-secondary: #57606a;
        --text-muted: #656d76;
        --accent-color: #0969da;
        --accent-hover: #0860c4;
        --danger-color: #cf222e;
        --shadow-color: rgba(0, 0, 0, 0.12);
        --shadow-heavy: rgba(0, 0, 0, 0.2);
        --code-bg: #f6f8fa;
        --highlight-bg: #fff8c5;
        --modal-backdrop: rgba(0, 0, 0, 0.5);
        --ctx-str-color: #9a6700;
        --ctx-comment-color: #1a7f37;
        --ctx-csat-color: #8250df;
      }

      /* Theme Variables - Dark Mode */
      :host(.dark-theme) {
        --bg-primary: #0d1117;
        --bg-secondary: #161b22;
        --bg-tertiary: #21262d;
        --bg-hover: #30363d;
        --border-color: #30363d;
        --border-light: rgba(255, 255, 255, 0.1);
        --text-primary: #e6edf3;
        --text-secondary: #8b949e;
        --text-muted: #8b949e;
        --accent-color: #58a6ff;
        --accent-hover: #79b8ff;
        --danger-color: #f85149;
        --shadow-color: rgba(0, 0, 0, 0.3);
        --shadow-heavy: rgba(0, 0, 0, 0.5);
        --code-bg: #161b22;
        --highlight-bg: #634d00;
        --modal-backdrop: rgba(0, 0, 0, 0.7);
        --ctx-str-color: #d29922;
        --ctx-comment-color: #3fb950;
        --ctx-csat-color: #a371f7;
      }

      /* Toolbar Styles */
      .composer-toolbar {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 8px 12px;
        background: var(--bg-secondary);
        border-bottom: 1px solid var(--border-color);
        flex-wrap: nowrap;
        overflow-x: auto;
        overflow-y: hidden;
        min-height: 44px;
        cursor: grab;
        user-select: none;
        -webkit-overflow-scrolling: touch;
      }

      /* Custom scrollbar for better UX */
      .composer-toolbar::-webkit-scrollbar {
        height: 6px;
      }

      .composer-toolbar::-webkit-scrollbar-track {
        background: transparent;
      }

      .composer-toolbar::-webkit-scrollbar-thumb {
        background: var(--border-color);
        border-radius: 3px;
      }

      .composer-toolbar::-webkit-scrollbar-thumb:hover {
        background: var(--text-muted);
      }

      .toolbar-button {
        padding: 6px 10px;
        border: 1px solid var(--border-color);
        background: var(--bg-primary);
        color: var(--text-primary);
        border-radius: 4px;
        cursor: pointer;
        font-size: 14px;
        transition: all 0.15s ease;
        font-family: inherit;
      }

      .toolbar-button:hover {
        background: var(--accent-color);
        color: white;
        border-color: var(--accent-color);
      }

      .toolbar-button:active {
        transform: translateY(1px);
      }

      @media (max-width: 768px) {
        .toolbar-button {
          padding: 4px 8px;
          font-size: 12px;
          flex-shrink: 0;
          white-space: nowrap;
        }
      }

      /* Toolbar Groups */
      .toolbar-group {
        display: flex;
        align-items: center;
        gap: 4px;
      }

      .toolbar-divider {
        width: 1px;
        height: 24px;
        background: var(--border-color);
        margin: 0 6px;
        flex-shrink: 0;
      }

      /* Editor Pane Styles */
      .editor-container {
        overflow: auto;
        min-width: 0;
      }

      .editor-pane {
        min-width: 0;
        flex: 1 1 50% !important;
      }

      .editor-pane .cm-editor {
        height: 100%;
      }

      .editor-pane .cm-scroller {
        overflow: auto;
      }

      .editor-pane .cm-content {
        font-family: "SF Mono", Monaco, Consolas, "Courier New", monospace;
        font-size: 14px;
        line-height: 1.6;
        padding: 16px;
        white-space: pre-wrap;
        word-wrap: break-word;
        overflow-wrap: break-word;
      }

      .editor-pane .cm-line {
        padding-left: 4px;
        white-space: pre-wrap;
        word-wrap: break-word;
        overflow-wrap: break-word;
      }

      .editor-pane .cm-gutters {
        background-color: var(--bg-secondary);
        border-right: 1px solid var(--border-color);
        color: var(--text-muted);
      }

      .editor-pane .cm-activeLineGutter {
        background-color: var(--bg-hover);
      }

      /* Preview Pane Styles line-height: 1.6; */
      .preview-pane {
        color: var(--text-primary);
        word-wrap: break-word;
        overflow-wrap: break-word;
        min-width: 0;
        flex: 1 1 50% !important;
        overflow: auto;
      }

      .preview-pane h1, .preview-pane h2, .preview-pane h3,
      .preview-pane h4, .preview-pane h5, .preview-pane h6 {
        margin-top: 24px;
        margin-bottom: 16px;
        font-weight: 600;
        line-height: 1.25;
        color: var(--text-primary);
      }

      /* No rule under H1/H2: it isn't part of the posted comment, so the Preview shouldn't draw it */
      .preview-pane h1 { font-size: 2em; }
      .preview-pane h2 { font-size: 1.5em; }

      .preview-pane h3 { font-size: 1.25em; }
      .preview-pane h4 { font-size: 1em; }
      .preview-pane h5 { font-size: 0.875em; }
      .preview-pane h6 { font-size: 0.85em; color: var(--text-muted); }

      .preview-pane p {
        margin-top: 0;
        margin-bottom: 16px;
        word-wrap: break-word;
        overflow-wrap: break-word;
      }

      .preview-pane strong {
        font-weight: 600;
      }

      .preview-pane code {
        background-color: var(--code-bg);
        padding: 2px 6px;
        border-radius: 3px;
        font-family: "SF Mono", Monaco, Consolas, monospace;
        font-size: 0.9em;
        word-wrap: break-word;
        overflow-wrap: break-word;
        color: var(--text-primary);
      }

      .preview-pane pre {
        background-color: var(--code-bg);
        border: 1px solid var(--border-color);
        padding: 16px;
        border-radius: 6px;
        overflow-x: auto;
        margin: 16px 0;
        white-space: pre-wrap;
        word-wrap: break-word;
        overflow-wrap: break-word;
        color: var(--text-primary);
      }

      .preview-pane pre code {
        background: none;
        padding: 0;
        font-size: inherit;
      }

      .preview-pane ul, .preview-pane ol {
        padding-left: 2em;
        margin: 16px 0;
      }

      .preview-pane li {
        margin: 4px 0;
      }

      .preview-pane table {
        border-collapse: collapse;
        width: 100%;
        margin: 16px 0;
        border: 1px solid var(--border-color);
        table-layout: auto;
        overflow-x: auto;
        display: block;
      }

      .preview-pane th, .preview-pane td {
        border: 1px solid var(--border-color);
        padding: 8px 12px;
        text-align: left;
        word-wrap: break-word;
        overflow-wrap: break-word;
      }

      .preview-pane th {
        background: var(--bg-secondary);
        font-weight: 600;
      }

      .preview-pane blockquote {
        padding: 0 1em;
        color: var(--text-muted);
        border-left: 4px solid var(--border-color);
        margin: 16px 0;
      }

      .preview-pane hr {
        border: none;
        border-top: 1px solid var(--border-color);
        margin: 24px 0;
      }

      .preview-pane a {
        color: var(--accent-color);
        text-decoration: none;
      }

      .preview-pane a:hover {
        text-decoration: underline;
      }

      .preview-pane img {
        max-width: 100%;
        height: auto;
      }

      /* Image resize UI styles */
      .sn-image-wrapper {
        position: relative;
        display: inline-block;
        max-width: 100%;
        margin: 8px 0;
      }

      .sn-image-wrapper img {
        max-width: 100%;
        height: auto;
        display: block;
      }

      .sn-image-resize-handle {
        position: absolute;
        width: 16px;
        height: 16px;
        background: var(--accent-color);
        border: 2px solid white;
        bottom: -8px;
        right: -8px;
        cursor: nwse-resize;
        border-radius: 3px;
        box-shadow: 0 2px 8px var(--shadow-color);
        opacity: 0;
        transition: opacity 0.2s ease;
        z-index: 101;
      }

      .sn-image-wrapper:hover .sn-image-resize-handle {
        opacity: 1;
      }

      .sn-image-toolbar {
        position: absolute;
        top: -44px;
        left: 0;
        display: flex;
        gap: 4px;
        background: var(--bg-primary);
        border: 1px solid var(--border-color);
        border-radius: 6px;
        padding: 6px;
        box-shadow: 0 4px 12px var(--shadow-color);
        opacity: 0;
        transition: opacity 0.2s ease;
        z-index: 100;
      }

      .sn-image-wrapper:hover .sn-image-toolbar {
        opacity: 1;
      }

      .preview-pane del {
        text-decoration: line-through;
      }

      /* Additional composer styles */
      @keyframes fadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
      }

      @keyframes slideIn {
        from {
          transform: translateY(-20px);
          opacity: 0;
        }
        to {
          transform: translateY(0);
          opacity: 1;
        }
      }

      /* Templates Panel Styles */
      .templates-panel {
        position: absolute;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        width: 400px;
        max-height: 500px;
        background: var(--bg-primary);
        border: 1px solid var(--border-color);
        border-radius: 8px;
        box-shadow: 0 8px 24px var(--shadow-heavy);
        z-index: 200;
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }

      .templates-panel-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 12px 16px;
        border-bottom: 1px solid var(--border-color);
        font-weight: 600;
        font-size: 14px;
        color: var(--text-primary);
        background: var(--bg-secondary);
      }

      .templates-close-btn {
        background: none;
        border: none;
        font-size: 20px;
        cursor: pointer;
        color: var(--text-muted);
        padding: 0;
        line-height: 1;
      }

      .templates-close-btn:hover {
        color: var(--text-primary);
      }

      .templates-list {
        flex: 1;
        overflow-y: auto;
        max-height: 300px;
        background: var(--bg-primary);
      }

      .template-item {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 10px 16px;
        cursor: pointer;
        border-bottom: 1px solid var(--border-color);
        transition: background 0.15s ease;
      }

      .template-item:hover {
        background: var(--bg-secondary);
      }

      .template-item-info {
        flex: 1;
        min-width: 0;
      }

      .template-item-name {
        font-size: 14px;
        color: var(--text-primary);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .template-item-meta {
        font-size: 11px;
        color: var(--text-muted);
        margin-top: 2px;
      }

      .template-item-actions {
        display: flex;
        gap: 4px;
        opacity: 0;
        transition: opacity 0.15s ease;
      }

      .template-item:hover .template-item-actions {
        opacity: 1;
      }

      .template-action-btn {
        background: none;
        border: none;
        padding: 4px 8px;
        cursor: pointer;
        border-radius: 4px;
        font-size: 12px;
        color: var(--text-muted);
      }

      .template-action-btn:hover {
        background: var(--bg-hover);
        color: var(--text-primary);
      }

      .template-action-btn.delete:hover {
        background: #ffebe9;
        color: var(--danger-color);
      }

      :host(.dark-theme) .template-action-btn.delete:hover {
        background: #3d1e20;
      }

      .templates-empty {
        padding: 32px 16px;
        text-align: center;
        color: var(--text-muted);
        font-size: 13px;
      }

      .templates-panel-footer {
        padding: 12px 16px;
        border-top: 1px solid var(--border-color);
        background: var(--bg-secondary);
        display: flex;
        gap: 8px;
      }

      .templates-panel-footer button {
        flex: 1;
        padding: 8px 12px;
        border-radius: 6px;
        font-size: 13px;
        cursor: pointer;
        border: 1px solid var(--border-color);
        background: var(--bg-primary);
        color: var(--text-primary);
        transition: all 0.15s ease;
      }

      .templates-panel-footer button:hover {
        background: var(--bg-secondary);
      }

      .templates-panel-footer button.primary {
        background: var(--accent-color);
        color: white;
        border-color: var(--accent-color);
      }

      .templates-panel-footer button.primary:hover {
        background: var(--accent-hover);
      }

      /* Template Form Styles */
      .template-form {
        padding: 16px;
        background: var(--bg-primary);
      }

      .template-form-title {
        font-weight: 600;
        font-size: 14px;
        color: var(--text-primary);
        margin-bottom: 12px;
      }

      .template-form-group {
        margin-bottom: 12px;
      }

      .template-form-group label {
        display: block;
        font-size: 13px;
        color: var(--text-muted);
        margin-bottom: 4px;
      }

      .template-form-group input,
      .template-form-group textarea {
        width: 100%;
        padding: 8px 12px;
        border: 1px solid var(--border-color);
        border-radius: 6px;
        font-size: 14px;
        font-family: inherit;
        box-sizing: border-box;
        background: var(--bg-primary);
        color: var(--text-primary);
      }

      .template-form-group textarea {
        font-family: "SF Mono", Monaco, Consolas, monospace;
        font-size: 12px;
        line-height: 1.5;
        resize: vertical;
        min-height: 100px;
      }

      .template-form-group input:focus,
      .template-form-group textarea:focus {
        outline: none;
        border-color: var(--accent-color);
        box-shadow: 0 0 0 3px rgba(9, 105, 218, 0.1);
      }

      .template-variables-info {
        font-size: 12px;
        color: var(--text-muted);
        margin-top: 8px;
        padding: 8px;
        background: var(--bg-secondary);
        border-radius: 4px;
      }

      .template-variables-info strong {
        color: var(--text-primary);
      }

      .template-form-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        margin-top: 16px;
      }

      /* Variable Prompt Modal */
      .variable-prompt-overlay {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
        background: var(--modal-backdrop);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 300;
      }

      .variable-prompt-modal {
        width: 360px;
        background: var(--bg-primary);
        border-radius: 8px;
        box-shadow: 0 8px 32px var(--shadow-heavy);
        overflow: hidden;
      }

      .variable-prompt-header {
        padding: 12px 16px;
        font-weight: 600;
        font-size: 14px;
        color: var(--text-primary);
        border-bottom: 1px solid var(--border-color);
        background: var(--bg-secondary);
      }

      .variable-prompt-content {
        padding: 16px;
        max-height: 300px;
        overflow-y: auto;
        background: var(--bg-primary);
      }

      .variable-input-group {
        margin-bottom: 12px;
      }

      .variable-input-group:last-child {
        margin-bottom: 0;
      }

      .variable-input-group label {
        display: block;
        font-size: 13px;
        color: var(--text-primary);
        margin-bottom: 4px;
        font-weight: 500;
      }

      .variable-input-group label .default-hint {
        font-weight: 400;
        color: var(--text-muted);
        font-size: 12px;
      }

      .variable-input-group input {
        width: 100%;
        padding: 8px 12px;
        border: 1px solid var(--border-color);
        border-radius: 6px;
        font-size: 14px;
        box-sizing: border-box;
        background: var(--bg-primary);
        color: var(--text-primary);
      }

      .variable-input-group input:focus {
        outline: none;
        border-color: var(--accent-color);
        box-shadow: 0 0 0 3px rgba(9, 105, 218, 0.1);
      }

      .variable-prompt-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        padding: 12px 16px;
        border-top: 1px solid var(--border-color);
        background: var(--bg-secondary);
      }

      .variable-prompt-actions button {
        padding: 8px 16px;
        border-radius: 6px;
        font-size: 13px;
        cursor: pointer;
        border: 1px solid var(--border-color);
        background: var(--bg-primary);
        color: var(--text-primary);
      }

      .variable-prompt-actions button:hover {
        background: var(--bg-secondary);
      }

      .variable-prompt-actions button.primary {
        background: var(--accent-color);
        color: white;
        border-color: var(--accent-color);
      }

      .variable-prompt-actions button.primary:hover {
        background: var(--accent-hover);
      }

      /* First-run Sync Field Prompt */
      .sync-field-prompt-overlay {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
        background: var(--modal-backdrop);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 350;
      }

      .sync-field-prompt-modal {
        width: 340px;
        background: var(--bg-primary);
        border-radius: 8px;
        box-shadow: 0 8px 32px var(--shadow-heavy);
        overflow: hidden;
      }

      .sync-field-prompt-header {
        padding: 12px 16px;
        font-weight: 600;
        font-size: 14px;
        color: var(--text-primary);
        border-bottom: 1px solid var(--border-color);
        background: var(--bg-secondary);
      }

      .sync-field-prompt-body {
        padding: 16px;
      }

      .sync-field-prompt-body p {
        margin: 0 0 12px 0;
        font-size: 13px;
        color: var(--text-primary);
      }

      .sync-field-prompt-body .sync-field-hint {
        margin: 12px 0 0 0;
        font-size: 12px;
        color: var(--text-muted);
      }

      .sync-field-options {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }

      .sync-field-option {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 14px;
        border: 1px solid var(--border-color);
        border-radius: 6px;
        background: var(--bg-primary);
        color: var(--text-primary);
        font-size: 14px;
        cursor: pointer;
        transition: border-color 0.15s, background 0.15s;
      }

      .sync-field-option:hover {
        border-color: var(--accent-color);
        background: var(--bg-secondary);
      }

      .sync-field-option-icon {
        font-size: 18px;
      }

      .sync-field-option-label {
        font-weight: 500;
      }

      /* Toast Notification */
      .toast {
        position: absolute;
        bottom: 80px;
        left: 50%;
        transform: translateX(-50%);
        padding: 10px 20px;
        background: var(--bg-tertiary);
        color: var(--text-primary);
        border-radius: 6px;
        font-size: 13px;
        z-index: 1100;
        animation: toastIn 0.3s ease-out;
        border: 1px solid var(--border-color);
      }

      .toast.success {
        background: #1a7f37;
        color: white;
        border-color: #1a7f37;
      }

      .toast.error {
        background: var(--danger-color);
        color: white;
        border-color: var(--danger-color);
      }

      .toast.confirm {
        display: flex;
        align-items: center;
        gap: 12px;
        background: var(--bg-tertiary);
        color: var(--text-primary);
        border: 1px solid var(--border-color);
        padding: 8px 16px;
      }

      .toast.confirm .toast-msg {
        font-size: 13px;
      }

      .toast.confirm .toast-actions {
        display: flex;
        gap: 6px;
      }

      .toast.confirm .toast-btn {
        padding: 3px 12px;
        border-radius: 4px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        border: none;
      }

      .toast.confirm .toast-btn-yes {
        background: var(--danger-color, #cf222e);
        color: white;
      }

      .toast.confirm .toast-btn-yes:hover {
        opacity: 0.9;
      }

      .toast.confirm .toast-btn-no {
        background: var(--bg-secondary, #f6f8fa);
        color: var(--text-primary);
        border: 1px solid var(--border-color);
      }

      .toast.confirm .toast-btn-no:hover {
        background: var(--bg-primary);
      }

      @keyframes toastIn {
        from {
          opacity: 0;
          transform: translateX(-50%) translateY(10px);
        }
        to {
          opacity: 1;
          transform: translateX(-50%) translateY(0);
        }
      }

      /* Split Button Group */
      .split-button-group {
        position: relative;
        display: inline-flex;
        border-radius: 6px;
      }

      .split-button-main {
        padding: 6px 16px;
        height: 34px;
        display: inline-flex;
        align-items: center;
        background: var(--accent-color);
        color: white;
        border: none;
        border-radius: 6px 0 0 6px;
        cursor: pointer;
        font-size: 13px;
        font-weight: 500;
        transition: background 0.15s ease;
      }

      .split-button-main:hover {
        background: var(--accent-hover);
      }

      .split-button-toggle {
        padding: 6px 10px;
        height: 34px;
        display: inline-flex;
        align-items: center;
        background: var(--accent-color);
        color: white;
        border: none;
        border-left: 1px solid var(--border-light);
        border-radius: 0 6px 6px 0;
        cursor: pointer;
        font-size: 10px;
        transition: background 0.15s ease;
      }

      .split-button-toggle:hover {
        background: var(--accent-hover);
      }

      /* Dropdown Menu */
      .split-button-dropdown {
        position: absolute;
        bottom: 100%;
        left: 0;
        min-width: 220px;
        background: var(--bg-primary);
        border: 1px solid var(--border-color);
        border-radius: 8px;
        box-shadow: 0 8px 24px var(--shadow-color);
        margin-bottom: 4px;
        z-index: 100;
        overflow: hidden;
      }

      .dropdown-item {
        display: flex;
        align-items: center;
        gap: 8px;
        width: 100%;
        padding: 10px 12px;
        background: none;
        border: none;
        text-align: left;
        cursor: pointer;
        font-size: 13px;
        color: var(--text-primary);
        transition: background 0.15s ease;
      }

      .dropdown-item:hover {
        background: var(--bg-secondary);
      }

      .dropdown-icon {
        font-size: 14px;
        width: 20px;
        text-align: center;
      }

      .dropdown-divider {
        height: 1px;
        background: var(--border-color);
        margin: 4px 0;
      }

      /* Sync Selector Group */
      .sync-selector-group {
        display: flex;
        align-items: center;
        gap: 8px;
        padding-right: 12px;
        border-right: 1px solid var(--border-color);
        margin-right: 8px;
      }

      .sync-selector-group label {
        font-size: 13px;
        color: var(--text-muted);
        white-space: nowrap;
      }

      .sync-selector-group select {
        padding: 6px 10px;
        height: 34px;
        border: 1px solid var(--border-color);
        border-radius: 4px;
        font-size: 13px;
        cursor: pointer;
        background: var(--bg-primary);
        color: var(--text-primary);
      }

      /* Secondary Action Buttons */
      .action-btn-secondary {
        padding: 6px 12px;
        height: 34px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: var(--bg-primary);
        border: 1px solid var(--border-color);
        border-radius: 6px;
        cursor: pointer;
        font-size: 13px;
        color: var(--text-primary);
        transition: all 0.15s ease;
      }

      .action-btn-secondary:hover {
        background: var(--bg-secondary);
      }

      /* Settings Modal Overlay */
      .settings-modal-overlay {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
        background: var(--modal-backdrop);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 1000;
        animation: fadeIn 0.15s ease-out;
      }

      .settings-modal {
        background: var(--bg-primary);
        border-radius: 12px;
        box-shadow: 0 16px 48px var(--shadow-heavy);
        width: 440px;
        max-width: 90%;
        display: flex;
        flex-direction: column;
        animation: slideIn 0.2s ease-out;
      }

      /* Modal Header */
      .settings-modal-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 16px 20px;
        border-bottom: 1px solid var(--border-color);
      }

      .settings-modal-title {
        font-weight: 600;
        font-size: 16px;
        color: var(--text-primary);
        margin: 0;
      }

      .settings-modal-close {
        background: none;
        border: none;
        font-size: 18px;
        color: var(--text-muted);
        cursor: pointer;
        padding: 4px 8px;
        border-radius: 4px;
        line-height: 1;
      }

      .settings-modal-close:hover {
        background: var(--bg-secondary);
        color: var(--text-primary);
      }

      /* Modal Body */
      .settings-modal-body {
        padding: 20px;
        display: flex;
        flex-direction: column;
        gap: 16px;
      }

      .settings-field-label {
        font-size: 13px;
        font-weight: 500;
        color: var(--text-primary);
        margin-bottom: 6px;
      }

      .settings-textarea {
        width: 100%;
        padding: 12px;
        border: 1px solid var(--border-color);
        border-radius: 6px;
        font-family: "SF Mono", Monaco, Consolas, monospace;
        font-size: 13px;
        line-height: 1.5;
        resize: vertical;
        min-height: 120px;
        box-sizing: border-box;
        background: var(--bg-primary);
        color: var(--text-primary);
      }

      .settings-textarea:focus {
        outline: none;
        border-color: var(--accent-color);
        box-shadow: 0 0 0 3px rgba(9, 105, 218, 0.1);
      }

      .settings-checkbox-label {
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: 14px;
        color: var(--text-primary);
        cursor: pointer;
      }

      .settings-checkbox-label input[type="checkbox"] {
        width: 16px;
        height: 16px;
        cursor: pointer;
        accent-color: var(--accent-color);
      }

      /* Settings tabs */
      .settings-tabs {
        display: flex;
        border-bottom: 1px solid var(--border-color);
        padding: 0 20px;
        gap: 0;
      }

      .settings-tab {
        padding: 10px 16px;
        font-size: 13px;
        font-weight: 500;
        color: var(--text-secondary);
        background: none;
        border: none;
        border-bottom: 2px solid transparent;
        cursor: pointer;
        margin-bottom: -1px;
        transition: color 0.15s ease, border-color 0.15s ease;
      }

      .settings-tab:hover {
        color: var(--text-primary);
      }

      .settings-tab.active {
        color: var(--accent-color);
        border-bottom-color: var(--accent-color);
        font-weight: 600;
      }

      .settings-tab-panel {
        display: none;
        flex-direction: column;
        gap: 16px;
      }

      .settings-tab-panel.active {
        display: flex;
      }

      /* Modal Footer */
      .settings-modal-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 16px 20px;
        border-top: 1px solid var(--border-color);
        background: var(--bg-secondary);
        border-radius: 0 0 12px 12px;
      }

      .settings-reset-link {
        background: none;
        border: none;
        color: var(--danger-color);
        font-size: 13px;
        cursor: pointer;
        padding: 4px 0;
      }

      .settings-reset-link:hover {
        text-decoration: underline;
      }

      .settings-save-btn {
        padding: 8px 20px;
        background: var(--accent-color);
        color: white;
        border: none;
        border-radius: 6px;
        font-size: 14px;
        font-weight: 500;
        cursor: pointer;
        transition: background 0.15s ease;
      }

      .settings-save-btn:hover {
        background: var(--accent-hover);
      }

      .settings-save-btn:disabled {
        opacity: 0.6;
        cursor: not-allowed;
      }

      /* Pane Headers */
      .pane-header {
        padding: 10px 16px;
        font-size: 11px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.8px;
        color: var(--text-secondary);
        background: linear-gradient(to bottom, var(--bg-secondary), var(--bg-tertiary));
        border-bottom: 1px solid var(--border-color);
        flex-shrink: 0;
      }

      .editor-pane .pane-header {
        border-right: 1px solid var(--border-color);
      }

      .preview-content {
        flex: 1;
        padding: 16px;
        overflow: auto;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        word-wrap: break-word;
        overflow-wrap: break-word;
        background: var(--bg-primary);
      }

      /* The whole Preview is one editable surface: no per-paragraph boxes or highlights */
      .preview-content[contenteditable="true"] {
        cursor: text;
        outline: none;
      }

      /* Read-only parts (code, tables, images, rules, signature) keep a plain pointer */
      .preview-content [contenteditable="false"] {
        cursor: default;
      }

      /* Table cells in the Preview can be typed into: a focus ring, and a click target for empty cells */
      .preview-content th[contenteditable="true"],
      .preview-content td[contenteditable="true"] {
        min-width: 56px;
        cursor: text;
        outline: none;
      }
      .preview-content th[contenteditable="true"]:focus,
      .preview-content td[contenteditable="true"]:focus {
        box-shadow: inset 0 0 0 2px var(--accent-color);
      }

      /* Table row/column controls in the Preview (positioned inside .preview-content) */
      .preview-table-menu {
        position: absolute;
        z-index: 20;
        min-width: 190px;
        padding: 4px 0;
        background: var(--bg-secondary);
        border: 1px solid var(--border-color);
        border-radius: 8px;
        box-shadow: 0 8px 24px var(--shadow-color);
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        font-size: 13px;
        color: var(--text-primary);
        user-select: none;
      }
      .preview-table-menu-item {
        padding: 6px 14px;
        cursor: pointer;
      }
      .preview-table-menu-item:hover {
        background: var(--bg-hover);
      }
      .preview-table-menu-item.disabled {
        color: var(--text-muted);
        opacity: 0.6;
        cursor: default;
      }
      .preview-table-menu-item.disabled:hover {
        background: transparent;
      }
      .preview-table-menu-separator {
        height: 1px;
        margin: 4px 0;
        background: var(--border-color);
      }
      .preview-content .preview-table-handle {
        position: absolute;
        z-index: 15;
        display: flex;
        align-items: center;
        justify-content: center;
        box-sizing: border-box;
        border-radius: 50%;
        background: var(--accent-color);
        color: #ffffff;
        font: 700 15px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        box-shadow: 0 1px 4px var(--shadow-heavy);
        cursor: pointer;
        user-select: none;
      }
      .preview-content .preview-table-handle:hover {
        background: var(--accent-hover);
      }

      /* @mention popup in the editable Preview (positioned inside .preview-content) */
      .preview-mention-popup {
        position: absolute;
        z-index: 20;
        min-width: 260px;
        max-width: 380px;
        max-height: 220px;
        overflow-y: auto;
        background: var(--bg-secondary);
        border: 1px solid var(--border-color);
        border-radius: 8px;
        box-shadow: 0 8px 24px var(--shadow-color);
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        font-size: 13px;
        color: var(--text-primary);
      }

      .preview-mention-item {
        display: flex;
        align-items: center;
        padding: 6px 12px;
        line-height: 1.4;
        cursor: pointer;
        color: var(--text-primary);
      }

      .preview-mention-item.active {
        background: var(--accent-color);
        color: white;
      }

      .preview-mention-item.active .cm-mention-avatar {
        background: white;
        color: var(--accent-color);
      }

      .preview-mention-name {
        font-weight: 500;
        color: inherit;
      }

      .preview-mention-detail {
        margin-left: 8px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 11px;
        color: var(--text-muted);
      }

      .preview-mention-item.active .preview-mention-detail {
        color: rgba(255, 255, 255, 0.85);
      }

      /* Signature preview — shown dimmed below the content so it reads as "not typed by you" */
      .preview-signature {
        margin-top: 24px;
      }

      .preview-signature,
      .preview-signature * {
        color: var(--text-muted) !important;
      }

      .preview-signature-label {
        margin-bottom: 4px;
        font-size: 11px;
        letter-spacing: 0.3px;
        text-transform: uppercase;
        user-select: none;
      }

      /* Right Pane Tabs */
      .right-pane-tabs {
        display: flex;
        background: linear-gradient(to bottom, var(--bg-secondary), var(--bg-tertiary));
        border-bottom: 1px solid var(--border-color);
        flex-shrink: 0;
      }

      .right-pane-tab {
        padding: 10px 16px;
        font-size: 11px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.8px;
        color: var(--text-muted);
        background: none;
        border: none;
        border-bottom: 2px solid transparent;
        cursor: pointer;
        transition: color 0.2s, border-color 0.2s;
      }

      .right-pane-tab:hover {
        color: var(--text-secondary);
      }

      .right-pane-tab.active {
        color: var(--accent-color);
        border-bottom-color: var(--accent-color);
      }

      /* ─── Context Panel ─── */
      .context-panel-container {
        flex: 1;
        display: flex;
        flex-direction: column;
        overflow: auto;
        background: var(--bg-primary);
        padding: 16px;
      }
      .ctx-loading, .ctx-error {
        color: var(--text-muted);
        font-size: 13px;
        padding: 8px 2px;
      }
      .ctx-error {
        color: var(--danger-color);
      }
      .ctx-sections {
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      /* Card per section, color-coded so Description/STR/Comment stay visually distinct */
      .ctx-section {
        display: flex;
        flex-direction: column;
        gap: 6px;
        background: var(--bg-secondary);
        border: 1px solid var(--border-color);
        border-left: 3px solid var(--accent-color);
        border-radius: 6px;
        padding: 10px 14px 12px;
      }
      .ctx-section--str {
        border-left-color: var(--ctx-str-color);
      }
      .ctx-section--comment {
        border-left-color: var(--ctx-comment-color);
      }
      .ctx-section--csat {
        border-left-color: var(--ctx-csat-color);
      }
      .ctx-label {
        font-size: 11px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.6px;
        color: var(--accent-color);
      }
      .ctx-section--str .ctx-label {
        color: var(--ctx-str-color);
      }
      .ctx-section--comment .ctx-label {
        color: var(--ctx-comment-color);
      }
      .ctx-section--csat .ctx-label {
        color: var(--ctx-csat-color);
      }
      .ctx-csat-score {
        font-size: 20px;
        font-weight: 700;
        color: var(--text-primary);
      }
      .ctx-csat-meta {
        font-size: 13px;
        color: var(--text-secondary);
      }
      .ctx-csat-link {
        margin-left: 10px;
        font-size: 12px;
        white-space: nowrap;
        color: var(--accent-color);
        text-decoration: none;
      }
      .ctx-csat-link:hover {
        color: var(--accent-hover);
        text-decoration: underline;
      }
      .ctx-value {
        font-size: 13px;
        line-height: 1.55;
        color: var(--text-secondary);
        white-space: pre-wrap;
        word-wrap: break-word;
        overflow-wrap: break-word;
        max-height: 200px;
        overflow-y: auto;
      }
      .ctx-value.ctx-empty {
        color: var(--text-muted);
        font-style: italic;
      }
      .ctx-comment-meta {
        font-size: 11px;
        color: var(--text-muted);
      }

      /* Claude Chat Container */
      .claude-chat-container {
        flex: 1;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        background: var(--bg-primary);
      }

      /* ─── Tab Capture ─── */
      .tab-capture-container {
        flex: 1;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        background: var(--bg-primary);
      }
      .tc-last-session {
        align-items: center;
        gap: 10px;
        padding: 10px 14px;
        background: rgba(88, 166, 255, 0.07);
        border-bottom: 1px solid var(--border-color);
        flex-shrink: 0;
        flex-wrap: wrap;
      }
      .tc-ls-info {
        display: flex;
        align-items: center;
        gap: 7px;
        flex: 1;
        min-width: 0;
      }
      .tc-ls-icon  { font-size: 14px; }
      .tc-ls-label {
        font-size: 12px;
        color: var(--text-secondary);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tc-ls-reopen {
        padding: 5px 12px;
        border-radius: 6px;
        border: 1px solid var(--accent-color);
        background: transparent;
        color: var(--accent-color);
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .tc-ls-reopen:hover    { background: rgba(88,166,255,0.1); }
      .tc-ls-reopen:disabled { opacity: 0.6; cursor: not-allowed; }

      .tc-instances-strip {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 14px;
        background: var(--bg-secondary);
        border-bottom: 1px solid var(--border-color);
        flex-wrap: wrap;
        flex-shrink: 0;
      }
      .tc-instances-label {
        font-size: 10px;
        text-transform: uppercase;
        letter-spacing: 0.5px;
        color: var(--text-muted);
        flex-shrink: 0;
      }
      .tc-instance-badges {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-wrap: wrap;
      }
      .tc-inst-badge {
        font-size: 10px;
        padding: 2px 7px;
        border-radius: 10px;
        font-weight: 600;
        border: 1px solid;
      }
      .tc-inst-prod    { background: #1a3a12; color: #3fb950; border-color: rgba(63,185,80,0.4); }
      .tc-inst-subprod { background: #2a1a3d; color: #bc8cff; border-color: rgba(188,140,255,0.4); }
      .tc-inst-none    { font-size: 11px; color: var(--text-muted); font-style: italic; }
      .tc-hop-badge {
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 4px;
        background: rgba(63,185,80,0.1);
        border: 1px solid rgba(63,185,80,0.4);
        color: #3fb950;
        text-decoration: none;
        font-weight: 600;
      }
      .tc-hop-badge:hover { background: rgba(63,185,80,0.2); }
      .tc-toolbar {
        display: flex;
        gap: 8px;
        align-items: center;
        padding: 8px 12px;
        border-bottom: 1px solid var(--border-color);
        flex-shrink: 0;
        flex-wrap: wrap;
      }
      .tc-snap-btn {
        padding: 5px 12px;
        border-radius: 6px;
        border: 1px solid var(--accent-color);
        background: var(--accent-color);
        color: white;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
      }
      .tc-snap-btn:hover { opacity: 0.88; }
      .tc-filter-toggle {
        display: flex;
        border: 1px solid var(--border-color);
        border-radius: 6px;
        overflow: hidden;
      }
      .tc-filter-opt {
        padding: 4px 10px;
        font-size: 11px;
        cursor: pointer;
        color: var(--text-muted);
        background: transparent;
        border: none;
      }
      .tc-filter-opt.active {
        background: var(--bg-tertiary);
        color: var(--text-primary);
        font-weight: 600;
      }
      .tc-snap-meta {
        font-size: 12px;
        color: var(--text-secondary);
        gap: 5px;
        align-items: center;
      }
      .tc-count-badge {
        background: var(--accent-color);
        color: white;
        border-radius: 10px;
        padding: 1px 6px;
        font-size: 11px;
        font-weight: 700;
      }
      .tc-empty {
        flex: 1;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        padding: 40px 20px;
        text-align: center;
        color: var(--text-muted);
      }
      .tc-empty-icon  { font-size: 28px; margin-bottom: 8px; }
      .tc-empty-title { font-size: 13px; color: var(--text-secondary); margin-bottom: 4px; }
      .tc-empty-sub   { font-size: 12px; }
      .tc-groups-list { flex: 1; overflow-y: auto; }
      .tc-group-section { border-bottom: 1px solid var(--border-color); }
      .tc-group-section:last-child { border-bottom: none; }
      .tc-group-header {
        display: flex;
        align-items: center;
        gap: 7px;
        padding: 7px 12px;
        background: var(--bg-secondary);
        cursor: pointer;
        user-select: none;
        position: sticky;
        top: 0;
        z-index: 1;
      }
      .tc-group-header:hover { background: var(--bg-tertiary); }
      .tc-chevron { font-size: 9px; color: var(--text-muted); transition: transform 0.2s; }
      .tc-collapsed .tc-chevron   { transform: rotate(-90deg); }
      .tc-collapsed .tc-tabs-div  { display: none; }
      .tc-group-name    { font-size: 12px; font-weight: 700; color: var(--text-primary); }
      .tc-group-tag     { font-size: 10px; padding: 1px 6px; border-radius: 10px; font-weight: 600; }
      .tc-tag-prod      { background: #1a3a12; color: #3fb950; }
      .tc-tag-subprod   { background: #2a1a3d; color: #bc8cff; }
      .tc-tag-hi        { background: #3d1a1a; color: #ff7b72; }
      .tc-tag-docs      { background: #1a3a2a; color: #3fb950; }
      .tc-tag-other     { background: #30363d; color: var(--text-muted); }
      .tc-group-version { font-size: 10px; color: var(--text-muted); }
      .tc-group-count   { font-size: 11px; color: var(--text-secondary); margin-left: auto; }
      .tc-group-toggle  { font-size: 11px; color: var(--accent-color); cursor: pointer; padding: 2px 6px; border-radius: 4px; }
      .tc-group-toggle:hover { background: var(--bg-hover); }
      .tc-tabs-div { padding: 3px 0; }
      .tc-hop-row {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 5px 12px 5px 22px;
        background: rgba(63,185,80,0.07);
        border-bottom: 1px solid rgba(63,185,80,0.12);
      }
      .tc-hop-lbl  { font-size: 10px; color: var(--text-muted); }
      .tc-hop-link {
        font-size: 11px;
        font-weight: 600;
        color: #3fb950;
        padding: 2px 8px;
        border: 1px solid rgba(63,185,80,0.4);
        border-radius: 4px;
        background: rgba(63,185,80,0.1);
        text-decoration: none;
      }
      .tc-hop-link:hover { background: rgba(63,185,80,0.2); }
      .tc-tab-row {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 5px 12px 5px 22px;
        cursor: pointer;
        transition: background 0.1s;
      }
      .tc-tab-row:hover   { background: var(--bg-hover); }
      .tc-tab-row.tc-deselected { opacity: 0.4; }
      .tc-checkbox {
        width: 14px;
        height: 14px;
        border: 1px solid var(--border-color);
        border-radius: 3px;
        flex-shrink: 0;
        background: var(--bg-secondary);
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 10px;
        font-weight: 700;
        color: white;
      }
      .tc-checkbox.tc-checked { background: var(--accent-color); border-color: var(--accent-color); }
      .tc-tab-info  { flex: 1; min-width: 0; }
      .tc-tab-title { font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-primary); }
      .tc-tab-url   { font-size: 10px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .tc-active-dot { width: 6px; height: 6px; background: #3fb950; border-radius: 50%; flex-shrink: 0; }
      .tc-footer {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 12px;
        border-top: 1px solid var(--border-color);
        background: var(--bg-secondary);
        flex-shrink: 0;
      }
      .tc-sel-summary { font-size: 12px; color: var(--text-secondary); }
      .tc-insert-btn {
        margin-left: auto;
        padding: 5px 12px;
        border-radius: 6px;
        border: 1px solid var(--accent-color);
        background: var(--accent-color);
        color: white;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
      }
      .tc-insert-btn:hover    { opacity: 0.88; }
      .tc-insert-btn:disabled { opacity: 0.45; cursor: not-allowed; }

      .claude-quick-actions {
        display: flex;
        gap: 8px;
        padding: 10px 14px;
        border-bottom: 1px solid var(--border-color);
        flex-shrink: 0;
        flex-wrap: wrap;
      }

      .claude-quick-action-btn {
        padding: 5px 12px;
        font-size: 11px;
        border-radius: 14px;
        border: 1px solid var(--border-color);
        background: var(--bg-secondary);
        color: var(--text-secondary);
        cursor: pointer;
        transition: all 0.2s;
      }

      .claude-quick-action-btn:hover {
        background: var(--accent-color);
        color: white;
        border-color: var(--accent-color);
      }

      .claude-new-chat-btn {
        padding: 5px 12px;
        font-size: 11px;
        border-radius: 14px;
        border: 1px solid var(--border-color);
        background: transparent;
        color: var(--text-muted);
        cursor: pointer;
        margin-left: auto;
        transition: all 0.2s;
      }

      .claude-new-chat-btn:hover {
        color: var(--text-primary);
        border-color: var(--text-secondary);
      }

      .claude-messages {
        flex: 1;
        overflow-y: auto;
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      .claude-welcome {
        text-align: center;
        color: var(--text-muted);
        padding: 30px 16px;
        font-size: 13px;
        line-height: 1.6;
      }

      .claude-welcome strong {
        color: var(--text-primary);
        font-size: 15px;
      }

      .claude-welcome-hint {
        font-size: 11px;
        margin-top: 8px;
      }

      .claude-message {
        max-width: 88%;
        padding: 10px 14px;
        border-radius: 12px;
        font-size: 13px;
        line-height: 1.5;
        word-wrap: break-word;
        overflow-wrap: break-word;
      }

      .claude-message.user {
        align-self: flex-end;
        background: var(--accent-color);
        color: white;
        border-bottom-right-radius: 4px;
        white-space: pre-wrap;
      }

      .claude-message.assistant {
        align-self: flex-start;
        background: var(--bg-secondary);
        border: 1px solid var(--border-color);
        border-bottom-left-radius: 4px;
        color: var(--text-primary);
      }

      .claude-message.assistant p { margin: 0 0 8px 0; }
      .claude-message.assistant p:last-child { margin-bottom: 0; }
      .claude-message.assistant code {
        background: var(--code-bg, rgba(0,0,0,0.06));
        padding: 1px 4px;
        border-radius: 3px;
        font-size: 12px;
      }
      .claude-message.assistant pre {
        background: var(--code-bg, #f6f8fa);
        padding: 10px;
        border-radius: 6px;
        overflow-x: auto;
        margin: 8px 0;
      }
      .claude-message.assistant pre code {
        background: none;
        padding: 0;
      }
      .claude-message.assistant ul, .claude-message.assistant ol {
        margin: 4px 0;
        padding-left: 20px;
      }
      .claude-message.assistant li { margin: 2px 0; }

      .claude-message.error {
        align-self: center;
        background: #fef2f2;
        color: #dc2626;
        border: 1px solid #fecaca;
        font-size: 12px;
        text-align: center;
      }

      .claude-message-actions {
        display: flex;
        gap: 8px;
        margin-top: 8px;
        padding-top: 6px;
        border-top: 1px solid var(--border-color);
      }

      .claude-use-in-editor,
      .claude-copy-response {
        font-size: 11px;
        color: var(--accent-color);
        background: none;
        border: none;
        cursor: pointer;
        padding: 2px 0;
        transition: opacity 0.2s;
      }

      .claude-use-in-editor:hover,
      .claude-copy-response:hover {
        opacity: 0.7;
      }

      .claude-input-area {
        display: flex;
        gap: 8px;
        padding: 10px 14px;
        border-top: 1px solid var(--border-color);
        flex-shrink: 0;
        background: var(--bg-primary);
      }

      .claude-input {
        flex: 1;
        resize: none;
        border: 1px solid var(--border-color);
        border-radius: 8px;
        padding: 8px 12px;
        font-size: 13px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        background: var(--bg-primary);
        color: var(--text-primary);
        outline: none;
        transition: border-color 0.2s;
      }

      .claude-input:focus {
        border-color: var(--accent-color);
      }

      .claude-input:disabled {
        opacity: 0.6;
      }

      .claude-send-btn {
        padding: 8px 16px;
        background: var(--accent-color);
        color: white;
        border: none;
        border-radius: 8px;
        cursor: pointer;
        font-size: 12px;
        font-weight: 600;
        transition: opacity 0.2s;
        align-self: flex-end;
      }

      .claude-send-btn:hover {
        opacity: 0.85;
      }

      .claude-send-btn.streaming {
        background: #dc2626;
      }

      /* Typing indicator */
      .claude-typing {
        display: flex;
        gap: 4px;
        padding: 4px 0;
      }

      .claude-typing span {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        background: var(--text-muted);
        animation: claudeTyping 1.4s infinite;
      }

      .claude-typing span:nth-child(2) { animation-delay: 0.2s; }
      .claude-typing span:nth-child(3) { animation-delay: 0.4s; }

      @keyframes claudeTyping {
        0%, 60%, 100% { opacity: 0.3; transform: scale(0.8); }
        30% { opacity: 1; transform: scale(1); }
      }

      .composer-toolbar:active { cursor: grabbing; }
      .composer-modal.is-dragging { transition: none; }

      /* Composer Modal */
      .composer-modal {
        background: var(--bg-primary);
        border-radius: 8px;
        box-shadow: 0 8px 32px var(--shadow-color);
        width: 80%;
        height: 70%;
        max-width: 1200px;
        max-height: 800px;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        animation: slideIn 0.3s ease-out;
        transition: width 0.3s ease, height 0.3s ease, max-width 0.3s ease, max-height 0.3s ease;
      }

      /* Composer Actions Footer */
      .composer-actions {
        background: var(--bg-secondary) !important;
        border-top: 1px solid var(--border-color) !important;
      }

      /* CodeMirror Dark Theme Override */
      :host(.dark-theme) .cm-editor {
        background-color: var(--bg-primary);
      }

      :host(.dark-theme) .cm-content {
        caret-color: var(--text-primary);
      }

      :host(.dark-theme) .cm-cursor {
        border-left-color: var(--text-primary);
      }

      :host(.dark-theme) .cm-selectionBackground,
      :host(.dark-theme) .cm-content ::selection {
        background: #264f78 !important;
      }

      :host(.dark-theme) .cm-activeLine {
        background-color: var(--bg-tertiary);
      }

      :host(.dark-theme) .cm-line {
        color: var(--text-primary);
      }

      :host(.dark-theme) .cm-gutters {
        background-color: var(--bg-secondary);
        border-right: 1px solid var(--border-color);
      }

      :host(.dark-theme) .cm-lineNumbers .cm-gutterElement {
        color: var(--text-muted);
      }

      :host(.dark-theme) .cm-activeLineGutter {
        background-color: var(--bg-tertiary);
      }

      /* Theme Toggle Button */
      .theme-toggle-btn {
        padding: 6px 12px;
        height: 34px;
        background: var(--bg-primary);
        border: 1px solid var(--border-color);
        border-radius: 6px;
        cursor: pointer;
        font-size: 14px;
        transition: all 0.15s ease;
        display: flex;
        align-items: center;
        justify-content: center;
      }

      .theme-toggle-btn:hover {
        background: var(--bg-secondary);
      }

      /* Mention Autocomplete Dropdown */
      .cm-tooltip-autocomplete {
        border: 1px solid var(--border-color) !important;
        background: var(--bg-primary) !important;
        border-radius: 8px !important;
        box-shadow: 0 8px 24px var(--shadow-color) !important;
        overflow: hidden;
        max-height: 250px;
        z-index: 10000;
      }

      .cm-tooltip-autocomplete ul {
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif !important;
        max-height: 250px;
      }

      .cm-tooltip-autocomplete ul li {
        padding: 6px 12px !important;
        display: flex !important;
        align-items: center;
        line-height: 1.4;
        color: var(--text-primary);
      }

      .cm-tooltip-autocomplete ul li[aria-selected="true"] {
        background: var(--accent-color) !important;
        color: white !important;
      }

      .cm-tooltip-autocomplete ul li[aria-selected="true"] .cm-mention-avatar {
        background: white !important;
        color: var(--accent-color) !important;
      }

      .cm-tooltip-autocomplete .cm-completionLabel {
        font-size: 13px;
        font-weight: 500;
        color: inherit;
      }

      .cm-tooltip-autocomplete .cm-completionDetail {
        font-size: 11px;
        color: var(--text-muted);
        margin-left: 8px;
        opacity: 0.8;
      }

      .cm-tooltip-autocomplete ul li[aria-selected="true"] .cm-completionDetail {
        color: rgba(255, 255, 255, 0.8);
      }

      .cm-completionIcon-mention {
        display: none;
      }

      .cm-mention-avatar {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        border-radius: 50%;
        background: var(--accent-color);
        color: white;
        font-size: 10px;
        font-weight: 600;
        margin-right: 6px;
        flex-shrink: 0;
      }

      /* Greeting suggestion (Gmail-style ghost text + Tab hint) */
      .cm-greeting-ghost {
        color: var(--text-muted);
        pointer-events: none;
        user-select: none;
      }

      .cm-greeting-hint {
        margin-left: 8px;
        padding: 0 6px;
        border: 1px solid var(--border-color);
        border-radius: 4px;
        background: var(--bg-secondary);
        color: var(--text-muted);
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        font-size: 10px;
        line-height: 16px;
        vertical-align: middle;
      }

      :host(.dark-theme) .cm-tooltip-autocomplete {
        border-color: var(--border-color);
        background: var(--bg-secondary) !important;
      }

      /* Spell check toggle button active state */
      .spellcheck-toggle {
        font-weight: 600;
        font-size: 13px;
        letter-spacing: 0.5px;
      }

      .spellcheck-toggle.active {
        background: var(--accent-color, #0969da);
        color: white;
        border-color: var(--accent-color, #0969da);
      }

      /* ─── CodeMirror Lint Styles (spell check & grammar) ─── */

      /* Spelling errors: red wavy underline */
      .cm-lintRange-error {
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='6' height='3'%3E%3Cpath d='M0 3 L1 2 L2 3 L3 2 L4 3 L5 2 L6 3' fill='none' stroke='%23d11' stroke-width='0.7'/%3E%3C/svg%3E");
        background-repeat: repeat-x;
        background-position: bottom;
        background-size: 6px 3px;
        padding-bottom: 1px;
      }

      /* Grammar warnings: yellow/orange wavy underline */
      .cm-lintRange-warning {
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='6' height='3'%3E%3Cpath d='M0 3 L1 2 L2 3 L3 2 L4 3 L5 2 L6 3' fill='none' stroke='%23c90' stroke-width='0.7'/%3E%3C/svg%3E");
        background-repeat: repeat-x;
        background-position: bottom;
        background-size: 6px 3px;
        padding-bottom: 1px;
      }

      /* Lint tooltip container */
      .cm-tooltip.cm-tooltip-lint {
        background: var(--bg-primary);
        border: 1px solid var(--border-color);
        border-radius: 6px;
        box-shadow: 0 4px 16px var(--shadow-color);
        padding: 0;
        max-width: 400px;
        z-index: 10000;
      }

      /* Individual diagnostic in tooltip */
      .cm-diagnostic {
        padding: 6px 10px;
        font-size: 13px;
        line-height: 1.4;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
        color: var(--text-primary);
      }

      .cm-diagnostic-error {
        border-left: 3px solid #d11;
        padding-left: 8px;
      }

      .cm-diagnostic-warning {
        border-left: 3px solid #c90;
        padding-left: 8px;
      }

      /* Suggestion / action buttons inside tooltip */
      .cm-diagnosticAction {
        display: inline-block;
        padding: 2px 8px;
        margin: 3px 3px 3px 0;
        background: var(--bg-secondary);
        border: 1px solid var(--border-color);
        border-radius: 4px;
        font-size: 12px;
        cursor: pointer;
        color: var(--text-primary);
        transition: all 0.12s ease;
      }

      .cm-diagnosticAction:hover {
        background: var(--accent-color);
        color: white;
        border-color: var(--accent-color);
      }

      /* Lint gutter icon (if enabled) */
      .cm-lint-marker-error {
        color: #d11;
      }

      .cm-lint-marker-warning {
        color: #c90;
      }

      /* Dark mode adjustments */
      :host(.dark-theme) .cm-lintRange-error {
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='6' height='3'%3E%3Cpath d='M0 3 L1 2 L2 3 L3 2 L4 3 L5 2 L6 3' fill='none' stroke='%23f85149' stroke-width='0.7'/%3E%3C/svg%3E");
      }

      :host(.dark-theme) .cm-lintRange-warning {
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='6' height='3'%3E%3Cpath d='M0 3 L1 2 L2 3 L3 2 L4 3 L5 2 L6 3' fill='none' stroke='%23e3b341' stroke-width='0.7'/%3E%3C/svg%3E");
      }

      :host(.dark-theme) .cm-diagnostic-error {
        border-left-color: #f85149;
      }

      :host(.dark-theme) .cm-diagnostic-warning {
        border-left-color: #e3b341;
      }

    `;
    return style;
  }

  /**
   * Create modal structure
   */
  private createModal(): HTMLElement {
    const modal = document.createElement('div');
    modal.className = 'composer-modal';

    modal.innerHTML = `
      <div class="composer-toolbar"></div>
      <div class="composer-content" style="display: flex; flex: 1; overflow: hidden; position: relative;">
        <div class="editor-pane" style="flex: 1; display: flex; flex-direction: column; border-right: 1px solid var(--border-color);">
          <div class="pane-header">Write</div>
          <div class="editor-container" style="flex: 1; overflow: auto;"></div>
        </div>
        <div class="preview-pane" style="flex: 1; display: flex; flex-direction: column;">
          <div class="right-pane-tabs">
            <button class="right-pane-tab active" data-tab="preview">Preview</button>
            <button class="right-pane-tab" data-tab="context">Context</button>
            <button class="right-pane-tab" data-tab="claude-chat">Claude Chat</button>
            <button class="right-pane-tab" data-tab="tabs">Tabs</button>
          </div>
          <div class="preview-content"></div>
          <div class="context-panel-container" style="display: none;"></div>
          <div class="claude-chat-container" style="display: none;"></div>
          <div class="tab-capture-container" style="display: none;"></div>
        </div>

        <!-- Templates Panel -->
        <div class="templates-panel" id="templates-panel" style="display: none;">
          <div class="templates-panel-header">
            <span>Templates</span>
            <button class="templates-close-btn" id="templates-close-btn">&times;</button>
          </div>
          <div class="templates-list" id="templates-list">
            <div class="templates-empty">No templates yet. Save your first template!</div>
          </div>
          <div class="templates-panel-footer">
            <button id="templates-save-current-btn" class="primary">Save Current as Template</button>
          </div>
        </div>

        <!-- Template Form (for editing/creating) -->
        <div class="templates-panel" id="template-form-panel" style="display: none;">
          <div class="templates-panel-header">
            <span id="template-form-title">Save as Template</span>
            <button class="templates-close-btn" id="template-form-close-btn">&times;</button>
          </div>
          <div class="template-form">
            <div class="template-form-group">
              <label for="template-name-input">Template Name</label>
              <input type="text" id="template-name-input" placeholder="e.g., Greeting, Closing, Escalation..." maxlength="50">
            </div>
            <div class="template-form-group">
              <label for="template-content-input">Content</label>
              <textarea id="template-content-input" rows="6" placeholder="Enter template content..."></textarea>
            </div>
            <div class="template-variables-info" id="template-variables-info" style="display: none;">
              <strong>Variables detected:</strong> <span id="template-variables-list"></span>
              <br><small>These will prompt for values when the template is inserted.</small>
            </div>
            <div class="template-form-actions">
              <button id="template-cancel-btn" class="action-btn-secondary">Cancel</button>
              <button id="template-save-btn" class="primary" style="padding: 8px 16px; border-radius: 6px; background: var(--accent-color); color: white; border: none; cursor: pointer; font-size: 13px;">Save Template</button>
            </div>
          </div>
        </div>

        <!-- Variable Prompt Modal -->
        <div class="variable-prompt-overlay" id="variable-prompt-overlay" style="display: none;">
          <div class="variable-prompt-modal">
            <div class="variable-prompt-header">Fill in template variables</div>
            <div class="variable-prompt-content" id="variable-prompt-content">
              <!-- Variable inputs will be dynamically generated -->
            </div>
            <div class="variable-prompt-actions">
              <button id="variable-cancel-btn">Cancel</button>
              <button id="variable-insert-btn" class="primary">Insert</button>
            </div>
          </div>
        </div>

        <!-- First-run Sync Field Prompt -->
        <div id="sync-field-prompt-overlay" class="sync-field-prompt-overlay" style="display: none;">
          <div class="sync-field-prompt-modal">
            <div class="sync-field-prompt-header">Choose Default Field</div>
            <div class="sync-field-prompt-body">
              <p>Which field would you like to sync your content with?</p>
              <div class="sync-field-options">
                <button class="sync-field-option" data-field="work_notes">
                  <span class="sync-field-option-icon">📝</span>
                  <span class="sync-field-option-label">Work Notes</span>
                </button>
                <button class="sync-field-option" data-field="comments">
                  <span class="sync-field-option-icon">💬</span>
                  <span class="sync-field-option-label">Additional Comments</span>
                </button>
                <button class="sync-field-option" data-field="resolution_notes">
                  <span class="sync-field-option-icon">📋</span>
                  <span class="sync-field-option-label">Resolution Notes</span>
                </button>
              </div>
              <p class="sync-field-hint">You can change this anytime from the bottom toolbar.</p>
            </div>
          </div>
        </div>
      </div>
      <div class="composer-actions" style="position: relative; display: flex; gap: 8px; padding: 12px; flex-wrap: wrap; align-items: center;">
        <!-- Sync Selector -->
        <div class="sync-selector-group">
          <label>Sync with:</label>
          <select id="field-sync-selector">
            <option value="comments">Additional Comments</option>
            <option value="work_notes">Work Notes</option>
            <option value="resolution_notes">Resolution Notes</option>
          </select>
        </div>

        <!-- Split Button for Insert -->
        <div class="split-button-group">
          <button class="split-button-main" data-action="insert-default">Insert</button>
          <button class="split-button-toggle" data-action="insert-dropdown">▼</button>

          <!-- Dropdown Menu -->
          <div class="split-button-dropdown" id="insert-dropdown" style="display: none;">
            <button class="dropdown-item" data-action="insert">
              <span class="dropdown-icon">💬</span>
              Insert to Comments
            </button>
            <button class="dropdown-item" data-action="insert-work-notes">
              <span class="dropdown-icon">📝</span>
              Insert to Work Notes
            </button>
            <button class="dropdown-item" data-action="insert-resolution-notes">
              <span class="dropdown-icon">📋</span>
              Insert to Resolution Notes
            </button>
            <button class="dropdown-item" data-action="insert-copy">
              <span class="dropdown-icon">📋</span>
              Insert & Copy
            </button>
            <div class="dropdown-divider"></div>
            <button class="dropdown-item" data-action="clear-format">
              <span class="dropdown-icon">🧹</span>
              Clear All Formatting
            </button>
          </div>
        </div>

        <!-- Secondary Actions -->
        <button class="action-btn-secondary" data-action="clear-draft" title="Clear editor content and saved draft">Clear</button>
        <button class="action-btn-secondary" data-action="settings" title="Signature settings">⚙️</button>
        <button class="action-btn-secondary spellcheck-toggle active" data-action="toggle-spellcheck" title="Spell check ON (click to disable)">Aa</button>
        <button class="theme-toggle-btn" data-action="toggle-theme" title="Toggle dark/light mode">🌙</button>
        <button class="action-btn-secondary" data-action="close" title="Close composer" style="margin-left: auto;">✕</button>
      </div>

      <!-- Settings Modal -->
      <div class="settings-modal-overlay" id="settings-modal" style="display: none;">
        <div class="settings-modal">
          <div class="settings-modal-header">
            <h3 class="settings-modal-title">Settings</h3>
            <button class="settings-modal-close" data-action="settings-close">×</button>
          </div>

          <!-- Tab bar -->
          <div class="settings-tabs">
            <button class="settings-tab active" data-settings-tab="signature">Signature</button>
            <button class="settings-tab" data-settings-tab="claude-prompt">Claude Prompt</button>
          </div>

          <!-- Tab panels -->
          <div class="settings-modal-body">
            <div class="settings-tab-panel active" id="settings-panel-signature">
              <div>
                <div class="settings-field-label">Signature Content</div>
                <textarea class="settings-textarea" id="signature-textarea" rows="6" placeholder="Enter your signature (Markdown supported)..."></textarea>
                <div style="font-size: 11px; color: var(--text-muted); margin-top: 6px;">
                  Placeholders: <code style="background: var(--code-bg, #f0f0f0); padding: 1px 4px; border-radius: 3px;">{{user_name}}</code>
                  <code style="background: var(--code-bg, #f0f0f0); padding: 1px 4px; border-radius: 3px;">{{user_title}}</code>
                  <code style="background: var(--code-bg, #f0f0f0); padding: 1px 4px; border-radius: 3px;">{{user_email}}</code>
                  <code style="background: var(--code-bg, #f0f0f0); padding: 1px 4px; border-radius: 3px;">{{date}}</code>
                </div>
              </div>
              <label class="settings-checkbox-label">
                <input type="checkbox" id="signature-enabled-checkbox" checked>
                <span>Auto-append signature to responses</span>
              </label>
            </div>

            <div class="settings-tab-panel" id="settings-panel-claude-prompt">
              <div>
                <div class="settings-field-label">Prompt sent to Claude before your text</div>
                <textarea class="settings-textarea" id="claude-prompt-textarea" rows="9" placeholder="Enter your custom formatting prompt..."></textarea>
              </div>
            </div>
          </div>

          <!-- Single shared footer -->
          <div class="settings-modal-footer">
            <button class="settings-reset-link" id="settings-reset-btn">Reset to default</button>
            <button class="settings-save-btn" id="settings-save-btn">Save</button>
          </div>
        </div>
      </div>
    `;

    return modal;
  }

  /**
   * Remove overlay from page
   */
  cleanup(): void {
    if (this.overlay && this.overlay.parentNode) {
      this.overlay.parentNode.removeChild(this.overlay);
    }

    this.overlay = null;
    this.shadowRoot = null;
  }

  /**
   * Check if overlay is currently injected
   */
  isInjected(): boolean {
    return this.overlay !== null && document.body.contains(this.overlay);
  }
}
