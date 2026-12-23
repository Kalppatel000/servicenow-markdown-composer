/**
 * Preview Tables
 *
 * Easy row/column editing for tables in the Preview, modelled on OneNote:
 *  - Right-click a cell: Insert row above/below, Insert column left/right, Delete row/column.
 *  - Hover near a row line (at the table's left edge) or a column line (at its top edge):
 *    a "+" appears that inserts a row/column right there — including at the very end.
 *
 * Table cells in the Preview are read-only, so the change is made on the table's MARKDOWN
 * (see shared/markdown-table.ts) and the Preview is then rebuilt from the editor.
 */

import { PREVIEW_TABLE_CONFIG } from '../shared/config';
import {
  deleteTableColumn,
  deleteTableRow,
  getTableShape,
  insertTableColumn,
  insertTableRow,
  TableShape
} from '../shared/markdown-table';
import { trackEvent } from '../shared/analytics';

const BLOCK_CLASS = 'preview-block';
export const TABLE_MENU_CLASS = 'preview-table-menu';
export const TABLE_HANDLE_CLASS = 'preview-table-handle';

type TableAction = 'insert_row' | 'delete_row' | 'insert_column' | 'delete_column';

/** What the controls need from the Preview's editing layer. */
export interface TableEditHost {
  /** The markdown of a Preview block, or null if the block isn't mapped to the source. */
  getBlockMarkdown(block: Element): string | null;
  /** Replace the block's markdown with the transform's result. False if nothing changed or the edit was rejected. */
  transformBlock(block: Element, transform: (markdown: string) => string | null): boolean;
}

interface TableContext {
  block: Element;
  shape: TableShape;
}

interface InsertPoint {
  kind: 'row' | 'column';
  /** Index the new row/column gets (see insertTableRow / insertTableColumn). */
  at: number;
  /** Viewport position of the line the "+" sits on. */
  x: number;
  y: number;
}

interface MenuItem {
  label: string;
  enabled: boolean;
  hint?: string;
  run: () => void;
}

export class PreviewTableControls {
  private menu: HTMLElement | null = null;
  private handle: HTMLElement | null = null;
  private handleTarget: { context: TableContext; point: InsertPoint } | null = null;
  private pointer: { x: number; y: number } | null = null;
  private frame: number | null = null;
  private outsideRoot: EventTarget | null = null;
  private listeners: Array<{ type: string; handler: EventListener }> = [];

  constructor(
    private readonly container: HTMLElement,
    private readonly host: TableEditHost
  ) {
    this.listen('contextmenu', event => this.handleContextMenu(event as MouseEvent));
    this.listen('mousemove', event => this.handleMouseMove(event as MouseEvent));
    this.listen('mouseleave', () => this.hideHandle());
    this.listen('scroll', () => {
      this.hideHandle();
      this.closeMenu();
    });
  }

  /** The Preview was re-rendered: everything that was drawn over it is gone. */
  reset(): void {
    this.cancelFrame();
    this.removeOutsideListener();
    this.menu = null;
    this.handle = null;
    this.handleTarget = null;
    this.pointer = null;
  }

  /** Close the right-click menu. Returns true if it was open. */
  closeMenu(): boolean {
    const wasOpen = this.menu !== null;
    this.menu?.remove();
    this.menu = null;
    this.removeOutsideListener();
    return wasOpen;
  }

  destroy(): void {
    this.cancelFrame();
    this.closeMenu();
    this.hideHandle();
    for (const { type, handler } of this.listeners) {
      this.container.removeEventListener(type, handler);
    }
    this.listeners = [];
  }

  // ---------------------------------------------------------------------------
  // Tables
  // ---------------------------------------------------------------------------

  private listen(type: string, handler: EventListener): void {
    this.container.addEventListener(type, handler);
    this.listeners.push({ type, handler });
  }

  /**
   * The table's source info, or null if it can't be edited safely — not a top-level table block,
   * or the rendered table doesn't match its markdown (row/column numbers would point at the wrong cell).
   */
  private describe(table: HTMLTableElement): TableContext | null {
    const block = table.parentElement;
    if (!block || !block.classList.contains(BLOCK_CLASS)) return null;

    const markdown = this.host.getBlockMarkdown(block);
    if (markdown === null) return null;

    const shape = getTableShape(markdown);
    if (!shape) return null;
    if (table.rows.length !== shape.rows || (table.rows[0]?.cells.length ?? 0) !== shape.columns) return null;

    return { block, shape };
  }

  private apply(context: TableContext, action: TableAction, transform: (markdown: string) => string | null): void {
    this.closeMenu();
    this.hideHandle();
    if (this.host.transformBlock(context.block, transform)) {
      trackEvent('preview_table_edit', { action });
    }
  }

  // ---------------------------------------------------------------------------
  // Right-click menu
  // ---------------------------------------------------------------------------

