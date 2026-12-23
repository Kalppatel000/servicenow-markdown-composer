/**
 * Preview Editing
 *
 * Makes the rendered Preview editable as ONE surface: the whole Preview pane is a single
 * contenteditable region, so selection, Backspace/Delete and Ctrl+A work across paragraphs
 * like in any editor.
 *
 * Underneath, each top-level markdown block is rendered into its own wrapper
 * (.preview-block) tagged with its range in the markdown. After every edit the document is
 * rebuilt from the Preview: wrappers that didn't change keep their ORIGINAL markdown (so
 * untouched text stays byte-identical), and only changed or new content is regenerated.
 * The result is applied to the editor as one minimal change.
 *
 * Editable: paragraphs, headings, lists, quotes, code blocks and horizontal rules. Table cells can
 * be typed into too — each edit patches just that cell's text into the table's markdown (rows and
 * columns are added/removed by preview-tables.ts). Images are read-only islands (edit them in the
 * Write pane); tables and images can still be deleted as a whole.
 */

import { MarkdownConverter } from '../shared/markdown-converter';
import { MentionContext } from '../shared/types';
import { PREVIEW_MENTION_DEBOUNCE_MS, PREVIEW_MENTION_MAX_RESULTS } from '../shared/config';
import { trackEvent } from '../shared/analytics';
import { getMentionSuggestions, MentionSuggestion } from './mention-source';
import { TABLE_HANDLE_CLASS, TABLE_MENU_CLASS, TableEditHost } from './preview-tables';
import { getTableShape, setTableCell } from '../shared/markdown-table';
import { createLogger } from '../shared/logger';

const log = createLogger('preview-editing');

/** A change to the editor's markdown, produced by editing the Preview. */
export interface PreviewEdit {
  from: number;
  to: number;
  /** The text currently at [from, to) — lets the editor reject the edit if it has moved on. */
  expected: string;
  insert: string;
}

export type PreviewFormat =
  | 'bold' | 'italic' | 'underline' | 'strikethrough' | 'highlight' | 'inlineCode'
  | 'h1' | 'h2' | 'h3' | 'quote' | 'ul' | 'ol' | 'link' | 'codeBlock' | 'hr';

/** Toolbar buttons (keyed `action|markdown template`) that have a Preview equivalent. */
export const PREVIEW_FORMAT_BY_TOOLBAR: Readonly<Record<string, PreviewFormat>> = {
  'wrap|**text**': 'bold',
  'wrap|*text*': 'italic',
  'wrap|<u>text</u>': 'underline',
  'wrap|~~text~~': 'strikethrough',
  'wrap|<mark>text</mark>': 'highlight',
  'wrap|`code`': 'inlineCode',
  'prefix|# ': 'h1',
  'prefix|## ': 'h2',
  'prefix|### ': 'h3',
  'prefix|> ': 'quote',
  'list|- ': 'ul',
  'list|1. ': 'ol',
  'template|[text](url)': 'link',
  'block|```\ncode\n```': 'codeBlock',
  'block|---': 'hr'
};

// Block-level formats make no sense inside a code block
const BLOCK_FORMATS: ReadonlySet<PreviewFormat> = new Set<PreviewFormat>([
  'h1', 'h2', 'h3', 'quote', 'ul', 'ol', 'codeBlock', 'hr'
]);

// What the Write pane inserts when nothing is selected — the Preview does the same
const INLINE_CODE_PLACEHOLDER = 'code';
const INLINE_MARK_PLACEHOLDER = 'text';
const CODE_BLOCK_PLACEHOLDER = 'code';

// Temporary marker to find the element an insertHTML call just created
const NEW_ELEMENT_ATTRIBUTE = 'data-sn-new';

const BLOCK_CLASS = 'preview-block';

// Direct children of the Preview that are not part of the user's document
const IGNORED_CHILDREN =
  `.preview-signature, .preview-mention-popup, .placeholder, .${TABLE_MENU_CLASS}, .${TABLE_HANDLE_CLASS}`;

// Blocks containing any of these stay read-only (round-tripping them is Phase 2)
const READ_ONLY_CONTENT = 'table, img, input, iframe, video, audio, svg, object, embed';

const EDITABLE_TOP_LEVEL_TAGS: ReadonlySet<string> = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'HR'
]);

