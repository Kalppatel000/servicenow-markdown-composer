/**
 * Markdown Converter
 *
 * Wrapper around Showdown.js for markdown to HTML conversion
 */

import * as showdown from 'showdown';
import TurndownService from 'turndown';
import { SHOWDOWN_CONFIG } from './config';
import { AttachmentResolver } from '../services/attachment-resolver';
import { createLogger } from './logger';
import { escapeHtml, sanitizeHtml } from './html-sanitizer';

const log = createLogger('markdown-converter');

export class MarkdownConverter {
  private static converter: showdown.Converter | null = null;
  private static isInitialized = false;
  private static attachmentResolver: AttachmentResolver | null = null;

  // Table border/header colors for exported HTML (insert/copy).
  // Preview's own theme CSS never travels with content into ServiceNow or the
  // clipboard, so these values are inlined directly onto the table elements.
  private static readonly EXPORT_TABLE_BORDER = '#d0d7de';
  private static readonly EXPORT_TABLE_HEADER_BG = '#f6f8fa';

  /**
   * Initialize Showdown converter
   */
  static async initialize(): Promise<void> {
    // Already initialized
    if (this.isInitialized && this.converter) {
      return Promise.resolve();
    }

    this.createConverter();
  }

  /**
   * Set attachment resolver for converting attachment: URLs
   */
  static setAttachmentResolver(resolver: AttachmentResolver): void {
    this.attachmentResolver = resolver;
  }

  /**
   * Create attachment extension factory
   */
  private static createAttachmentExtension(
    regex: RegExp,
    parser: (match: string, ...groups: string[]) => { alt: string; sysId: string; width?: string }
  ) {
    return {
      type: 'lang' as const,
      regex,
      replace: (match: string, ...groups: string[]) => {
        if (!this.attachmentResolver) return match;

        const { alt, sysId, width } = parser(match, ...groups);
        const url = this.attachmentResolver.resolve(sysId);
        const widthAttr = width ? ` width="${width}"` : '';
        // The alt text comes from the user's markdown: a quote in it must not end the attribute.
        // (& is left alone: in the <img> form it is already an entity and must not be encoded twice.)
        const safeAlt = alt.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

        return `<img src="${url}" alt="${safeAlt}"${widthAttr}>`;
      }
    };
  }