  private handleContextMenu(event: MouseEvent): void {
    if (!(event.target instanceof Element)) return;

    const cell = event.target.closest('td, th');
    const table = cell?.closest('table');
    if (!(cell instanceof HTMLTableCellElement) || !(table instanceof HTMLTableElement)) return;
    if (!this.container.contains(table)) return;

    const context = this.describe(table);
    const row = cell.parentElement instanceof HTMLTableRowElement ? cell.parentElement.rowIndex : -1;
    if (!context || row < 0) return;

    event.preventDefault();
    this.hideHandle();
    this.showMenu(event.clientX, event.clientY, context, row, cell.cellIndex);
  }

  private showMenu(clientX: number, clientY: number, context: TableContext, row: number, column: number): void {
    this.closeMenu();
    const { shape } = context;

    const items: Array<MenuItem | null> = [
      {
        label: 'Insert row above',
        enabled: row >= 1,
        hint: row < 1 ? 'The header row stays on top' : undefined,
        run: () => this.apply(context, 'insert_row', markdown => insertTableRow(markdown, row))
      },
      {
        label: 'Insert row below',
        enabled: true,
        run: () => this.apply(context, 'insert_row', markdown => insertTableRow(markdown, row + 1))
      },
      {
        label: 'Insert column left',
        enabled: true,
        run: () => this.apply(context, 'insert_column', markdown => insertTableColumn(markdown, column))
      },
      {
        label: 'Insert column right',
        enabled: true,
        run: () => this.apply(context, 'insert_column', markdown => insertTableColumn(markdown, column + 1))
      },
      null,
      {
        label: 'Delete row',
        enabled: shape.rows > 1,
        hint: shape.rows > 1 ? undefined : "A table's only row can't be deleted",
        run: () => this.apply(context, 'delete_row', markdown => deleteTableRow(markdown, row))
      },
      {
        label: 'Delete column',
        enabled: shape.columns > 1,
        hint: shape.columns > 1 ? undefined : "A table's only column can't be deleted",
        run: () => this.apply(context, 'delete_column', markdown => deleteTableColumn(markdown, column))
      }
    ];

    const menu = document.createElement('div');
    menu.className = TABLE_MENU_CLASS;
    menu.setAttribute('role', 'menu');
    // Not part of the document: keep it out of editing and out of the markdown sync
    menu.setAttribute('contenteditable', 'false');
    // Keep focus (and the caret) where it is while using the menu
    menu.addEventListener('mousedown', event => event.preventDefault());

    for (const item of items) {
      menu.appendChild(item ? this.createMenuItem(item) : this.createSeparator());
    }

    this.container.appendChild(menu);
    this.menu = menu;
    this.placeNear(menu, clientX, clientY);
    this.addOutsideListener(menu);
  }

  private createMenuItem(item: MenuItem): HTMLElement {
    const element = document.createElement('div');
    element.className = 'preview-table-menu-item';
    element.setAttribute('role', 'menuitem');
    element.textContent = item.label;
    if (item.hint) element.title = item.hint;

    if (item.enabled) {
      element.addEventListener('click', item.run);
    } else {
      element.classList.add('disabled');
      element.setAttribute('aria-disabled', 'true');
    }
    return element;
  }

  private createSeparator(): HTMLElement {
    const separator = document.createElement('div');
    separator.className = 'preview-table-menu-separator';
    separator.setAttribute('role', 'separator');
    return separator;
  }

  /** Put an overlay at a viewport point, kept inside the visible part of the Preview. */
  private placeNear(element: HTMLElement, clientX: number, clientY: number): void {
    const box = this.container.getBoundingClientRect();
    const { scrollLeft, scrollTop, clientWidth, clientHeight } = this.container;
    const margin = PREVIEW_TABLE_CONFIG.MENU_EDGE_MARGIN_PX;

    element.style.left = '0px';
    element.style.top = '0px';
    const width = element.offsetWidth;
    const height = element.offsetHeight;

    let left = clientX - box.left + scrollLeft;
    let top = clientY - box.top + scrollTop;

    left = Math.max(scrollLeft, Math.min(left, scrollLeft + clientWidth - width - margin));
    // Flip upward when it would run off the bottom
    if (top + height > scrollTop + clientHeight - margin) top = Math.max(scrollTop, top - height);

    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
  }

  private readonly handleOutsidePress = (event: Event): void => {
    if (this.menu && !event.composedPath().includes(this.menu)) this.closeMenu();
  };

  private addOutsideListener(menu: HTMLElement): void {
    this.removeOutsideListener();
    const root = menu.getRootNode();
    root.addEventListener('mousedown', this.handleOutsidePress, true);
    this.outsideRoot = root;
  }

  private removeOutsideListener(): void {
    this.outsideRoot?.removeEventListener('mousedown', this.handleOutsidePress, true);
    this.outsideRoot = null;
  }

  // ---------------------------------------------------------------------------
  // Hover "+" handles
  // ---------------------------------------------------------------------------

