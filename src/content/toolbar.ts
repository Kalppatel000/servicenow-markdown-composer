/**
 * Toolbar Component
 *
 * Renders formatting buttons and handles markdown insertion
 */

import { ToolbarButton } from '../shared/types';

export class Toolbar {
  private container: HTMLElement;
  private onFormatCallback: (action: string, data: string | File) => void;
  private fileInput: HTMLInputElement | null = null;

  constructor(container: HTMLElement, onFormat: (action: string, data: string | File) => void) {
    this.container = container;
    this.onFormatCallback = onFormat;
  }

  /**
   * Render toolbar buttons
   */
  render(): void {
    this.container.innerHTML = '';
    this.container.className = 'composer-toolbar';

    const buttonGroups = this.getButtonGroups();

    buttonGroups.forEach((group, index) => {
      // Create group container
      const groupEl = document.createElement('div');
      groupEl.className = 'toolbar-group';

      group.forEach((button) => {
        const btnElement = this.createButton(button);
        groupEl.appendChild(btnElement);
      });

      this.container.appendChild(groupEl);

      // Add divider after each group except the last
      if (index < buttonGroups.length - 1) {
        const divider = document.createElement('div');
        divider.className = 'toolbar-divider';
        this.container.appendChild(divider);
      }
    });

    // Create hidden file input for image uploads
    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept = 'image/*';
    this.fileInput.style.display = 'none';
    this.fileInput.addEventListener('change', () => this.handleFileSelected());
    this.container.appendChild(this.fileInput);

    // Add developer credit
    const credit = this.createCredit();
    this.container.appendChild(credit);
  }

  /**
   * Get button definitions organized into groups
   */
  private getButtonGroups(): ToolbarButton[][] {
    return [
      // Text formatting
      [
        { id: 'bold', label: 'B', icon: '𝐁', tooltip: 'Bold (Ctrl+B)', action: 'wrap', markdown: '**text**', shortcuts: ['Ctrl+B'] },
        { id: 'italic', label: 'I', icon: '𝐼', tooltip: 'Italic (Ctrl+I)', action: 'wrap', markdown: '*text*', shortcuts: ['Ctrl+I'] },
        { id: 'underline', label: 'U', icon: 'U̲', tooltip: 'Underline (Cmd+U)', action: 'wrap', markdown: '<u>text</u>', shortcuts: ['Cmd+U'] },
        { id: 'strikethrough', label: 'S', icon: 'S̶', tooltip: 'Strikethrough', action: 'wrap', markdown: '~~text~~' },
        { id: 'highlight', label: 'HL', icon: 'HL', tooltip: 'Highlight (Ctrl+Shift+H)', action: 'wrap', markdown: '<mark>text</mark>', shortcuts: ['Ctrl+Shift+H'] },
      ],
      // Headings
      [
        { id: 'h1', label: 'H1', icon: 'H₁', tooltip: 'Heading 1', action: 'prefix', markdown: '# ' },
        { id: 'h2', label: 'H2', icon: 'H₂', tooltip: 'Heading 2', action: 'prefix', markdown: '## ' },
        { id: 'h3', label: 'H3', icon: 'H₃', tooltip: 'Heading 3', action: 'prefix', markdown: '### ' },
      ],
      // Lists
      [
        { id: 'ul', label: '• List', icon: '•', tooltip: 'Unordered List', action: 'list', markdown: '- ' },
        { id: 'ol', label: '1. List', icon: '1.', tooltip: 'Ordered List', action: 'list', markdown: '1. ' },
      ],
      // Link & Search
      [
        { id: 'link', label: 'Link', icon: '🔗', tooltip: 'Link (Ctrl+K)', action: 'template', markdown: '[text](url)', shortcuts: ['Ctrl+K'] },
        { id: 'find', label: 'Find', icon: '🔍', tooltip: 'Find and Replace (Ctrl+F)', action: 'find', markdown: '', shortcuts: ['Ctrl+F'] },
      ],
      // Code
      [
        { id: 'code', label: 'Code', icon: '</>', tooltip: 'Code Block', action: 'block', markdown: '```\ncode\n```' },
        { id: 'inlineCode', label: '`code`', icon: '`', tooltip: 'Inline Code', action: 'wrap', markdown: '`code`' },
      ],
      // Blocks
      [
        { id: 'quote', label: 'Quote', icon: '"', tooltip: 'Blockquote', action: 'prefix', markdown: '> ' },
        { id: 'table', label: 'Table', icon: '⊞', tooltip: 'Table', action: 'block', markdown: '| Header 1 | Header 2 |\n|----------|----------|\n| Cell 1   | Cell 2   |' },
        { id: 'hr', label: 'HR', icon: '━━', tooltip: 'Horizontal Rule', action: 'block', markdown: '---' },
      ],
      // Media & Tools
      [
        { id: 'image', label: 'Image', icon: '🖼️', tooltip: 'Upload Image', action: 'upload', markdown: '' },
        { id: 'templates', label: 'Templates', icon: '📋', tooltip: 'Insert or manage templates', action: 'dropdown', markdown: '', dropdown: true },
        { id: 'resize', label: 'Resize', icon: '⛶', tooltip: 'Expand composer (1.5x)', action: 'resize', markdown: '' },
      ],
    ];
  }

  /**
   * Create button element
   */
  private createButton(button: ToolbarButton): HTMLElement {
    const btn = document.createElement('button');
    btn.className = 'toolbar-button';
    btn.setAttribute('data-action', button.action);
    btn.setAttribute('data-markdown', button.markdown);
    btn.setAttribute('data-button-id', button.id);
    btn.setAttribute('title', button.tooltip);
    btn.textContent = button.icon;

    // Don't take focus on press: formatting acts on the selection that's already there, whether
    // that's in the Write pane or an editable Preview block (taking focus would drop the caret)
    btn.addEventListener('mousedown', (e) => e.preventDefault());

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();

      if (button.action === 'upload') {
        this.fileInput?.click();
      } else if (button.action === 'dropdown' && button.id === 'templates') {
        // Show templates panel
        this.onFormatCallback('templates-show', '');
      } else {
        this.onFormatCallback(button.action, button.markdown);
      }
    });

    return btn;
  }

  /**
   * Handle file selection from file input
   */
  private handleFileSelected(): void {
    if (this.fileInput?.files?.[0]) {
      const file = this.fileInput.files[0];
      this.onFormatCallback('upload', file);
      this.fileInput.value = ''; // Reset for next upload
    }
  }

  /**
   * Create developer credit element
   */
  private createCredit(): HTMLElement {
    const credit = document.createElement('span');
    credit.className = 'toolbar-credit';
    credit.textContent = 'Developed by: Kalp Patel';
    credit.style.cssText = `
      margin-left: auto;
      font-size: 12px;
      color: #656d76;
      white-space: nowrap;
      padding: 0 8px;
    `;
    return credit;
  }

  /**
   * Destroy toolbar
   */
  destroy(): void {
    this.container.innerHTML = '';
  }
}
