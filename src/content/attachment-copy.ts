/**
 * Attachment Copy — Case ↔ CaseTask
 *
 * Injects a copy panel into SN's attachment modal for two directions:
 *   • Case modal (sn_customerservice_case)  → shows open CaseTasks as targets
 *   • CaseTask modal (sn_customerservice_task) → shows the parent Case as target
 *
 * Uses the native SN checkboxes for attachment selection.
 */

import { MessageType, CaseTaskInfo, ParentCaseInfo } from '../shared/types';
import { ServiceNowContextDetector } from './servicenow-context';
import { trackEvent } from '../shared/analytics';
import { createLogger } from '../shared/logger';

const log = createLogger('attachment-copy');

const PANEL_ID = 'snc-copy-to-task-panel';

// ─── Tiny DOM helpers ─────────────────────────────────────────────────────────

type CSSProps = Partial<CSSStyleDeclaration>;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, css?: CSSProps, text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (css) Object.assign(node.style, css);
  if (text !== undefined) node.textContent = text;
  return node;
}

function span(text: string, css?: CSSProps): HTMLSpanElement { return el('span', css, text); }
function div(css?: CSSProps): HTMLDivElement { return el('div', css); }

// ─── Read selected attachments from existing SN checkboxes ───────────────────

interface AttachmentItem { sysId: string; fileName: string; }

function getSelectedAttachments(modalBody: HTMLElement): AttachmentItem[] {
  return Array.from(
    modalBody.querySelectorAll<HTMLInputElement>('input[type="checkbox"][id^="sys_id_"]:checked')
  ).map(cb => {
    const sysId = cb.id.replace('sys_id_', '');
    const link = modalBody.querySelector<HTMLAnchorElement>(`a[data-id="${sysId}"]`);
    return { sysId, fileName: link?.textContent?.trim() || sysId };
  });
}

// ─── Unified copy executor ────────────────────────────────────────────────────

async function executeCopy(
  panel: HTMLElement,
  targetLabel: string,
  targetTableName: string,
  targetSysId: string,
  analyticsEvent: string
): Promise<void> {
  const statusEl = panel.querySelector<HTMLElement>('#snc-copy-status');
  const modalBody = panel.closest<HTMLElement>('.modal-body');
  if (!modalBody) return;

  const items = getSelectedAttachments(modalBody);
  if (items.length === 0) {
    setStatus(statusEl, '⚠ Check at least one attachment above first.', '#92400e');
    return;
  }

  const liveBtns = Array.from(panel.querySelectorAll<HTMLButtonElement>('#snc-target-buttons button:not(:disabled)'));
  liveBtns.forEach(b => { b.disabled = true; });
  setStatus(statusEl, `Copying ${items.length} file(s) to ${targetLabel}…`, '#1d4ed8');

  const instanceUrl = window.location.origin;
  const csrfToken = modalBody.querySelector<HTMLInputElement>('#sysparm_ck')?.value ||
    ServiceNowContextDetector.getCsrfToken() || '';

  let ok = 0;
  const errs: string[] = [];

  for (const item of items) {
    try {
      const res = await chrome.runtime.sendMessage({
        type: MessageType.COPY_ATTACHMENT_TO_TASK,
        payload: { attachmentSysId: item.sysId, fileName: item.fileName, targetTableName, targetSysId, instanceUrl, csrfToken },
      });
      if (res?.error) errs.push(`${item.fileName}: ${res.error}`);
      else ok++;
    } catch {
      errs.push(`${item.fileName}: unexpected error`);
    }
  }

  liveBtns.forEach(b => { b.disabled = false; });

  if (errs.length === 0) {
    setStatus(statusEl, `✓ Copied ${ok} file(s) to ${targetLabel}`, '#166534');
    trackEvent(analyticsEvent, { count: ok });
    setTimeout(() => setStatus(statusEl, '', ''), 5000);
  } else if (ok > 0) {
    setStatus(statusEl, `⚠ ${ok} copied, ${errs.length} failed — ${errs.join('; ')}`, '#92400e');
  } else {
    setStatus(statusEl, `✗ Copy failed — ${errs.join('; ')}`, '#991b1b');
  }
}

function setStatus(el: HTMLElement | null, text: string, color: string): void {
  if (!el) return;
  el.textContent = text;
  el.style.color = color;
}

// ─── Task buttons (Case → CaseTasks) ─────────────────────────────────────────