  private handleMouseMove(event: MouseEvent): void {
    if (this.menu) return;
    this.pointer = { x: event.clientX, y: event.clientY };
    if (this.frame !== null) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = null;
      this.updateHandle();
    });
  }

  private cancelFrame(): void {
    if (this.frame !== null) {
      window.cancelAnimationFrame(this.frame);
      this.frame = null;
    }
  }

  private updateHandle(): void {
    const pointer = this.pointer;
    if (!pointer || this.menu) {
      this.hideHandle();
      return;
    }

    for (const table of Array.from(this.container.querySelectorAll<HTMLTableElement>(`.${BLOCK_CLASS} > table`))) {
      const point = this.findInsertPoint(table, pointer);
      if (!point) continue;

      const context = this.describe(table);
      if (!context) continue;

      this.showHandle(context, point);
      return;
    }
    this.hideHandle();
  }

  /**
   * Is the pointer near a row line (along the table's left edge) or a column line (along its top
   * edge)? Positions come from the cells, because the Preview styles tables as display: block and
   * the table element's own box isn't the grid.
   */
  private findInsertPoint(table: HTMLTableElement, pointer: { x: number; y: number }): InsertPoint | null {
    const rows = Array.from(table.rows);
    const firstCells = rows.length > 0 ? Array.from(rows[0].cells) : [];
    if (firstCells.length === 0) return null;

    const firstRect = firstCells[0].getBoundingClientRect();
    const left = firstRect.left;
    const top = firstRect.top;
    const right = firstCells[firstCells.length - 1].getBoundingClientRect().right;
    const bottom = rows[rows.length - 1].getBoundingClientRect().bottom;
    const { HANDLE_REACH_PX: reach, BOUNDARY_SNAP_PX: snap } = PREVIEW_TABLE_CONFIG;

    // Row line: row i's bottom edge is where a row at index i + 1 would go (nothing goes above the header)
    if (Math.abs(pointer.x - left) <= reach && pointer.y >= top && pointer.y <= bottom + snap) {
      const lines = rows.map((row, index) => ({ at: index + 1, y: row.getBoundingClientRect().bottom }));
      const nearest = this.nearestLine(lines.map(line => line.y), pointer.y, snap);
      if (nearest !== null) return { kind: 'row', at: lines[nearest].at, x: left, y: lines[nearest].y };
    }

    // Column line: each header cell's left edge, plus the table's right edge
    if (Math.abs(pointer.y - top) <= reach && pointer.x >= left - snap && pointer.x <= right + snap) {
      const xs = [...firstCells.map(cell => cell.getBoundingClientRect().left), right];
      const nearest = this.nearestLine(xs, pointer.x, snap);
      if (nearest !== null) return { kind: 'column', at: nearest, x: xs[nearest], y: top };
    }

    return null;
  }

  /** Index of the position closest to `value`, if within `snap`. */
  private nearestLine(positions: number[], value: number, snap: number): number | null {
    let best: number | null = null;
    let bestDistance = snap;
    for (let index = 0; index < positions.length; index++) {
      const distance = Math.abs(positions[index] - value);
      if (distance <= bestDistance) {
        best = index;
        bestDistance = distance;
      }
    }
    return best;
  }

  private showHandle(context: TableContext, point: InsertPoint): void {
    const handle = this.handle ?? this.createHandle();
    this.handleTarget = { context, point };

    const label = point.kind === 'row' ? 'Insert row' : 'Insert column';
    handle.title = label;
    handle.setAttribute('aria-label', label);

    const box = this.container.getBoundingClientRect();
    const half = PREVIEW_TABLE_CONFIG.HANDLE_SIZE_PX / 2;
    handle.style.left = `${point.x - box.left + this.container.scrollLeft - half}px`;
    handle.style.top = `${point.y - box.top + this.container.scrollTop - half}px`;
    handle.style.display = '';
  }

  private createHandle(): HTMLElement {
    const handle = document.createElement('div');
    handle.className = TABLE_HANDLE_CLASS;
    handle.setAttribute('role', 'button');
    handle.setAttribute('contenteditable', 'false');
    handle.textContent = '+';
    handle.style.width = `${PREVIEW_TABLE_CONFIG.HANDLE_SIZE_PX}px`;
    handle.style.height = `${PREVIEW_TABLE_CONFIG.HANDLE_SIZE_PX}px`;
    // Keep focus (and the caret) where it is
    handle.addEventListener('mousedown', event => event.preventDefault());
    handle.addEventListener('click', () => {
      const target = this.handleTarget;
      if (!target) return;
      const { context, point } = target;
      if (point.kind === 'row') {
        this.apply(context, 'insert_row', markdown => insertTableRow(markdown, point.at));
      } else {
        this.apply(context, 'insert_column', markdown => insertTableColumn(markdown, point.at));
      }
    });

    this.container.appendChild(handle);
    this.handle = handle;
    return handle;
  }

  private hideHandle(): void {
    if (this.handle) this.handle.style.display = 'none';
    this.handleTarget = null;
  }
}
