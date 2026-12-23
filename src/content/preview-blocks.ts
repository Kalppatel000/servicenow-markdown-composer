/**
 * Preview Blocks
 *
 * Pure helpers (no DOM) for the editable Preview: split markdown into top-level
 * blocks with source ranges, so an edit made in the Preview can patch just the
 * markdown of the block that changed and leave everything else untouched.
 */

export interface SourceBlock {
  /** Start offset in the source markdown (inclusive) */
  from: number;
  /** End offset (exclusive) — end of the block's last non-blank line */
  to: number;
  /** Exact source text, markdown.slice(from, to) */
  text: string;
}

// A line that starts a list item (used to recognise a list block)
const LIST_ITEM_START = /^\s{0,3}(?:[-*+]|\d+[.)])\s+/;

// A line that keeps a list going across a blank line: another item, or an indented continuation
const LIST_CONTINUATION = /^(?:\s*(?:[-*+]|\d+[.)])\s+|\s{2,}\S|\t\S)/;

// Opening or closing code fence (``` or ~~~)
const FENCE_OPEN = /^\s{0,3}(`{3,}|~{3,})/;
const FENCE_CLOSE = /^\s{0,3}(`{3,}|~{3,})\s*$/;

// Reference-style link definition: [id]: https://...
const REFERENCE_DEFINITION = /^\s{0,3}\[[^\]]+\]:\s*\S+/m;

/**
 * Match a line that opens a code fence. A backtick fence can't have backticks after
 * it (that's inline code like ```x```, not a fence).
 */
function matchFenceOpen(line: string): RegExpMatchArray | null {
  const match = line.match(FENCE_OPEN);
  if (!match) return null;
  if (match[1][0] === '`' && line.slice(match[0].length).includes('`')) return null;
  return match;
}

/**
 * Add a blank line before horizontal rules that directly follow text, so `---`
 * isn't read as a setext heading (which would turn the previous line into an H2).
 * Only ever inserts blank lines.
 */
export function normalizeHorizontalRules(markdown: string): string {
  const lines = markdown.split('\n');
  const result: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const isHorizontalRule = /^[-*_]{3,}$/.test(line.trim());

    if (isHorizontalRule && i > 0) {
      const prevLine = result[result.length - 1];
      if (prevLine && prevLine.trim() !== '') {
        result.push('');
      }
    }

    result.push(line);
  }

  return result.join('\n');
}

/**
 * Whether the document can be rendered block by block. Reference-style links resolve
 * against definitions elsewhere in the document, so those documents are rendered whole.
 */
export function canSplitIntoBlocks(markdown: string): boolean {
  return !REFERENCE_DEFINITION.test(markdown);
}

/**
 * Split markdown into top-level blocks (paragraphs, headings, lists, quotes, tables,
 * fenced code). Blocks are separated by blank lines, except that a list continues across
 * blank lines while the next line is another item or an indented continuation, and a code
 * fence always forms its own block (blank lines inside a fence don't split it).
 *
 * Offsets refer to the exact input string: markdown.slice(block.from, block.to) === block.text.
 */
export function splitMarkdownBlocks(markdown: string): SourceBlock[] {
  const blocks: SourceBlock[] = [];
  const lines = markdown.split('\n');

  let offset = 0;
  let start = -1;          // offset where the current block begins (-1 = no open block)
  let end = -1;            // end offset of the current block's last non-blank line
  let blockIsList = false;
  let blankSinceLastLine = false;
  let fence: { char: string; length: number } | null = null;

  const flush = (): void => {
    if (start !== -1) {
      blocks.push({ from: start, to: end, text: markdown.slice(start, end) });
    }
    start = -1;
    end = -1;
    blockIsList = false;
    blankSinceLastLine = false;
  };

  for (const line of lines) {
    const lineStart = offset;
    const lineEnd = lineStart + line.length;
    offset = lineEnd + 1; // skip the '\n'

    // Inside a code fence everything belongs to the block, blank lines included
    if (fence) {
      end = lineEnd;
      const closing = line.match(FENCE_CLOSE);
      if (closing && closing[1][0] === fence.char && closing[1].length >= fence.length) {
        fence = null;
        flush(); // the fenced block ends at its closing fence
      }
      continue;
    }

    if (line.trim() === '') {
      if (start !== -1) blankSinceLastLine = true;
      continue;
    }

    const fenceOpen = matchFenceOpen(line);

    if (start !== -1) {
      if (fenceOpen) {
        flush(); // a fence always starts its own block
      } else if (blankSinceLastLine && !(blockIsList && LIST_CONTINUATION.test(line))) {
        flush();
      }
    }

    if (start === -1) {
      start = lineStart;
      blockIsList = LIST_ITEM_START.test(line);
    }

    blankSinceLastLine = false;
    end = lineEnd;

    if (fenceOpen) {
      fence = { char: fenceOpen[1][0], length: fenceOpen[1].length };
    }
  }

  flush();
  return blocks;
}