function renderTaskButtons(panel: HTMLElement, tasks: CaseTaskInfo[]): void {
  const container = panel.querySelector<HTMLElement>('#snc-target-buttons');
  if (!container) return;
  container.replaceChildren();

  if (tasks.length === 0) {
    container.appendChild(span('No CaseTasks found.', { fontSize: '12px', color: '#9ca3af', fontStyle: 'italic' }));
    return;
  }

  tasks.forEach(task => {
    const btn = makeTargetButton(
      task.number, task.shortDescription, task.state, task.closed,
      () => executeCopy(panel, task.number, 'sn_customerservice_task', task.sysId, 'attachment_copied_to_task')
    );
    container.appendChild(btn);
  });
}

async function loadTasks(panel: HTMLElement, caseSysId: string, csrfToken: string): Promise<void> {
  const container = panel.querySelector<HTMLElement>('#snc-target-buttons');
  if (!container) return;
  container.replaceChildren(span('Loading tasks…', { fontSize: '12px', color: '#9ca3af', fontStyle: 'italic' }));

  try {
    const res = await chrome.runtime.sendMessage({
      type: MessageType.FETCH_CASE_TASKS,
      payload: { caseSysId, instanceUrl: window.location.origin, csrfToken },
    });
    if (res?.error) {
      container.replaceChildren(span(`Error: ${res.error}`, { fontSize: '12px', color: '#dc2626' }));
      return;
    }
    renderTaskButtons(panel, res.tasks as CaseTaskInfo[]);
  } catch {
    container.replaceChildren(span('Failed to load tasks.', { fontSize: '12px', color: '#dc2626' }));
  }
}

// ─── Case button (CaseTask → Parent Case) ────────────────────────────────────

function renderCaseButton(panel: HTMLElement, parentCase: ParentCaseInfo): void {
  const container = panel.querySelector<HTMLElement>('#snc-target-buttons');
  if (!container) return;
  container.replaceChildren();

  const btn = makeTargetButton(
    parentCase.number, parentCase.shortDescription, parentCase.state, parentCase.closed,
    () => executeCopy(panel, parentCase.number, 'sn_customerservice_case', parentCase.caseSysId, 'attachment_copied_to_case')
  );
  container.appendChild(btn);
}

async function loadParentCase(panel: HTMLElement, taskSysId: string, csrfToken: string): Promise<void> {
  const container = panel.querySelector<HTMLElement>('#snc-target-buttons');
  if (!container) return;
  container.replaceChildren(span('Loading parent case…', { fontSize: '12px', color: '#9ca3af', fontStyle: 'italic' }));

  try {
    const res = await chrome.runtime.sendMessage({
      type: MessageType.FETCH_PARENT_CASE,
      payload: { taskSysId, instanceUrl: window.location.origin, csrfToken },
    });
    if (res?.error) {
      container.replaceChildren(span(`Error: ${res.error}`, { fontSize: '12px', color: '#dc2626' }));
      return;
    }
    renderCaseButton(panel, res.parentCase as ParentCaseInfo);
  } catch {
    container.replaceChildren(span('Failed to load parent case.', { fontSize: '12px', color: '#dc2626' }));
  }
}

// ─── Shared button factory ────────────────────────────────────────────────────

function makeTargetButton(
  number: string,
  shortDescription: string,
  state: string,
  closed: boolean,
  onClick: () => void
): HTMLButtonElement {
  const label = number + (shortDescription
    ? ' — ' + (shortDescription.length > 35 ? shortDescription.slice(0, 35) + '…' : shortDescription)
    : '');

  const btn = el('button', {
    padding: '4px 10px',
    fontSize: '11px',
    borderRadius: '4px',
    fontFamily: 'inherit',
    cursor: closed ? 'not-allowed' : 'pointer',
    background: closed ? '#fee2e2' : '#dbeafe',
    color: closed ? '#991b1b' : '#1d4ed8',
    border: `1px solid ${closed ? '#fca5a5' : '#93c5fd'}`,
    opacity: closed ? '.7' : '1',
  }, label);

  btn.type = 'button';
  btn.title = `${number}: ${shortDescription}\nState: ${state}` +
    (closed ? '\n(Closed — cannot copy to a closed record)' : '');
  btn.disabled = closed;

  if (!closed) {
    btn.addEventListener('mouseover', () => { btn.style.background = '#bfdbfe'; });
    btn.addEventListener('mouseout',  () => { btn.style.background = '#dbeafe'; });
    btn.addEventListener('click', onClick);
  }

  return btn;
}

