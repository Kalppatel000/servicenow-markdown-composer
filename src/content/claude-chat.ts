/**
 * Claude Chat Component
 *
 * Embedded chat UI for conversing with Claude directly inside
 * the Markdown Composer. Communicates with the service worker
 * via Chrome ports for streaming responses.
 *
 * Security: Assistant responses are rendered via MarkdownConverter
 * (Showdown with sanitization), same as the existing Preview pane.
 * User messages are rendered as textContent (no HTML).
 */

import { ClaudeChatMessage } from '../shared/types';
import { CLAUDE_QUICK_ACTIONS } from '../shared/claude-prompts';
import { MarkdownConverter } from '../shared/markdown-converter';
import { redactPII, unredactPII } from '../shared/pii-redactor';

export class ClaudeChatComponent {
  private container: HTMLElement;
  private messagesEl!: HTMLElement;
  private inputEl!: HTMLTextAreaElement;
  private sendBtn!: HTMLButtonElement;
  private quickActionsEl!: HTMLElement;
  private chatHistory: ClaudeChatMessage[] = [];
  private currentSystemPrompt: string = '';
  private isStreaming = false;
  private currentAssistantEl: HTMLElement | null = null;
  private currentAssistantText = '';
  private port: chrome.runtime.Port | null = null;
  private onUseInEditor: ((text: string) => void) | null = null;
  private getEditorContent: (() => string) | null = null;
  private piiMap: Record<string, string> = {};

  constructor(
    container: HTMLElement,
    callbacks: {
      onUseInEditor: (text: string) => void;
      getEditorContent: () => string;
    }
  ) {
    this.container = container;
    this.onUseInEditor = callbacks.onUseInEditor;
    this.getEditorContent = callbacks.getEditorContent;
    this.buildUI();
    this.setupEventListeners();
  }

  private buildUI(): void {
    // Quick actions row
    this.quickActionsEl = document.createElement('div');
    this.quickActionsEl.className = 'claude-quick-actions';

    const supportBtn = document.createElement('button');
    supportBtn.className = 'claude-quick-action-btn';
    supportBtn.dataset.prompt = 'SUPPORT_WRITING';
    supportBtn.textContent = 'Support Writing';

    const techBtn = document.createElement('button');
    techBtn.className = 'claude-quick-action-btn';
    techBtn.dataset.prompt = 'SN_TECHNICAL';
    techBtn.textContent = 'SN Technical';

    const newChatBtn = document.createElement('button');
    newChatBtn.className = 'claude-new-chat-btn';
    newChatBtn.title = 'New Chat';
    newChatBtn.textContent = 'New Chat';

    this.quickActionsEl.appendChild(supportBtn);
    this.quickActionsEl.appendChild(techBtn);
    this.quickActionsEl.appendChild(newChatBtn);

    // Messages area
    this.messagesEl = document.createElement('div');
    this.messagesEl.className = 'claude-messages';
    this.showWelcome();

    // Input area
    const inputArea = document.createElement('div');
    inputArea.className = 'claude-input-area';

    this.inputEl = document.createElement('textarea');
    this.inputEl.className = 'claude-input';
    this.inputEl.placeholder = 'Ask Claude...';
    this.inputEl.rows = 2;

    this.sendBtn = document.createElement('button');
    this.sendBtn.className = 'claude-send-btn';
    this.sendBtn.title = 'Send';
    this.sendBtn.textContent = 'Send';

    inputArea.appendChild(this.inputEl);
    inputArea.appendChild(this.sendBtn);

    this.container.appendChild(this.quickActionsEl);
    this.container.appendChild(this.messagesEl);
    this.container.appendChild(inputArea);
  }

  private showWelcome(): void {
    const welcome = document.createElement('div');
    welcome.className = 'claude-welcome';

    const title = document.createElement('p');
    const strong = document.createElement('strong');
    strong.textContent = 'Claude Chat';
    title.appendChild(strong);

    const desc = document.createElement('p');
    desc.textContent = 'Ask Claude to help rewrite responses, troubleshoot ServiceNow issues, or write scripts.';

    const hint = document.createElement('p');
    hint.className = 'claude-welcome-hint';
    hint.textContent = 'Use the quick actions above or type a message below.';

    welcome.appendChild(title);
    welcome.appendChild(desc);
    welcome.appendChild(hint);

    this.messagesEl.appendChild(welcome);
  }