  /**
   * Create and configure Showdown converter instance
   */
  private static createConverter(): void {
    // Extension 1: HTML img tag with attachment: URLs (new syntax with width support)
    const htmlImgAttachmentExtension = this.createAttachmentExtension(
      /<img\s+[^>]*src=["']attachment:([a-f0-9]+)["'][^>]*>/gi,
      (match: string, sysId: string) => {
        const altMatch = match.match(/alt=["']([^"']*)["']/);
        const widthMatch = match.match(/width=["']?(\d+)["']?/);

        return {
          alt: altMatch ? altMatch[1] : '',
          sysId,
          width: widthMatch ? widthMatch[1] : undefined
        };
      }
    );

    // Extension 2: Markdown image syntax with attachment: URLs (backward compatibility)
    const markdownImgAttachmentExtension = this.createAttachmentExtension(
      /!\[([^\]]*)\]\(attachment:([a-f0-9]+)\)/gi,
      (_match: string, altText: string, sysId: string) => ({
        alt: altText,
        sysId
      })
    );

    this.converter = new showdown.Converter({
      ...SHOWDOWN_CONFIG,
      extensions: [htmlImgAttachmentExtension, markdownImgAttachmentExtension]
    });
    this.converter.setFlavor('github');
    // GitHub flavor enables tablesHeaderId, which adds id="..." to every <th>.
    // ServiceNow doesn't need these and they clutter the inserted HTML.
    this.converter.setOption('tablesHeaderId', false);
    // GitHub flavor enables ghMentions, which converts @word to a GitHub profile link.
    // SNComposer has its own SN mention system; bare @name must stay as plain text.
    this.converter.setOption('ghMentions', false);
    this.isInitialized = true;
  }

  /**
   * Convert markdown to HTML
   */
  static markdownToHtml(markdown: string): string {
    // Every caller puts the result into innerHTML, so a failure returns the markdown escaped,
    // never as raw HTML: the sanitizer is the only thing that may let markup through.
    if (!this.isInitialized || !this.converter) {
      log.error('Converter not initialized');
      return escapeHtml(markdown);
    }

    try {
      const cleaned = this.stripSpanTags(markdown);
      const withEncodedUrls = this.encodeParensInLinkUrls(cleaned);
      // Pre-extract fenced code blocks before Showdown runs.
      // Showdown's ghCodeBlocks and ordered-list parsers can race; list syntax inside a
      // fence sometimes renders as <ol> instead of <pre><code> (Showdown issue #832).
      const { preProcessed, codeBlocks } = this.extractFencedCodeBlocks(withEncodedUrls);
      const rawHtml = this.converter.makeHtml(preProcessed);
      const html = codeBlocks.length > 0
        ? this.restoreFencedCodeBlocks(rawHtml, codeBlocks)
        : rawHtml;
      return this.sanitize(html);
    } catch (error) {
      log.error('Markdown conversion error:', error);
      return escapeHtml(markdown);
    }
  }

  /**
   * Extract fenced code blocks from markdown, replacing them with unique placeholders.
   * The blocks are pre-converted to <pre><code> HTML so Showdown never sees the content
   * and cannot accidentally parse list syntax inside a fence as <ol>.
   */
  private static extractFencedCodeBlocks(
    markdown: string
  ): { preProcessed: string; codeBlocks: Array<{ id: string; html: string }> } {
    const codeBlocks: Array<{ id: string; html: string }> = [];

    const preProcessed = markdown.replace(
      /(^|\n)(`{3,}|~{3,})([ \t]*)([^\n]*)\n([\s\S]*?)\n\2([ \t]*)/g,
      (_match, pre, _fence, _sp, lang, content, _trail) => {
        const id = `SNCOMPOSER_FENCE_${codeBlocks.length}`;
        // The info string is free text ("js title=x", or a quote that would end the attribute):
        // keep only its first word, and only characters a language name can contain.
        const langName = lang.trim().split(/\s+/)[0].replace(/[^\w+#.-]/g, '');
        const langClass = langName ? ` class="language-${langName}"` : '';
        const encoded = content
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
        codeBlocks.push({ id, html: `<pre><code${langClass}>${encoded}\n</code></pre>` });
        return `${pre}\n\n${id}\n\n`;
      }
    );

    return { preProcessed, codeBlocks };
  }

  /**
   * Restore pre-converted code blocks into the Showdown HTML output.
   * Showdown may wrap the placeholder in <p> tags; both forms are replaced.
   */
  private static restoreFencedCodeBlocks(
    html: string,
    codeBlocks: Array<{ id: string; html: string }>
  ): string {
    let result = html;
    for (const { id, html: codeHtml } of codeBlocks) {
      result = result
        .replace(new RegExp(`<p>${id}</p>`, 'g'), codeHtml)
        .replace(new RegExp(id, 'g'), codeHtml);
    }
    return result;
  }

  /**
   * Convert markdown to HTML for insertion into ServiceNow or the clipboard.
   * ServiceNow does not apply the composer's preview CSS to inserted/pasted
   * content, so table borders and padding are inlined directly onto the
   * elements here to survive outside the shadow DOM.
   */
  static markdownToHtmlForExport(markdown: string): string {
    return this.inlineTableStyles(this.markdownToHtml(markdown));
  }

  /**
   * Add inline border/padding styles to table/th/td elements.
   * Existing inline styles (e.g. Showdown's per-column text-align) are kept
   * and win over these defaults on any conflicting property.
   */
  private static inlineTableStyles(html: string): string {
    const temp = document.createElement('div');
    temp.innerHTML = html;

    temp.querySelectorAll('table').forEach((table) => {
      this.prependStyle(
        table,
        `border-collapse: collapse; width: 100%; margin: 16px 0; border: 1px solid ${this.EXPORT_TABLE_BORDER};`
      );
    });
    temp.querySelectorAll('th').forEach((th) => {
      this.prependStyle(
        th,
        `border: 1px solid ${this.EXPORT_TABLE_BORDER}; padding: 8px 12px; background: ${this.EXPORT_TABLE_HEADER_BG}; font-weight: 600;`
      );
    });
    temp.querySelectorAll('td').forEach((td) => {
      this.prependStyle(td, `border: 1px solid ${this.EXPORT_TABLE_BORDER}; padding: 8px 12px;`);
    });

    return temp.innerHTML;
  }

  /**
   * Prepend default styles to an element's style attribute so any existing
   * inline declaration overrides the default on the same property.
   */
  private static prependStyle(el: Element, defaults: string): void {
    const existing = el.getAttribute('style');
    el.setAttribute('style', existing ? `${defaults} ${existing}` : defaults);
  }

  /**
   * Convert HTML to markdown
   */
  static htmlToMarkdown(html: string): string {
    try {
      const turndown = new TurndownService({
        headingStyle: 'atx',
        codeBlockStyle: 'fenced',
        emDelimiter: '*',
        strongDelimiter: '**',
        bulletListMarker: '-'
      });

      // Preserve line breaks
      turndown.addRule('lineBreak', {
        filter: 'br',
        replacement: () => '\n'
      });

      // GFM table support — TurndownService has no built-in table handling.
      // First cell in each row gets `| ` prefix; subsequent cells get ` ` so the
      // trailing ` |` of each cell acts as the column separator for the next.
      const tableCellContent = (content: string, node: Node): string => {
        const siblings = Array.from((node.parentNode as Element).children);
        const index = siblings.indexOf(node as Element);
        return (index === 0 ? '| ' : ' ') + content.trim() + ' |';
      };

      turndown.addRule('tableCell', {
        filter: ['th', 'td'],
        replacement: (content, node) => tableCellContent(content, node)
      });

      turndown.addRule('tableRow', {
        filter: 'tr',
        replacement: (content, node) => {
          const el = node as Element;
          const isHeader =
            el.parentElement?.nodeName === 'THEAD' ||
            (el.parentElement?.nodeName !== 'TBODY' &&
              Array.from(el.children)[0]?.nodeName === 'TH');

          if (!isHeader) return '\n' + content;

          const alignMap: Record<string, string> = { left: ':--', right: '--:', center: ':-:' };
          const separators = Array.from(el.children)
            .map((cell, i) => {
              const align = ((cell as HTMLElement).style?.textAlign ||
                cell.getAttribute('align') || '').toLowerCase();
              const border = alignMap[align] || '---';
              return (i === 0 ? '| ' : ' ') + border + ' |';
            })
            .join('');
          return '\n' + content + '\n' + separators;
        }
      });

      turndown.addRule('tableSection', {
        filter: ['thead', 'tbody', 'tfoot'],
        replacement: (content) => content
      });

      turndown.addRule('table', {
        filter: ['table'],
        replacement: (content) => '\n\n' + content + '\n\n'
      });

      return turndown.turndown(html);
    } catch (error) {
      log.error('HTML to markdown conversion error:', error);
      return html;
    }
  }

  private static blockTurndown: TurndownService | null = null;

  // Code blocks are swapped for placeholders while the rest of a block is cleaned up, then put
  // back, so cleanup never touches code (blank lines and trailing spaces inside code matter).
  private static codeBlockStash: string[] = [];
  private static readonly CODE_MARK_OPEN = '';
  private static readonly CODE_MARK_CLOSE = '';

  /** Text of a code element, turning the <br>/<div> line breaks a browser's Enter key makes into newlines. */
  private static codeText(node: Node): string {
    let text = '';
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        text += (child as Text).data;
      } else if (child.nodeName === 'BR') {
        text += '\n';
      } else if (child.nodeType === 1) {
        const startsOwnLine = child.nodeName === 'DIV' || child.nodeName === 'P';
        if (startsOwnLine && text !== '' && !text.endsWith('\n')) text += '\n';
        text += this.codeText(child);
      }
    }
    return text;
  }

  /**
   * Turndown tuned to round-trip what markdownToHtml produces, for the editable Preview.
   * (htmlToMarkdown, by contrast, is built for importing ServiceNow field HTML.)
   */
  private static getBlockTurndown(): TurndownService {
    if (this.blockTurndown) return this.blockTurndown;

    const turndown = new TurndownService({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      emDelimiter: '*',
      strongDelimiter: '**',
      bulletListMarker: '-',
      hr: '---'
    });

    turndown.addRule('lineBreak', {
      filter: 'br',
      replacement: () => '\n'
    });

    // Single-space list markers ("- item", "1. item") like people type,
    // instead of Turndown's default "-   item".
    turndown.addRule('listItem', {
      filter: 'li',
      replacement: (content, node) => {
        const parent = node.parentNode as HTMLElement;
        let prefix = '- ';
        if (parent.nodeName === 'OL') {
          const start = parent.getAttribute('start');
          const index = Array.prototype.indexOf.call(parent.children, node);
          prefix = `${start ? Number(start) + index : index + 1}. `;
        }
        const body = content
          .replace(/^\n+/, '')
          .replace(/\n+$/, '\n')
          .replace(/\n/gm, '\n' + ' '.repeat(prefix.length));
        return prefix + body + (node.nextSibling && !/\n$/.test(body) ? '\n' : '');
      }
    });

    // Fenced code blocks. Text is read from the DOM (so Prism's highlighting spans and browser
    // line breaks don't matter) and set aside until cleanup is done.
    turndown.addRule('codeBlock', {
      filter: node => node.nodeName === 'PRE' && !!node.firstChild && node.firstChild.nodeName === 'CODE',
      replacement: (_content, node) => {
        const code = node.firstChild as HTMLElement;
        // Prism tags blocks that have no language as "language-none" — not a real language
        const language = ((code.getAttribute('class') || '').match(/language-(\S+)/)?.[1] ?? '').replace(/^none$/, '');
        const text = this.codeText(code).replace(/ /g, ' ').replace(/\n+$/, '');
        // A fence longer than any run of backticks inside the code, so the code can't close it early
        const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map(run => run.length));
        const fence = '`'.repeat(Math.max(3, longestRun + 1));
        this.codeBlockStash.push(`${fence}${language}\n${text}\n${fence}`);
        return `\n\n${this.CODE_MARK_OPEN}${this.codeBlockStash.length - 1}${this.CODE_MARK_CLOSE}\n\n`;
      }
    });

    // Inline HTML the toolbar writes (<u>, <mark>) must survive the round trip
    turndown.addRule('underline', {
      filter: 'u',
      replacement: content => (content.trim() ? `<u>${content}</u>` : '')
    });

    turndown.addRule('highlight', {
      filter: 'mark',
      replacement: content => (content.trim() ? `<mark>${content}</mark>` : '')
    });

    // Browsers produce <strike>/<s> for strikethrough; the markdown dialect uses ~~
    turndown.addRule('strikethrough', {
      filter: node => ['DEL', 'S', 'STRIKE'].includes(node.nodeName),
      replacement: content => (content.trim() ? `~~${content}~~` : '')
    });

    this.blockTurndown = turndown;
    return turndown;
  }

  /**
   * Convert the HTML of one edited Preview block back to markdown.
   * Returns null if conversion fails, so the caller can leave the source untouched.
   */
  static blockHtmlToMarkdown(html: string): string | null {
    this.codeBlockStash = [];
    try {
      const markdown = this.getBlockTurndown().turndown(html);
      const cleaned = this.encodeParensInLinkUrls(this.cleanBlockMarkdown(markdown));
      return this.restoreCodeBlocks(cleaned);
    } catch (error) {
      log.error('Block HTML to markdown conversion error:', error);
      return null;
    } finally {
      this.codeBlockStash = [];
    }
  }

  /**
   * Put the set-aside code blocks back. Inside a list item the placeholder is indented, so the
   * fence and every code line get the same indentation to stay part of that item.
   */
  private static restoreCodeBlocks(markdown: string): string {
    const pattern = new RegExp(`^([ \\t]*)${this.CODE_MARK_OPEN}(\\d+)${this.CODE_MARK_CLOSE}`, 'gm');
    return markdown.replace(pattern, (_match, indent: string, index: string) =>
      this.codeBlockStash[Number(index)]
        .split('\n')
        .map(line => (line === '' ? line : indent + line))
        .join('\n'));
  }

  /**
   * Undo Turndown's over-eager escaping and contenteditable artifacts so an edited
   * block reads like hand-written markdown.
   */
  private static cleanBlockMarkdown(markdown: string): string {
    return markdown
      .replace(/ /g, ' ')
      // Zero-width spaces are used to park the caret outside inline formatting; they aren't content
      .replace(/[​﻿]/g, '')
      // Keep @[Name] mentions intact — Turndown escapes the brackets
      .replace(/@\\\[((?:[^\]\\\n]|\\.)+?)\\\]/g, (_match, name: string) =>
        `@[${name.replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1')}]`)
      // Underscores inside a word are literal text in this dialect, no escape needed
      .replace(/(\w)\\_(?=\w)/g, '$1_')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /**
   * Sanitize HTML output: allowlist of elements, attributes, URL schemes and inline styles,
   * parsed in an inert document. See shared/html-sanitizer.ts.
   */
  static sanitize(html: string): string {
    return sanitizeHtml(html);
  }

  /**
   * Encode parentheses inside markdown link URLs to prevent Showdown
   * from misinterpreting ) as the link closing delimiter.
   * [text](url_with_(parens)) → [text](url_with_%28parens%29)
   */
  private static encodeParensInLinkUrls(markdown: string): string {
    return markdown.replace(
      /\[([^\]]*)\]\(([^)]*\([^)]*\)[^)]*)\)/g,
      (_match, text, url) => {
        const encoded = url.replace(/\(/g, '%28').replace(/\)/g, '%29');
        return `[${text}](${encoded})`;
      }
    );
  }

  /**
   * Strip HTML <span> tags (preserving content) to prevent
   * Showdown's "maximum nesting of 10 spans reached" error.
   * Span tags carry no semantic value in markdown context.
   */
  private static stripSpanTags(markdown: string): string {
    return markdown.replace(/<\/?span[^>]*>/gi, '');
  }

  /**
   * Check if converter is ready
   */
  static isReady(): boolean {
    return this.isInitialized && this.converter !== null;
  }
}
