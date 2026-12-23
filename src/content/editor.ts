/**
 * Editor Component
 *
 * CodeMirror 6 wrapper with markdown syntax highlighting
 */

import { EditorView, tooltips } from '@codemirror/view';
import { Annotation, EditorState, Extension } from '@codemirror/state';
import { markdown } from '@codemirror/lang-markdown';
import { HighlightStyle, defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { search } from '@codemirror/search';
import { basicSetup } from 'codemirror';
import { SelectionInfo } from '../shared/types';
import { setGreetingEffect } from './greeting-suggestion';

// CodeMirror's default highlight style underlines headings, which reads as a horizontal line
// under every "# Heading" in the Write pane. Same style otherwise, minus that underline
// (headings stay bold). Providing a highlight style replaces the default fallback one.
const writePaneHighlightStyle = HighlightStyle.define(
  defaultHighlightStyle.specs.map(spec =>
    spec.tag === tags.heading ? { ...spec, textDecoration: 'none' } : spec
  )
);

/** Where a document change came from: the editor itself, or an edit made in the Preview. */
export type EditOrigin = 'editor' | 'preview';

// Marks transactions produced by editing the Preview, so the Preview isn't re-rendered
// (and the caret yanked) in response to its own edit.
const previewEdit = Annotation.define<boolean>();

export class EditorComponent {
  private view: EditorView | null = null;
  private onUpdateCallback: (markdown: string, origin: EditOrigin) => void;
  private onUserEditCallback?: () => void;
  private initPromise: Promise<void>;

  constructor(
    parent: HTMLElement,
    onUpdate: (markdown: string, origin: EditOrigin) => void,
    additionalExtensions: Extension[] = [],
    onUserEdit?: () => void
  ) {
    this.onUpdateCallback = onUpdate;
    this.onUserEditCallback = onUserEdit;
    this.initPromise = this.createEditor(parent, additionalExtensions);
  }

  /**
   * Wait for editor to be fully initialized
   */
  async waitForInit(): Promise<void> {
    return this.initPromise;
  }

  /**
   * Create CodeMirror editor instance
   */
  private async createEditor(parent: HTMLElement, additionalExtensions: Extension[] = []): Promise<void> {
    // Build extensions array
    // Resolve the shadow root for tooltip rendering — CM6 defaults to document.body
    // which is outside our closed shadow DOM, making lint action buttons non-functional
    const shadowHost = parent.getRootNode();
    const tooltipParent = shadowHost instanceof ShadowRoot ? shadowHost as unknown as HTMLElement : document.body;

    const extensions = [
      basicSetup,
      EditorView.lineWrapping,
      markdown(),
      syntaxHighlighting(writePaneHighlightStyle),
      tooltips({ parent: tooltipParent }),
      search({
        top: true,
        caseSensitive: false,
        literal: true
      }),
      EditorView.updateListener.of(update => {
        if (update.docChanged) {
          const content = update.state.doc.toString();
          const origin: EditOrigin = update.transactions.some(tr => tr.annotation(previewEdit)) ? 'preview' : 'editor';
          this.onUpdateCallback(content, origin);

          // Only real typing/deleting carries a userEvent annotation — setContent()/insertText()
          // dispatch plain transactions, so this stays silent for draft-restore, template inserts, etc.
          if (this.onUserEditCallback && update.transactions.some(tr => tr.isUserEvent('input') || tr.isUserEvent('delete'))) {
            this.onUserEditCallback();
          }
        }
      }),
      EditorView.theme({
        '&': {
          height: '100%',
          fontSize: '14px'
        },
        '.cm-content': {
          fontFamily: '"SF Mono", Monaco, Consolas, "Courier New", monospace',
          padding: '16px',
          lineHeight: '1.6'
        },
        '.cm-gutters': {
          backgroundColor: '#f6f8fa',
          borderRight: '1px solid #d0d7de'
        }
      }),
      ...additionalExtensions
    ];

    const startState = EditorState.create({
      doc: '',
      extensions
    });

    this.view = new EditorView({
      state: startState,
      parent: parent
    });
  }

  /**
   * Get current editor content
   */
  getContent(): string {
    if (!this.view) return '';
    return this.view.state.doc.toString();
  }

  /**
   * Set editor content
   */
  setContent(markdown: string): void {
    if (!this.view) return;

    const transaction = this.view.state.update({
      changes: {
        from: 0,
        to: this.view.state.doc.length,
        insert: markdown
      }
    });

    this.view.dispatch(transaction);
  }

  /**
   * Apply an edit made in the Preview: replace [from, to) with `insert`, but only if the
   * document still holds `expected` there. If the editor has moved on (e.g. the user typed
   * in the Write pane before the Preview re-rendered) this refuses, rather than patch the
   * wrong text. Doesn't move focus or the editor's selection beyond mapping it through the change.
   *
   * @returns false if the edit was refused
   */
  replaceFromPreview(from: number, to: number, expected: string, insert: string): boolean {
    if (!this.view) return false;

    const doc = this.view.state.doc;
    if (from < 0 || to < from || to > doc.length || doc.sliceString(from, to) !== expected) {
      return false;
    }

    this.view.dispatch({
      changes: { from, to, insert },
      annotations: previewEdit.of(true),
      userEvent: 'input.preview'
    });
    return true;
  }

  /**
   * Show (or clear, with null) the ghost-text greeting suggestion.
   * Only displays while the document is empty; see greeting-suggestion.ts.
   */
  setGreetingSuggestion(greeting: string | null): void {
    this.view?.dispatch({ effects: setGreetingEffect.of(greeting) });
  }

  /**
   * Insert text at current position
   */
  insertText(text: string, from?: number, to?: number): void {
    if (!this.view) return;

    const state = this.view.state;
    const selection = state.selection.main;

    const insertFrom = from ?? selection.from;
    const insertTo = to ?? selection.to;

    const transaction = state.update({
      changes: {
        from: insertFrom,
        to: insertTo,
        insert: text
      },
      selection: {
        anchor: insertFrom + text.length
      }
    });

    this.view.dispatch(transaction);
    this.view.focus();
  }

  /**
   * Get current selection
   */
  getSelection(): SelectionInfo {
    if (!this.view) {
      return { from: 0, to: 0, text: '' };
    }

    const state = this.view.state;
    const selection = state.selection.main;

    return {
      from: selection.from,
      to: selection.to,
      text: state.doc.sliceString(selection.from, selection.to)
    };
  }

  /**
   * Wrap selection with prefix and suffix (with toggle support)
   */
  wrapSelection(prefix: string, suffix: string, placeholder = 'text'): void {
    const selection = this.getSelection();
    const text = selection.text || placeholder;
    const isWrapped = this.isWrapped(text, prefix, suffix);

    if (isWrapped) {
      this.unwrapText(selection, prefix, suffix);
    } else {
      this.wrapText(selection, text, prefix, suffix, placeholder);
    }
  }

  /**
   * Check if text is wrapped with prefix and suffix
   */
  private isWrapped(text: string, prefix: string, suffix: string): boolean {
    return text.startsWith(prefix) &&
           text.endsWith(suffix) &&
           text.length > prefix.length + suffix.length;
  }

  /**
   * Unwrap text by removing prefix and suffix
   */
  private unwrapText(selection: SelectionInfo, prefix: string, suffix: string): void {
    const unwrapped = selection.text!.substring(
      prefix.length,
      selection.text!.length - suffix.length
    );
    this.insertText(unwrapped, selection.from, selection.to);
    this.setSelection(selection.from, selection.from + unwrapped.length);
  }

  /**
   * Wrap text with prefix and suffix
   */
  private wrapText(
    selection: SelectionInfo,
    text: string,
    prefix: string,
    suffix: string,
    placeholder: string
  ): void {
    const wrapped = prefix + text + suffix;
    this.insertText(wrapped, selection.from, selection.to);

    if (!selection.text) {
      // No text was selected: select the placeholder only (not the markers)
      this.setSelection(
        selection.from + prefix.length,
        selection.from + prefix.length + placeholder.length
      );
    } else {
      // Text was selected: re-select the ENTIRE wrapped text (including markers)
      this.setSelection(selection.from, selection.from + wrapped.length);
    }
  }

  /**
   * Set selection range
   */
  setSelection(from: number, to: number): void {
    if (!this.view) return;

    const transaction = this.view.state.update({
      selection: { anchor: from, head: to }
    });

    this.view.dispatch(transaction);
  }

  /**
   * Focus the editor
   */
  focus(): void {
    if (this.view) {
      this.view.focus();
    }
  }

  /**
   * Get editor view instance
   */
  getView(): EditorView | null {
    return this.view;
  }

  /**
   * Destroy editor and cleanup
   */
  destroy(): void {
    if (this.view) {
      this.view.destroy();
      this.view = null;
    }
  }

  /**
   * Update image width in markdown
   * Finds the image by sys_id and updates its width attribute
   */
  updateImageWidth(sysId: string, alt: string, width: number | null): void {
    if (!this.view) return;

    const content = this.getContent();
    const imgRegex = new RegExp(
      `<img\\s+[^>]*src=["']attachment:${sysId}["'][^>]*>`,
      'gi'
    );

    const widthAttr = width !== null ? ` width="${width}"` : '';
    const newImgTag = `<img src="attachment:${sysId}" alt="${alt}"${widthAttr}>`;
    const newContent = content.replace(imgRegex, newImgTag);

    this.setContent(newContent);
  }
}
