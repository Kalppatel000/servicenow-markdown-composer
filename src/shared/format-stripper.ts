/**
 * Format Stripper
 *
 * Removes all markdown formatting while preserving plain text
 */

export class FormatStripper {
  /**
   * Strip all markdown formatting from text
   */
  static strip(markdown: string): string {
    let text = markdown;

    // 1. Remove code blocks (fenced) - must be first to avoid processing code content
    text = text.replace(/```[\s\S]*?```/g, (match) => {
      // Extract code content between backticks
      const code = match.replace(/```.*?\n/, '').replace(/```$/, '');
      return code;
    });

    // 2. Remove indented code blocks (4 spaces or tab at line start)
    text = text.replace(/^(?: {4}|\t).+$/gm, (match) => {
      return match.replace(/^(?: {4}|\t)/, '');
    });

    // 3. Remove headers (ATX style: # Header)
    text = text.replace(/^#{1,6}\s+(.+)$/gm, '$1');

    // 4. Remove headers (Setext style: underlined with = or -)
    text = text.replace(/^(.+)\n[=\-]{2,}$/gm, '$1');

    // 5. Remove images (including attachment: syntax)
    text = text.replace(/!\[([^\]]*)\]\([^\)]+\)/g, '$1');

    // 6. Remove links
    text = text.replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1');

    // 7. Remove inline code
    text = text.replace(/`([^`]+)`/g, '$1');

    // 8. Remove bold and italic (nested)
    text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '$1'); // ***text***
    text = text.replace(/___([^_]+)___/g, '$1'); // ___text___

    // 9. Remove bold
    text = text.replace(/\*\*([^*]+)\*\*/g, '$1'); // **text**
    text = text.replace(/__([^_]+)__/g, '$1'); // __text__

    // 10. Remove italic
    text = text.replace(/\*([^*]+)\*/g, '$1'); // *text*
    text = text.replace(/_([^_]+)_/g, '$1'); // _text_

    // 11. Remove strikethrough
    text = text.replace(/~~([^~]+)~~/g, '$1');

    // 12. Remove task lists
    text = text.replace(/^[\s-]*\[[ xX]\]\s+/gm, '');

    // 13. Remove unordered lists
    text = text.replace(/^[\s]*[-*+]\s+/gm, '');

    // 14. Remove ordered lists
    text = text.replace(/^[\s]*\d+\.\s+/gm, '');

    // 15. Remove blockquotes
    text = text.replace(/^>\s+/gm, '');

    // 16. Remove horizontal rules
    text = text.replace(/^[\s]*[-*_]{3,}[\s]*$/gm, '');

    // 17. Remove tables (complex - convert to plain text)
    text = this.stripTables(text);

    // 18. Remove HTML tags
    text = text.replace(/<[^>]+>/g, '');

    // 19. Unescape markdown escape characters
    text = text.replace(/\\([\\`*_{}[\]()#+\-.!])/g, '$1');

    // 20. Normalize whitespace (remove extra blank lines)
    text = text.replace(/\n{3,}/g, '\n\n');

    // 21. Trim leading/trailing whitespace
    text = text.trim();

    return text;
  }

  /**
   * Strip table formatting
   */
  private static stripTables(text: string): string {
    // Match markdown tables
    const tableRegex = /\|(.+)\|\n\|[-:\s|]+\|\n((?:\|.+\|\n?)+)/g;

    return text.replace(tableRegex, (match) => {
      // Extract rows
      const rows = match.split('\n').filter(row => row.trim());

      // Remove separator row (second row with dashes)
      const contentRows = rows.filter((row, index) => {
        if (index === 1 && /^[\s|:-]+$/.test(row)) {
          return false;
        }
        return true;
      });

      // Extract cell content
      const plainRows = contentRows.map(row => {
        return row
          .split('|')
          .filter(cell => cell.trim())
          .map(cell => cell.trim())
          .join(' ');
      });

      return plainRows.join('\n');
    });
  }
}