// "@ab" right before the caret, at the start of the text or after whitespace / "("
const MENTION_TRIGGER = /(?:^|[\s(])@(\w{2,})$/;

// Separator used between blocks that weren't neighbours in the original markdown
const BLOCK_SEPARATOR = '\n\n';

const POPUP_GAP_PX = 4;
const POPUP_EDGE_MARGIN_PX = 8;

type SelectionRoot = (Document | ShadowRoot) & { getSelection?: () => Selection | null };

/** A top-level node of the Preview and where its markdown lives in the source. */
interface BlockEntry {
  node: Node;
  from: number;
  to: number;
  /** What the node looked like when its markdown was last written — to detect changes. */
  snapshot: string;
  /** Read-only islands (code, tables, images, rules) are never regenerated from HTML. */
  readOnly: boolean;
}

/** One block of the rebuilt document. */
interface Piece {
  node: Node;
  markdown: string;
  /** Index in the previous entries (also for changed blocks), or null for brand-new content. */
  prevIndex: number | null;
  readOnly: boolean;
}

interface MentionQuery {
  term: string;
  node: Text;
  /** Offset of the "@" in node */
  start: number;
  /** Caret offset in node */
  end: number;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getInitials(name: string): string {
  const parts = name.split(' ').filter(Boolean);
  if (parts.length === 0) return '';
  return parts.length >= 2
    ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
    : name.substring(0, 2).toUpperCase();
}

/**
 * The smallest single change that turns `previous` into `next`: trims the common prefix and
 * suffix (never cutting through an emoji's surrogate pair) so the editor's selection and
 * undo history see only what really changed.
 */
export function minimalEdit(previous: string, next: string): PreviewEdit {
  const maxCommon = Math.min(previous.length, next.length);

  let prefix = 0;
  while (prefix < maxCommon && previous[prefix] === next[prefix]) prefix++;
  if (prefix > 0 && /[\uD800-\uDBFF]/.test(previous[prefix - 1])) prefix--;

  let suffix = 0;
  const maxSuffix = maxCommon - prefix;
  while (
    suffix < maxSuffix &&
    previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]
  ) suffix++;
  if (suffix > 0 && /[\uDC00-\uDFFF]/.test(previous[previous.length - suffix])) suffix--;

  return {
    from: prefix,
    to: previous.length - suffix,
    expected: previous.slice(prefix, previous.length - suffix),
    insert: next.slice(prefix, next.length - suffix)
  };
}

export class PreviewEditController implements TableEditHost {
  private source = '';
  private entries: BlockEntry[] = [];
  private mentionContext: MentionContext | null = null;
  private mentionPopup: HTMLElement | null = null;
  private mentionItems: MentionSuggestion[] = [];
  private mentionIndex = 0;
  private mentionRequestId = 0;
  private mentionTimer: number | null = null;
  private destroyed = false;
  private listeners: Array<{ type: string; handler: EventListener }> = [];

  constructor(
    private readonly container: HTMLElement,
    /** Apply an edit to the editor. Returns false if the editor's text no longer matches. */
    private readonly onEdit: (edit: PreviewEdit) => boolean,
    /** Called when an edit was rejected, so the Preview can be rebuilt from the editor. */
    private readonly onRejected: () => void,
    /** Called after a structural change the Preview can't show in place (table rows/columns), so it is rebuilt from the editor. */
    private readonly onStructureChanged: () => void
  ) {
    // The mention popup is positioned relative to the container
    if (window.getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }

    this.listen('input', event => this.handleInput(event));
    this.listen('keydown', event => this.handleKeyDown(event as KeyboardEvent));
    this.listen('paste', event => this.handlePaste(event as ClipboardEvent));
    this.listen('focusout', () => { this.closeMentionPopup(); });
    // Dropping files or rich content into the Preview isn't supported (it would bypass conversion)
    this.listen('drop', event => event.preventDefault());
  }

  /** The markdown the Preview was last rendered from — block ranges refer to it. */
  setSource(source: string): void {
    this.source = source;
  }

  setMentionContext(context: MentionContext | null): void {
    this.mentionContext = context;
  }

  /**
   * Make the Preview editable and learn where each block lives in the markdown.
   * Call after every render.
   */
  enhance(): void {
    this.closeMentionPopup();
    this.entries = [];

    for (const child of Array.from(this.container.children)) {
      if (!child.classList.contains(BLOCK_CLASS)) continue;

      const from = Number(child.getAttribute('data-from'));
      const to = Number(child.getAttribute('data-to'));
      if (!Number.isFinite(from) || !Number.isFinite(to)) continue;

      const readOnly = !this.isEditableBlock(child as HTMLElement);
      if (readOnly) child.setAttribute('contenteditable', 'false');

      this.entries.push({
        node: child,
        from,
        to,
        snapshot: readOnly ? '' : this.fingerprintOf(child),
        readOnly
      });

      // A table stays a read-only island as a whole, but its cells can be typed into
      if (readOnly) this.enableCellEditing(child as HTMLElement, from, to);
    }

    this.addTrailingParagraph();

    // Documents that couldn't be split into blocks (no wrappers) stay read-only
    this.setEditable(this.entries.length > 0);
  }

  /**
   * A table (or image) can't hold text outside itself, so when one is the last block the caret
   * has nowhere to go below it. Give the Preview an empty paragraph there to click or arrow into.
   * It is not part of the markdown until something is typed in it.
   */
  private addTrailingParagraph(): void {
    const last = this.entries[this.entries.length - 1];
    if (!last || !last.readOnly || !(last.node instanceof Element)) return;

    const paragraph = document.createElement('p');
    paragraph.appendChild(document.createElement('br'));
    last.node.after(paragraph);
  }

  /** The Preview shows no document (empty placeholder): nothing to edit. */
  reset(): void {
    this.source = '';
    this.entries = [];
    this.closeMentionPopup();
    this.setEditable(false);
  }

  /**
   * Apply a formatting command to the Preview selection.
   * Returns false if the selection isn't in editable Preview text, so the caller
   * can fall back to the Write pane.
   */
  applyFormat(format: PreviewFormat): boolean {
    const selection = this.getSelection();
    if (!selection || !this.selectionInEditableArea(selection)) return false;

    // Headings, lists, quotes, rules and nested code blocks don't apply inside a code block
    if (BLOCK_FORMATS.has(format) && this.closestTag(selection.anchorNode, 'pre')) return true;

    try {
      switch (format) {
        case 'bold': this.exec('bold'); break;
        case 'italic': this.exec('italic'); break;
        case 'underline': this.exec('underline'); break;
        case 'strikethrough': this.exec('strikeThrough'); break;
        case 'highlight': this.toggleInline(selection, 'mark'); break;
        case 'inlineCode': this.toggleInline(selection, 'code'); break;
        case 'h1':
        case 'h2':
        case 'h3':
          this.exec('formatBlock', this.closestTag(selection.anchorNode, format) ? 'p' : format);
          break;
        case 'quote':
          if (this.closestTag(selection.anchorNode, 'blockquote')) this.exec('outdent');
          else this.exec('formatBlock', 'blockquote');
          break;
        case 'ul': this.exec('insertUnorderedList'); break;
        case 'ol': this.exec('insertOrderedList'); break;
        case 'link': this.toggleLink(selection); break;
        case 'hr': this.exec('insertHorizontalRule'); break;
        case 'codeBlock': this.insertCodeBlock(selection); break;
      }
    } catch (error) {
      log.warn('Preview format failed:', error);
      return false;
    }

    this.syncFromDom();
    return true;
  }

  /**
   * Where in the markdown the Preview caret is, as the offset just after the block it sits in.
   * Write-pane actions that run on behalf of the Preview (tables, images, templates…) insert here,
   * so they land next to what the user is working on instead of at the Write pane's own cursor,
   * which is wherever it was last left (often the very top). Null if there's no caret in the text.
   */
  getInsertionOffset(): number | null {
    const selection = this.getSelection();
    if (!selection || selection.rangeCount === 0 || !this.inEditableArea(selection.focusNode)) return null;

    let node: Node | null = selection.focusNode;
    while (node && node.parentNode !== this.container) node = node.parentNode;
    if (!node) return null;

    const entry = this.entries.find(candidate => candidate.node === node);
    return entry ? entry.to : null;
  }

  /** The markdown of a Preview block, or null if the block isn't one the Preview tracks. */
  getBlockMarkdown(block: Element): string | null {
    const entry = this.entries.find(candidate => candidate.node === block);
    return entry ? this.source.slice(entry.from, entry.to) : null;
  }

  /**
   * Rewrite one block's markdown (e.g. add a table row) and rebuild the Preview from the editor.
   * The change reaches the editor as a single minimal edit, so undo works as usual.
   * Returns false if the transform declined (null/unchanged) or the editor had moved on.
   */
  transformBlock(block: Element, transform: (markdown: string) => string | null): boolean {
    const entry = this.entries.find(candidate => candidate.node === block);
    if (!entry) return false;

    const previous = this.source.slice(entry.from, entry.to);
    const next = transform(previous);
    if (next === null || next === previous) return false;

    const change = minimalEdit(previous, next);
    const applied = this.onEdit({
      from: entry.from + change.from,
      to: entry.from + change.to,
      expected: change.expected,
      insert: change.insert
    });
    if (!applied) {
      this.onRejected();
      return false;
    }

    this.onStructureChanged();
    return true;
  }

  /** Close the @mention popup. Returns true if it was open. */
  closeMentionPopup(): boolean {
    this.mentionRequestId++;
    if (this.mentionTimer !== null) {
      window.clearTimeout(this.mentionTimer);
      this.mentionTimer = null;
    }
    const wasOpen = this.mentionPopup !== null;
    this.mentionPopup?.remove();
    this.mentionPopup = null;
    this.mentionItems = [];
    return wasOpen;
  }

  destroy(): void {
    this.destroyed = true;
    this.closeMentionPopup();
    for (const { type, handler } of this.listeners) {
      this.container.removeEventListener(type, handler);
    }
    this.listeners = [];
  }

  // ---------------------------------------------------------------------------
  // Editable surface
  // ---------------------------------------------------------------------------

  private listen(type: string, handler: EventListener): void {
    this.container.addEventListener(type, handler);
    this.listeners.push({ type, handler });
  }

  private setEditable(editable: boolean): void {
    if (editable) {
      this.container.setAttribute('contenteditable', 'true');
      // Phase 1: no browser spellcheck squiggles in the Preview (the Write pane has its own)
      this.container.setAttribute('spellcheck', 'false');
    } else {
      this.container.removeAttribute('contenteditable');
      this.container.removeAttribute('spellcheck');
    }
  }

  private isEditableBlock(block: HTMLElement): boolean {
    if (block.children.length === 0) return false;
    if (block.querySelector(READ_ONLY_CONTENT)) return false;
    return Array.from(block.children).every(child => EDITABLE_TOP_LEVEL_TAGS.has(child.tagName));
  }

  /** Whether the node is inside the Preview's editable text (not a read-only island or the signature). */
  private inEditableArea(node: Node | null): boolean {
    if (!node) return false;
    const element = node instanceof Element ? node : node.parentElement;
    if (!element || !this.container.contains(element)) return false;
    if (this.container.getAttribute('contenteditable') !== 'true') return false;
    return element.closest('[contenteditable="false"]') === null;
  }

  private getSelection(): Selection | null {
    const root = this.container.getRootNode() as SelectionRoot;
    return typeof root.getSelection === 'function' ? root.getSelection() : window.getSelection();
  }

  private selectionInEditableArea(selection: Selection): boolean {
    if (selection.rangeCount === 0) return false;
    return this.inEditableArea(selection.anchorNode) && this.inEditableArea(selection.focusNode);
  }

  private closestTag(node: Node | null, tag: string): HTMLElement | null {
    let element: Element | null = node instanceof Element ? node : node?.parentElement ?? null;
    while (element && element !== this.container) {
      if (element.tagName.toLowerCase() === tag) return element as HTMLElement;
      element = element.parentElement;
    }
    return null;
  }

  private exec(command: string, value?: string): boolean {
    return document.execCommand(command, false, value);
  }

  // ---------------------------------------------------------------------------
  // Syncing the Preview back to the markdown
  // ---------------------------------------------------------------------------

  private handleInput(event: Event): void {
    const cell = this.cellOf(event.target);
    if (cell) {
      this.syncCell(cell);
      return;
    }
    if (!this.inEditableArea(event.target as Node)) return;
    this.syncFromDom();
    this.updateMentionPopup();
  }

  // ---------------------------------------------------------------------------
  // Table cells
  // ---------------------------------------------------------------------------

  /**
   * Let the cells of a table block be typed into. Only for tables whose rendering matches their
   * markdown (so a cell's row/column means the same in both), and not for cells holding images
   * or other content that can't be rebuilt from text.
   */
  private enableCellEditing(block: HTMLElement, from: number, to: number): void {
    const table = block.firstElementChild;
    if (!(table instanceof HTMLTableElement) || block.children.length !== 1) return;

    const shape = getTableShape(this.source.slice(from, to));
    if (!shape || table.rows.length !== shape.rows || (table.rows[0]?.cells.length ?? 0) !== shape.columns) return;

    for (const cell of Array.from(table.querySelectorAll('th, td'))) {
      if (cell.querySelector(READ_ONLY_CONTENT)) continue;
      cell.setAttribute('contenteditable', 'true');
    }
  }

  /** The editable table cell an event happened in, or null. */
  private cellOf(target: EventTarget | null): HTMLTableCellElement | null {
    if (!(target instanceof Element)) return null;
    const cell = target.closest('td, th');
    if (!(cell instanceof HTMLTableCellElement) || cell.getAttribute('contenteditable') !== 'true') return null;
    return this.container.contains(cell) ? cell : null;
  }

  /**
   * Write an edited cell's text into the table's markdown. Only that cell changes; the caret stays
   * put because the Preview isn't re-rendered while typing. The block ranges after the table are
   * shifted by however much the text grew or shrank.
   */
  private syncCell(cell: HTMLTableCellElement): void {
    const block = cell.closest(`.${BLOCK_CLASS}`);
    const row = cell.parentElement instanceof HTMLTableRowElement ? cell.parentElement.rowIndex : -1;
    const index = this.entries.findIndex(entry => entry.node === block);
    if (index < 0 || row < 0) return;

    const entry = this.entries[index];
    const text = this.cellMarkdown(cell);
    if (text === null) return; // conversion failed — leave the markdown as it is

    const previous = this.source.slice(entry.from, entry.to);
    const next = setTableCell(previous, row, cell.cellIndex, text);
    if (next === null || next === previous) return;

    const change = minimalEdit(previous, next);
    const applied = this.onEdit({
      from: entry.from + change.from,
      to: entry.from + change.to,
      expected: change.expected,
      insert: change.insert
    });
    if (!applied) {
      this.onRejected();
      return;
    }

    const delta = next.length - previous.length;
    this.source = this.source.slice(0, entry.from) + next + this.source.slice(entry.to);
    this.entries = this.entries.map((candidate, position) => {
      if (position < index) return candidate;
      if (position === index) return { ...candidate, to: candidate.to + delta };
      return { ...candidate, from: candidate.from + delta, to: candidate.to + delta };
    });
  }

  /**
   * After ArrowDown in a cell of the table's last row: if the caret didn't move (no further line
   * in the cell and the browser didn't leave the cell either), put it at the start of whatever
   * follows the table. The browser moves first, so wrapped cell text and any native behaviour keep working.
   */
  private leaveTableIfStuck(cell: HTMLTableCellElement): void {
    const row = cell.parentElement;
    const table = cell.closest('table');
    if (!table || !(row instanceof HTMLTableRowElement) || row.rowIndex !== table.rows.length - 1) return;

    const topBefore = this.caretTop(cell);
    window.setTimeout(() => {
      if (this.destroyed) return;
      const selection = this.getSelection();
      if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) return;

      const anchor = selection.anchorNode;
      const anchorElement = anchor instanceof Element ? anchor : anchor?.parentElement ?? null;
      if (anchorElement?.closest('td, th') !== cell) return; // already left the cell
      if (this.caretTop(cell) !== topBefore) return; // moved to another line of the cell

      this.moveCaretBelow(cell.closest(`.${BLOCK_CLASS}`));
    }, 0);
  }

  /** Vertical position of the caret (or of the cell when the caret has no box, e.g. an empty cell). */
  private caretTop(cell: HTMLElement): number {
    const selection = this.getSelection();
    const caret = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).getClientRects()[0] : undefined;
    return Math.round((caret ?? cell.getBoundingClientRect()).top);
  }

  /** Put the caret at the start of the editable block after `block`, if there is one. */
  private moveCaretBelow(block: Element | null): void {
    let next = block?.nextElementSibling ?? null;
    while (next && next.matches(IGNORED_CHILDREN)) next = next.nextElementSibling;
    if (!(next instanceof HTMLElement) || next.getAttribute('contenteditable') === 'false') return;

    const selection = this.getSelection();
    if (!selection) return;

    // The first real text (not the whitespace Showdown leaves between list tags)
    const walker = document.createTreeWalker(next, NodeFilter.SHOW_TEXT, {
      acceptNode: node => (/\S/.test((node as Text).data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT)
    });
    const firstText = walker.nextNode();

    const range = document.createRange();
    if (firstText) range.setStart(firstText, 0);
    else range.setStart(next, 0);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  /** A cell's content as inline markdown (bold, links, code… survive), or null if conversion fails. */
  private cellMarkdown(cell: HTMLTableCellElement): string | null {
    const html = cell.innerHTML.replace(/<br\s*\/?>/gi, ' ');
    return MarkdownConverter.blockHtmlToMarkdown(`<p>${html}</p>`);
  }

  /** The Preview's top-level nodes that belong to the user's document. */
  private contentNodes(): Node[] {
    return Array.from(this.container.childNodes).filter(node => {
      if (node.nodeType === Node.TEXT_NODE) return (node as Text).data.trim() !== '';
      if (node.nodeType !== Node.ELEMENT_NODE) return false;
      return !(node as Element).matches(IGNORED_CHILDREN);
    });
  }

  private snapshotOf(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return (node as Text).data;
    const element = node as HTMLElement;
    return element.classList.contains(BLOCK_CLASS) ? element.innerHTML : element.outerHTML;
  }

  /**
   * What a node "is", for detecting whether the user changed it. <span> tags are ignored:
   * they carry no markdown meaning, and syntax highlighting and the browser add them on
   * their own, which must not count as an edit.
   */
  private fingerprintOf(node: Node): string {
    return this.snapshotOf(node).replace(/<\/?span\b[^>]*>/gi, '');
  }

  /** The HTML to turn back into markdown for a node. */
  private htmlOf(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return `<p>${escapeHtml((node as Text).data)}</p>`;
    return this.snapshotOf(node);
  }

  /**
   * Rebuild the markdown from the Preview and apply the difference to the editor.
   *
   * Blocks that haven't changed since the last sync keep their original markdown; changed or
   * new blocks are regenerated from their HTML; blocks the user removed are dropped. Blocks that
   * were neighbours before keep the original spacing between them.
   */
  private syncFromDom(): void {
    const previousSource = this.source;
    const previousEntries = this.entries;
    const previousIndex = new Map<Node, number>();
    previousEntries.forEach((entry, index) => previousIndex.set(entry.node, index));

    const pieces: Piece[] = [];
    for (const node of this.contentNodes()) {
      const index = previousIndex.get(node);
      const entry = index !== undefined ? previousEntries[index] : undefined;

      if (entry && (entry.readOnly || this.fingerprintOf(node) === entry.snapshot)) {
        pieces.push({
          node,
          markdown: previousSource.slice(entry.from, entry.to),
          prevIndex: index ?? null,
          readOnly: entry.readOnly
        });
        continue;
      }

      const markdown = MarkdownConverter.blockHtmlToMarkdown(this.htmlOf(node));
      if (markdown === null) return; // conversion failed — leave everything as it is
      if (markdown === '') continue; // emptied block, or a blank paragraph: contributes nothing
      pieces.push({ node, markdown, prevIndex: index ?? null, readOnly: false });
    }

    // Assemble the new markdown, remembering where each piece landed
    const first = previousEntries[0];
    const last = previousEntries[previousEntries.length - 1];
    let next = pieces.length > 0 && first ? previousSource.slice(0, first.from) : '';
    const placed: Array<{ piece: Piece; from: number; to: number }> = [];

    pieces.forEach((piece, i) => {
      if (i > 0) next += this.separatorBetween(pieces[i - 1], piece, previousSource, previousEntries);
      const from = next.length;
      next += piece.markdown;
      placed.push({ piece, from, to: next.length });
    });
    if (pieces.length > 0 && last) next += previousSource.slice(last.to);

    if (next !== previousSource && !this.onEdit(minimalEdit(previousSource, next))) {
      // The editor changed underneath us — rebuild the Preview from it rather than corrupt the text
      this.onRejected();
      return;
    }

    this.source = next;
    this.entries = placed.map(({ piece, from, to }) => ({
      node: piece.node,
      from,
      to,
      snapshot: piece.readOnly ? '' : this.fingerprintOf(piece.node),
      readOnly: piece.readOnly
    }));
  }

  /** The text between two consecutive blocks: the original spacing if they were neighbours, else a blank line. */
  private separatorBetween(
    before: Piece,
    after: Piece,
    previousSource: string,
    previousEntries: BlockEntry[]
  ): string {
    if (before.prevIndex !== null && after.prevIndex === before.prevIndex + 1) {
      return previousSource.slice(previousEntries[before.prevIndex].to, previousEntries[after.prevIndex].from);
    }
    return BLOCK_SEPARATOR;
  }

  // ---------------------------------------------------------------------------
  // Keyboard and paste
  // ---------------------------------------------------------------------------

  private handleKeyDown(event: KeyboardEvent): void {
    // A table cell is one line of markdown: a plain Enter would add a line break that can't be kept
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey && this.cellOf(event.target)) {
      event.preventDefault();
      return;
    }

    // Arrow down from the table's last row: continue below the table
    if (event.key === 'ArrowDown' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const cell = this.cellOf(event.target);
      if (cell) this.leaveTableIfStuck(cell);
    }

    if (!this.mentionPopup) return;

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.moveMentionSelection(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.moveMentionSelection(-1);
        break;
      case 'Enter':
      case 'Tab':
        event.preventDefault();
        this.acceptMention();
        break;
    }
  }

  /** Paste as plain text only: rich HTML or files would bypass the markdown round trip. */
  private handlePaste(event: ClipboardEvent): void {
    // In a table cell: plain text on a single line
    if (this.cellOf(event.target)) {
      event.preventDefault();
      const cellText = (event.clipboardData?.getData('text/plain') ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
      if (cellText) this.exec('insertText', cellText);
      return;
    }

    if (!this.inEditableArea(event.target as Node)) return;
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (text) this.exec('insertText', text);
  }

  // ---------------------------------------------------------------------------
  // Formatting helpers
  // ---------------------------------------------------------------------------

  /**
   * Wrap the selection in <tag>, or unwrap it if the caret is already inside one. With nothing
   * selected it inserts a placeholder (like the Write pane does) and selects it, so typing
   * replaces it. After wrapping a selection the caret is parked just outside, so typing
   * continues as normal text instead of getting stuck inside the formatting.
   */
  private toggleInline(selection: Selection, tag: 'mark' | 'code'): void {
    const existing = this.closestTag(selection.anchorNode, tag);
    if (existing) {
      if (existing.parentElement?.nodeName === 'PRE') return; // that's a code block's <code>, not inline code
      const range = document.createRange();
      range.selectNode(existing);
      selection.removeAllRanges();
      selection.addRange(range);
      this.exec('insertText', existing.textContent ?? '');
      return;
    }

    const selected = selection.toString();
    const text = selected || (tag === 'code' ? INLINE_CODE_PLACEHOLDER : INLINE_MARK_PLACEHOLDER);
    this.exec('insertHTML', `<${tag} ${NEW_ELEMENT_ATTRIBUTE}="1">${escapeHtml(text)}</${tag}>`);

    const inserted = this.container.querySelector<HTMLElement>(`${tag}[${NEW_ELEMENT_ATTRIBUTE}]`);
    if (!inserted) return;
    inserted.removeAttribute(NEW_ELEMENT_ATTRIBUTE);
    if (selected) this.placeCaretAfter(selection, inserted);
    else this.selectContents(selection, inserted);
  }

  /** Insert a fenced code block at the caret (splitting the paragraph if the caret is inside one). */
  private insertCodeBlock(selection: Selection): void {
    const selected = selection.toString();
    this.exec(
      'insertHTML',
      `<pre><code ${NEW_ELEMENT_ATTRIBUTE}="1">${escapeHtml(selected || CODE_BLOCK_PLACEHOLDER)}</code></pre>`
    );

    const code = this.container.querySelector<HTMLElement>(`code[${NEW_ELEMENT_ATTRIBUTE}]`);
    if (!code) return;
    code.removeAttribute(NEW_ELEMENT_ATTRIBUTE);
    if (!selected) this.selectContents(selection, code);
  }

  private selectContents(selection: Selection, element: HTMLElement): void {
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  /** Put the caret right after an inline element, on a zero-width space (dropped when converting to markdown). */
  private placeCaretAfter(selection: Selection, element: HTMLElement): void {
    const spacer = document.createTextNode('​');
    element.after(spacer);
    const range = document.createRange();
    range.setStart(spacer, 1);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  private toggleLink(selection: Selection): void {
    if (this.closestTag(selection.anchorNode, 'a')) {
      this.exec('unlink');
      return;
    }

    // prompt() steals focus, so remember the selection and put it back
    const saved = selection.getRangeAt(0).cloneRange();
    const entered = window.prompt('Link URL', 'https://');
    selection.removeAllRanges();
    selection.addRange(saved);
    if (!entered || !entered.trim()) return;

    const url = /^(https?:|mailto:)/i.test(entered.trim()) ? entered.trim() : `https://${entered.trim()}`;
    if (selection.isCollapsed) {
      this.exec('insertHTML', `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`);
    } else {
      this.exec('createLink', url);
    }
  }

  // ---------------------------------------------------------------------------
  // @mention popup
  // ---------------------------------------------------------------------------

  /** The "@ab" fragment right before the caret, if any. */
  private getMentionQuery(): MentionQuery | null {
    const selection = this.getSelection();
    if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) return null;

    const node = selection.anchorNode;
    if (!(node instanceof Text) || !this.inEditableArea(node)) return null;

    const textBeforeCaret = (node.textContent ?? '').slice(0, selection.anchorOffset);
    const match = textBeforeCaret.match(MENTION_TRIGGER);
    if (!match) return null;

    return {
      term: match[1],
      node,
      start: selection.anchorOffset - match[1].length - 1,
      end: selection.anchorOffset
    };
  }

  private updateMentionPopup(): void {
    const context = this.mentionContext;
    const query = this.getMentionQuery();
    if (!context || !query) {
      this.closeMentionPopup();
      return;
    }

    if (this.mentionTimer !== null) window.clearTimeout(this.mentionTimer);
    const requestId = ++this.mentionRequestId;

    this.mentionTimer = window.setTimeout(async () => {
      this.mentionTimer = null;
      try {
        const suggestions = await getMentionSuggestions(query.term, context);
        // Stale: the user kept typing, moved away, or the composer closed
        if (this.destroyed || requestId !== this.mentionRequestId) return;

        const latest = this.getMentionQuery();
        if (!latest || suggestions.length === 0) {
          this.closeMentionPopup();
          return;
        }
        this.showMentionPopup(suggestions.slice(0, PREVIEW_MENTION_MAX_RESULTS), latest);
      } catch (error) {
        log.warn('Preview mention lookup failed:', error);
        this.closeMentionPopup();
      }
    }, PREVIEW_MENTION_DEBOUNCE_MS);
  }

  private showMentionPopup(items: MentionSuggestion[], query: MentionQuery): void {
    this.mentionItems = items;
    this.mentionIndex = 0;

    if (!this.mentionPopup) {
      const popup = document.createElement('div');
      popup.className = 'preview-mention-popup';
      popup.setAttribute('role', 'listbox');
      // Not part of the document: keep it out of editing and out of the markdown sync
      popup.setAttribute('contenteditable', 'false');
      // Keep focus (and the caret) in the text while interacting with the popup
      popup.addEventListener('mousedown', event => event.preventDefault());
      this.container.appendChild(popup);
      this.mentionPopup = popup;
    }

    const popup = this.mentionPopup;
    popup.replaceChildren(...items.map((item, index) => this.createMentionItem(item, index)));
    this.positionMentionPopup(popup, query);
  }

  private createMentionItem(suggestion: MentionSuggestion, index: number): HTMLElement {
    const row = document.createElement('div');
    row.className = 'preview-mention-item' + (index === this.mentionIndex ? ' active' : '');
    row.setAttribute('role', 'option');

    const avatar = document.createElement('span');
    avatar.className = 'cm-mention-avatar';
    avatar.textContent = getInitials(suggestion.user.name);

    const name = document.createElement('span');
    name.className = 'preview-mention-name';
    name.textContent = suggestion.user.name;

    const detail = document.createElement('span');
    detail.className = 'preview-mention-detail';
    detail.textContent = suggestion.isCaseContext ? `${suggestion.user.email} (case)` : suggestion.user.email;

    row.append(avatar, name, detail);
    row.addEventListener('mousedown', event => {
      event.preventDefault();
      this.mentionIndex = index;
      this.acceptMention();
    });
    return row;
  }

  private positionMentionPopup(popup: HTMLElement, query: MentionQuery): void {
    const range = document.createRange();
    range.setStart(query.node, query.end);
    range.collapse(true);

    let rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0 && rect.top === 0 && rect.left === 0) {
      // A collapsed range can report no box — fall back to the line's element
      rect = (query.node.parentElement ?? this.container).getBoundingClientRect();
    }

    const box = this.container.getBoundingClientRect();
    const scrollLeft = this.container.scrollLeft;
    const scrollTop = this.container.scrollTop;

    let left = rect.left - box.left + scrollLeft;
    let top = rect.bottom - box.top + scrollTop + POPUP_GAP_PX;

    popup.style.left = '0px';
    popup.style.top = '0px';
    const width = popup.offsetWidth;
    const height = popup.offsetHeight;

    // Keep it inside the pane horizontally, and flip above the caret if it would run off the bottom
    left = Math.max(0, Math.min(left, this.container.clientWidth + scrollLeft - width - POPUP_EDGE_MARGIN_PX));
    if (rect.bottom + height + POPUP_GAP_PX > box.bottom && rect.top - box.top > height) {
      top = rect.top - box.top + scrollTop - height - POPUP_GAP_PX;
    }

    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
  }

  private moveMentionSelection(step: number): void {
    if (!this.mentionPopup || this.mentionItems.length === 0) return;
    const count = this.mentionItems.length;
    this.mentionIndex = (this.mentionIndex + step + count) % count;

    this.mentionPopup.querySelectorAll('.preview-mention-item').forEach((row, index) => {
      row.classList.toggle('active', index === this.mentionIndex);
      if (index === this.mentionIndex) (row as HTMLElement).scrollIntoView({ block: 'nearest' });
    });
  }

  /** Replace the typed "@ab" with "@[Full Name] " — the same text the editor's autocomplete inserts. */
  private acceptMention(): void {
    const suggestion = this.mentionItems[this.mentionIndex];
    const query = this.getMentionQuery();
    const selection = this.getSelection();
    if (!suggestion || !query || !selection) {
      this.closeMentionPopup();
      return;
    }

    const range = document.createRange();
    range.setStart(query.node, query.start);
    range.setEnd(query.node, query.end);
    selection.removeAllRanges();
    selection.addRange(range);

    this.closeMentionPopup();
    trackEvent('mention_inserted', { source: 'preview' });
    // The resulting input event syncs the markdown
    this.exec('insertText', `@[${suggestion.user.name}] `);
  }
}
