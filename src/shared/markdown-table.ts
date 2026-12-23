/**
 * Markdown table structure edits (pure — no DOM).
 *
 * Insert / delete a row or column in a GFM pipe table given as markdown text, for the
 * Preview's table controls. Row 0 is the header; the delimiter line (| --- | --- |) is not a
 * row. Every function returns the new markdown, or null when the table can't be parsed or
 * the change isn't allowed (so callers can simply do nothing).
 *
 * Untouched lines are returned byte-for-byte, so the editor sees a minimal change. Cell text
 * and spacing are never trimmed: columns are added/removed by splicing the raw `|`-separated
 * segments. Escaped pipes (\|) are not separators.
 */

const EMPTY_CELL = '  ';
const DELIMITER_CELL_TEXT = '---';
const DELIMITER_CELL = /^\s*:?-+:?\s*$/;

interface TableRow {
  /** The line exactly as written — used as-is while the row is untouched. */
  raw: string;
  indent: string;
  leading: boolean;
  trailing: boolean;
  /** Raw text of each cell, spacing included. */
  cells: string[];
  dirty: boolean;
}

interface ParsedTable {
  header: TableRow;
  delimiter: TableRow;
  body: TableRow[];
  columns: number;
}

export interface TableShape {
  /** Rows including the header. */
  rows: number;
  columns: number;
}

function endsWithUnescapedPipe(text: string): boolean {
  if (!text.endsWith('|')) return false;
  let backslashes = 0;
  for (let i = text.length - 2; i >= 0 && text[i] === '\\'; i--) backslashes++;
  return backslashes % 2 === 0;
}

function splitCells(text: string): string[] {
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '\\' && i + 1 < text.length) {
      current += char + text[i + 1];
      i++;
    } else if (char === '|') {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells;
}

function parseRow(line: string): TableRow {
  const indent = line.slice(0, line.length - line.trimStart().length);
  let body = line.trim();
  const leading = body.startsWith('|');
  if (leading) body = body.slice(1);
  const trailing = endsWithUnescapedPipe(body);
  if (trailing) body = body.slice(0, -1);
  return { raw: line, indent, leading, trailing, cells: splitCells(body), dirty: false };
}

function rowText(row: TableRow): string {
  if (!row.dirty) return row.raw;
  // A single cell needs its outer pipes, or the line stops being a table row
  const leading = row.leading || row.cells.length === 1;
  const trailing = row.trailing || row.cells.length === 1;
  return `${row.indent}${leading ? '|' : ''}${row.cells.join('|')}${trailing ? '|' : ''}`;
}

/** Make a row exactly `columns` cells wide (GFM ignores extra cells and pads missing ones). */
function fitToColumns(row: TableRow, columns: number): void {
  while (row.cells.length < columns) row.cells.push(EMPTY_CELL);
  row.cells.length = columns;
  row.dirty = true;
}

function parseTable(markdown: string): ParsedTable | null {
  const lines = markdown.split('\n');
  if (lines.length < 2) return null;

  const header = parseRow(lines[0]);
  const delimiter = parseRow(lines[1]);

  const hasPipe = header.leading || header.trailing || header.cells.length > 1;
  if (!hasPipe) return null;
  if (!delimiter.cells.every(cell => DELIMITER_CELL.test(cell))) return null;
  if (delimiter.cells.length !== header.cells.length) return null;

  const body: TableRow[] = [];
  for (const line of lines.slice(2)) {
    if (line.trim() === '') return null; // a table block has no blank lines
    body.push(parseRow(line));
  }

  return { header, delimiter, body, columns: header.cells.length };
}

function serialize(table: ParsedTable): string {
  return [table.header, table.delimiter, ...table.body].map(rowText).join('\n');
}

function blankRow(table: ParsedTable): TableRow {
  return {
    raw: '',
    indent: table.header.indent,
    leading: table.header.leading,
    trailing: table.header.trailing,
    cells: Array.from({ length: table.columns }, () => EMPTY_CELL),
    dirty: true
  };
}

/**
 * Make text safe for one table cell: a cell is a single line, and a bare `|` would split it.
 * Pipes that are already escaped (an odd number of backslashes before them) are left alone.
 */
function toCellText(text: string): string {
  const flat = text.replace(/\s*[\r\n]+\s*/g, ' ').trim();
  let result = '';
  let backslashes = 0;
  for (const char of flat) {
    result += char === '|' && backslashes % 2 === 0 ? '\\|' : char;
    backslashes = char === '\\' ? backslashes + 1 : 0;
  }
  return result;
}

/**
 * Set the text of one cell (row 0 = header). Only that cell changes; every other cell and line
 * keeps its exact text. Newlines are folded into spaces and bare pipes escaped.
 */
export function setTableCell(markdown: string, row: number, column: number, text: string): string | null {
  const table = parseTable(markdown);
  if (!table) return null;
  const total = 1 + table.body.length;
  if (!Number.isInteger(row) || row < 0 || row >= total) return null;
  if (!Number.isInteger(column) || column < 0 || column >= table.columns) return null;

  const target = row === 0 ? table.header : table.body[row - 1];
  fitToColumns(target, table.columns);
  const cellText = toCellText(text);
  target.cells[column] = cellText === '' ? EMPTY_CELL : ` ${cellText} `;
  return serialize(table);
}

/** Rows (header included) and columns of the table, or null if the text isn't a table. */
export function getTableShape(markdown: string): TableShape | null {
  const table = parseTable(markdown);
  return table ? { rows: 1 + table.body.length, columns: table.columns } : null;
}

/**
 * Insert an empty row so it becomes row `at` (1 = right under the header, rows = at the end).
 * Nothing goes above the header: it always stays the first row.
 */
export function insertTableRow(markdown: string, at: number): string | null {
  const table = parseTable(markdown);
  if (!table) return null;
  if (!Number.isInteger(at) || at < 1 || at > 1 + table.body.length) return null;

  table.body.splice(at - 1, 0, blankRow(table));
  return serialize(table);
}

/**
 * Delete row `row` (0 = header). Deleting the header promotes the next row to header.
 * A table's only row can't be deleted.
 */
export function deleteTableRow(markdown: string, row: number): string | null {
  const table = parseTable(markdown);
  if (!table) return null;
  const total = 1 + table.body.length;
  if (!Number.isInteger(row) || row < 0 || row >= total || total < 2) return null;

  if (row === 0) {
    const promoted = table.body.shift();
    if (!promoted) return null;
    fitToColumns(promoted, table.columns);
    table.header = promoted;
  } else {
    table.body.splice(row - 1, 1);
  }
  return serialize(table);
}

/** Insert an empty column so it becomes column `at` (0 = leftmost, columns = rightmost). */
export function insertTableColumn(markdown: string, at: number): string | null {
  const table = parseTable(markdown);
  if (!table) return null;
  if (!Number.isInteger(at) || at < 0 || at > table.columns) return null;

  for (const row of [table.header, table.delimiter, ...table.body]) {
    fitToColumns(row, table.columns);
    row.cells.splice(at, 0, row === table.delimiter ? DELIMITER_CELL_TEXT : EMPTY_CELL);
  }
  return serialize(table);
}

/** Delete column `column` (0 = leftmost). A table's only column can't be deleted. */
export function deleteTableColumn(markdown: string, column: number): string | null {
  const table = parseTable(markdown);
  if (!table) return null;
  if (!Number.isInteger(column) || column < 0 || column >= table.columns || table.columns < 2) return null;

  for (const row of [table.header, table.delimiter, ...table.body]) {
    fitToColumns(row, table.columns);
    row.cells.splice(column, 1);
  }
  return serialize(table);
}