  private setupEventListeners(): void {
    // Send button
    this.sendBtn.addEventListener('click', () => {
      if (this.isStreaming) {
        this.abortStream();
      } else {
        void this.sendMessage();
      }
    });

    // Enter to send, Shift+Enter for newline
    this.inputEl.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (!this.isStreaming) {
          void this.sendMessage();
        }
      }
    });

    // Quick action buttons
    this.quickActionsEl.addEventListener('click', (e: Event) => {
      const btn = (e.target as HTMLElement).closest('.claude-quick-action-btn') as HTMLElement;
      if (btn) {
        const promptKey = btn.dataset.prompt as keyof typeof CLAUDE_QUICK_ACTIONS;
        const action = CLAUDE_QUICK_ACTIONS[promptKey];
        if (action) {
          this.currentSystemPrompt = action.systemPrompt;
          const editorContent = this.getEditorContent?.() || '';
          const message = editorContent
            ? `${action.starterMessage}\n\n---\n\n${editorContent}`
            : action.starterMessage;
          this.inputEl.value = message;
          this.inputEl.focus();
          this.inputEl.setSelectionRange(0, action.starterMessage.length);
        }
      }

      const newChatBtn = (e.target as HTMLElement).closest('.claude-new-chat-btn');
      if (newChatBtn) {
        this.clearChat();
      }
    });
  }

  private async sendMessage(): Promise<void> {
    const content = this.inputEl.value.trim();
    if (!content) return;

    // Clear welcome message on first send
    const welcome = this.messagesEl.querySelector('.claude-welcome');
    if (welcome) welcome.remove();

    // Display original in UI (textContent — no XSS risk), then redact before Claude sees it
    this.appendUserMessage(content);
    const { redacted, map } = redactPII(content);
    this.piiMap = { ...this.piiMap, ...map }; // accumulate across turns
    this.chatHistory.push({ role: 'user', content: redacted });
    this.inputEl.value = '';
    this.inputEl.style.height = 'auto';

    // Start streaming
    this.setStreaming(true);
    this.currentAssistantText = '';
    this.currentAssistantEl = this.createAssistantBubble();

    try {
      this.port = chrome.runtime.connect({ name: 'claude-chat' });

      this.port.onMessage.addListener((msg) => {
        if (msg.type === 'delta' && msg.text) {
          this.currentAssistantText += msg.text;
          this.renderAssistantBubble();
          this.scrollToBottom();
        } else if (msg.type === 'done') {
          this.finishStream();
        } else if (msg.type === 'error') {
          this.showError(msg.message);
          this.setStreaming(false);
        }
      });

      this.port.onDisconnect.addListener(() => {
        if (this.isStreaming) {
          this.finishStream();
        }
      });

      this.port.postMessage({
        type: 'CLAUDE_CHAT_REQUEST',
        messages: this.chatHistory,
        systemPrompt: this.currentSystemPrompt
      });
    } catch (error: any) {
      this.showError(`Connection error: ${error.message}`);
      this.setStreaming(false);
    }
  }

  private finishStream(): void {
    this.completeAssistantTurn();
    this.setStreaming(false);
    this.port = null;
  }

  private abortStream(): void {
    if (this.port) {
      this.port.postMessage({ type: 'CLAUDE_CHAT_ABORT' });
      this.port.disconnect();
      this.port = null;
    }
    this.completeAssistantTurn();
    this.setStreaming(false);
  }

  // Unredact Claude's response, re-render the bubble, store in history, and wire "Use in Editor".
  // Called from both finishStream() and abortStream() so the logic lives in one place.
  private completeAssistantTurn(): void {
    if (!this.currentAssistantText) return;
    const unredacted = unredactPII(this.currentAssistantText, this.piiMap);
    this.currentAssistantText = unredacted; // update before renderAssistantBubble reads the field
    this.renderAssistantBubble();
    this.chatHistory.push({ role: 'assistant', content: unredacted });
    this.addUseInEditorButton(this.currentAssistantEl!, unredacted);
  }

  private setStreaming(streaming: boolean): void {
    this.isStreaming = streaming;
    this.sendBtn.textContent = streaming ? 'Stop' : 'Send';
    this.sendBtn.classList.toggle('streaming', streaming);
    this.inputEl.disabled = streaming;
  }

  private appendUserMessage(content: string): void {
    const bubble = document.createElement('div');
    bubble.className = 'claude-message user';
    bubble.textContent = content; // textContent — safe, no HTML
    this.messagesEl.appendChild(bubble);
    this.scrollToBottom();
  }

  private createAssistantBubble(): HTMLElement {
    const bubble = document.createElement('div');
    bubble.className = 'claude-message assistant';

    const typingIndicator = document.createElement('div');
    typingIndicator.className = 'claude-typing';
    for (let i = 0; i < 3; i++) {
      typingIndicator.appendChild(document.createElement('span'));
    }
    bubble.appendChild(typingIndicator);

    this.messagesEl.appendChild(bubble);
    this.scrollToBottom();
    return bubble;
  }

  private renderAssistantBubble(): void {
    if (!this.currentAssistantEl) return;
    // Rendered via MarkdownConverter (Showdown sanitization) — same as Preview pane
    const sanitizedHtml = MarkdownConverter.markdownToHtml(this.currentAssistantText);
    this.currentAssistantEl.innerHTML = sanitizedHtml;
  }

  private addUseInEditorButton(bubble: HTMLElement, text: string): void {
    const actions = document.createElement('div');
    actions.className = 'claude-message-actions';

    const useBtn = document.createElement('button');
    useBtn.className = 'claude-use-in-editor';
    useBtn.textContent = 'Use in Editor';
    useBtn.addEventListener('click', () => {
      this.onUseInEditor?.(text);
    });

    const copyBtn = document.createElement('button');
    copyBtn.className = 'claude-copy-response';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(text).then(() => {
        copyBtn.textContent = 'Copied!';
        setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
      });
    });

    actions.appendChild(useBtn);
    actions.appendChild(copyBtn);
    bubble.appendChild(actions);
  }

  private showError(message: string): void {
    const errorEl = document.createElement('div');
    errorEl.className = 'claude-message error';
    errorEl.textContent = message; // textContent — safe
    this.messagesEl.appendChild(errorEl);
    this.scrollToBottom();
    this.currentAssistantEl?.remove();
    this.currentAssistantEl = null;
  }

  private scrollToBottom(): void {
    this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
  }

  private clearChat(): void {
    this.chatHistory = [];
    this.piiMap = {};
    this.currentSystemPrompt = '';
    this.currentAssistantEl = null;
    this.currentAssistantText = '';
    // Clear messages and show welcome
    while (this.messagesEl.firstChild) {
      this.messagesEl.removeChild(this.messagesEl.firstChild);
    }
    this.showWelcome();
  }

  /**
   * Cleanup on composer close
   */
  destroy(): void {
    if (this.port) {
      this.port.disconnect();
      this.port = null;
    }
    this.chatHistory = [];
    this.isStreaming = false;
  }
}