// ─── Panel injection ──────────────────────────────────────────────────────────

function buildCopyPanel(sectionLabel: string): HTMLElement {
  const panel = div({ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid #e5e7eb' });
  panel.id = PANEL_ID;

  const labelRow = div({
    fontSize: '11px', fontWeight: '600', textTransform: 'uppercase',
    color: '#6b7280', letterSpacing: '.05em', marginBottom: '6px',
    display: 'flex', alignItems: 'center', gap: '8px',
  });
  labelRow.appendChild(span(sectionLabel));

  const refreshBtn = el('button', { background: 'none', border: 'none', cursor: 'pointer', fontSize: '12px', color: '#6b7280', padding: '0' }, '↻');
  refreshBtn.type = 'button';
  refreshBtn.title = 'Refresh';
  refreshBtn.id = 'snc-refresh-btn';
  labelRow.appendChild(refreshBtn);
  panel.appendChild(labelRow);

  const buttons = div({ display: 'flex', flexWrap: 'wrap', gap: '6px' });
  buttons.id = 'snc-target-buttons';
  panel.appendChild(buttons);

  const status = div({ marginTop: '8px', minHeight: '16px', fontSize: '12px' });
  status.id = 'snc-copy-status';
  panel.appendChild(status);

  return panel;
}

async function injectPanel(modalContent: HTMLElement): Promise<void> {
  const modalBody = modalContent.querySelector<HTMLElement>('.modal-body');
  if (!modalBody) return;

  const tableName = modalBody.querySelector<HTMLInputElement>('input[name="sysparm_table"]')?.value;
  const recordSysId = modalBody.querySelector<HTMLInputElement>('input[name="sysparm_sys_id"]')?.value;

  if (!recordSysId) return;
  if (tableName !== 'sn_customerservice_case' && tableName !== 'sn_customerservice_task') return;
  if (modalBody.querySelector(`#${PANEL_ID}`)) return;

  const csrfToken = modalBody.querySelector<HTMLInputElement>('#sysparm_ck')?.value ||
    ServiceNowContextDetector.getCsrfToken() || '';

  // Fix: page-level input{width:100%} makes checkboxes full-width, pushing filenames off screen
  if (!document.getElementById('snc-attachment-filename-fix')) {
    const style = document.createElement('style');
    style.id = 'snc-attachment-filename-fix';
    style.textContent = [
      '#attachment_table_body input[type="checkbox"] { width: auto !important; }',
      '#attachment_table_body a[data-id] {',
      '  display: inline-block !important;',
      '  max-width: calc(100% - 130px) !important;',
      '  white-space: nowrap !important;',
      '  overflow: hidden !important;',
      '  text-overflow: ellipsis !important;',
      '  vertical-align: middle !important;',
      '}',
    ].join('\n');
    document.head.appendChild(style);
  }

  const isCase = tableName === 'sn_customerservice_case';
  const panel = buildCopyPanel(isCase ? 'CaseTasks' : 'Parent Case');

  const currentAttachments = modalBody.querySelector<HTMLElement>('#current_attachments');
  (currentAttachments ?? modalBody).appendChild(panel);

  const load = isCase
    ? () => loadTasks(panel, recordSysId, csrfToken)
    : () => loadParentCase(panel, recordSysId, csrfToken);

  await load();

  panel.querySelector<HTMLButtonElement>('#snc-refresh-btn')
    ?.addEventListener('click', () => { void load(); });
}

// ─── Public init ──────────────────────────────────────────────────────────────

export function initAttachmentCopy(): void {
  const observer = new MutationObserver(mutations => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (!(node instanceof HTMLElement)) continue;
        const titleEl: HTMLElement | null =
          node.querySelector?.('#attachment_title') ??
          (node.id === 'attachment_title' ? node : null);
        if (!titleEl) continue;
        const modalContent = titleEl.closest<HTMLElement>('.modal-content');
        if (!modalContent) continue;
        injectPanel(modalContent).catch(e => {
          log.warn('Attachment copy panel injection failed:', e);
        });
      }
    }
  });

  observer.observe(document.body, { childList: true, subtree: true });
  log.debug('Attachment copy feature initialized');
}
