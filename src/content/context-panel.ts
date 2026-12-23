/**
 * Context Panel Component
 *
 * Read-only "Context" tab in the composer's right pane. Shows the current
 * record's Description, Steps to Reproduce, and most recent customer comment
 * so engineers don't have to leave the composer to check them while writing.
 *
 * Fetched once per composer session (see composer.ts open()).
 */

import { ServiceNowContext, RecordContextInfo, CsatRow } from '../shared/types';
import { CSAT_CONFIG } from '../shared/config';
import { buildCsatListUrl, buildCsatQuery, summarizeCsat } from '../shared/csat';
import { trackEvent } from '../shared/analytics';
import { createLogger } from '../shared/logger';

const log = createLogger('context-panel');

const CSAT_LABEL = `Contact CSAT · Last ${CSAT_CONFIG.WINDOW_DAYS} days`;
const CSAT_LOADING = 'Checking survey history…';
const CSAT_NO_CONTACT = 'No contact on this record.';
const CSAT_NO_SURVEYS = `No surveys submitted in the last ${CSAT_CONFIG.WINDOW_DAYS} days.`;
const CSAT_ERROR = 'Could not load survey history.';
const CSAT_LINK_TEXT = 'View surveys ↗';
const SYS_ID_PATTERN = /^[0-9a-f]{32}$/i;

const NO_DESCRIPTION = 'No description on this record.';
const STR_NOT_AVAILABLE = 'Not available on this record type.';
const NO_STR = 'No steps to reproduce on this record.';
const NO_COMMENT = 'No customer comments yet.';
const LOAD_ERROR = 'Could not load context — check your connection and try reopening the composer.';

export class ContextPanelComponent {
  private container: HTMLElement;
  private loadingEl!: HTMLElement;
  private descriptionEl!: HTMLElement;
  private strEl!: HTMLElement;
  private commentEl!: HTMLElement;
  private commentMetaEl!: HTMLElement;
  private csatEl!: HTMLElement;
  private errorEl!: HTMLElement;
  private sectionsEl!: HTMLElement;
  private destroyed = false;

  constructor(container: HTMLElement) {
    this.container = container;
    this.buildUI();
  }

  private buildUI(): void {
    const loading = document.createElement('div');
    loading.className = 'ctx-loading';
    loading.textContent = 'Loading context…';

    this.errorEl = document.createElement('div');
    this.errorEl.className = 'ctx-error';
    this.errorEl.style.display = 'none';

    this.sectionsEl = document.createElement('div');
    this.sectionsEl.className = 'ctx-sections';
    this.sectionsEl.style.display = 'none';

    // Compact decision aid, so it sits first and stays visible without scrolling
    const csatSection = this.buildSection(CSAT_LABEL, 'csat');
    this.csatEl = csatSection.value;
    this.showCsatMessage(CSAT_LOADING);

    const descSection = this.buildSection('Description', 'description');
    this.descriptionEl = descSection.value;

    const strSection = this.buildSection('Steps to Reproduce', 'str');
    this.strEl = strSection.value;

    const commentSection = this.buildSection('Most Recent Customer Comment', 'comment');
    this.commentMetaEl = document.createElement('div');
    this.commentMetaEl.className = 'ctx-comment-meta';
    commentSection.container.insertBefore(this.commentMetaEl, commentSection.value);
    this.commentEl = commentSection.value;

    this.sectionsEl.appendChild(csatSection.container);
    this.sectionsEl.appendChild(descSection.container);
    this.sectionsEl.appendChild(strSection.container);
    this.sectionsEl.appendChild(commentSection.container);

    this.container.appendChild(loading);
    this.container.appendChild(this.errorEl);
    this.container.appendChild(this.sectionsEl);

    this.loadingEl = loading;
  }

  private buildSection(label: string, variant: 'csat' | 'description' | 'str' | 'comment'): { container: HTMLElement; value: HTMLElement } {
    const section = document.createElement('div');
    section.className = `ctx-section ctx-section--${variant}`;

    const labelEl = document.createElement('div');
    labelEl.className = 'ctx-label';
    labelEl.textContent = label;

    const valueEl = document.createElement('div');
    valueEl.className = 'ctx-value';

    section.appendChild(labelEl);
    section.appendChild(valueEl);

    return { container: section, value: valueEl };
  }

  /**
   * Fetch the record's description/STR and latest customer comment, then render.
   * Fire-and-forget from composer.ts — this method owns its own loading/error UI.
   */
  async load(context: ServiceNowContext, csrfToken: string): Promise<void> {
    // Independent of the record fetch: it has its own states, so a CSAT failure
    // never blanks Description/STR/Comment (and vice versa).
    void this.loadCsat(context, csrfToken);

    try {
      const [record, comment] = await Promise.all([
        this.fetchRecordFields(context, csrfToken),
        this.fetchLatestCustomerComment(context, csrfToken)
      ]);

      if (this.destroyed) return;

      const info: RecordContextInfo = {
        description: record.description,
        stepsToReproduce: record.stepsToReproduce,
        stepsToReproduceAvailable: record.stepsToReproduceAvailable,
        latestComment: comment.value,
        latestCommentTimestamp: comment.timestamp
      };
      this.render(info);
    } catch (error: unknown) {
      if (this.destroyed) return;
      const message = error instanceof Error ? error.message : 'Unexpected error';
      log.error('Context panel load failed:', message);
      this.renderError();
    }
  }

  private async fetchRecordFields(
    context: ServiceNowContext,
    csrfToken: string
  ): Promise<{ description: string; stepsToReproduce: string; stepsToReproduceAvailable: boolean }> {
    const headers: Record<string, string> = { 'X-UserToken': csrfToken, 'Accept': 'application/json' };
    const table = encodeURIComponent(context.tableName);
    const sysId = encodeURIComponent(context.sysId);

    const withStrUrl = `/api/now/table/${table}/${sysId}?sysparm_fields=description,u_steps_to_reproduce&sysparm_display_value=true`;
    const response = await fetch(withStrUrl, { method: 'GET', headers, credentials: 'include' });

    if (response.ok) {
      const data = await response.json();
      const result = data.result || {};
      return {
        description: result.description || '',
        stepsToReproduce: result.u_steps_to_reproduce || '',
        stepsToReproduceAvailable: true
      };
    }

    // sysparm_fields naming a column that doesn't exist on this table (e.g. Case Task)
    // fails the whole request — retry with just description so the panel isn't blank.
    log.debug('Record fetch with STR failed, retrying without it:', response.status);
    const descOnlyUrl = `/api/now/table/${table}/${sysId}?sysparm_fields=description&sysparm_display_value=true`;
    const fallbackResponse = await fetch(descOnlyUrl, { method: 'GET', headers, credentials: 'include' });

    if (!fallbackResponse.ok) {
      throw new Error(`Record fetch failed: ${fallbackResponse.status}`);
    }

    const fallbackData = await fallbackResponse.json();
    return {
      description: fallbackData.result?.description || '',
      stepsToReproduce: '',
      stepsToReproduceAvailable: false
    };
  }

  private async fetchLatestCustomerComment(
    context: ServiceNowContext,
    csrfToken: string
  ): Promise<{ value: string; timestamp: string }> {
    const headers: Record<string, string> = { 'X-UserToken': csrfToken, 'Accept': 'application/json' };
    const query = `element_id=${context.sysId}^element=comments^ORDERBYDESCsys_created_on`;
    const url = `/api/now/table/sys_journal_field?sysparm_query=${encodeURIComponent(query)}&sysparm_fields=value,sys_created_on&sysparm_limit=1`;

    const response = await fetch(url, { method: 'GET', headers, credentials: 'include' });
    if (!response.ok) {
      log.warn('Latest comment fetch failed:', response.status);
      return { value: '', timestamp: '' };
    }

    const data = await response.json();
    const entry = data.result?.[0];
    return {
      value: entry?.value || '',
      timestamp: entry?.sys_created_on || ''
    };
  }

  /**
   * Resolve the case contact, fetch their CSAT answers from the last 90 days and
   * show average + count. Owns its own states (loading / no contact / none / error).
   */
  private async loadCsat(context: ServiceNowContext, csrfToken: string): Promise<void> {
    try {
      const contactSysId = await this.fetchContactSysId(context, csrfToken);
      if (this.destroyed) return;
      if (!contactSysId) {
        this.showCsatMessage(CSAT_NO_CONTACT);
        this.trackCsat('no_contact');
        return;
      }

      const rows = await this.fetchCsatRows(contactSysId, csrfToken);
      if (this.destroyed) return;

      const summary = summarizeCsat(rows);
      if (summary.average === null) {
        this.showCsatMessage(CSAT_NO_SURVEYS);
        this.trackCsat('empty');
        return;
      }
      this.showCsatSummary(summary.average, summary.count, buildCsatListUrl(window.location.origin, contactSysId));
      this.trackCsat('data');
    } catch (error: unknown) {
      if (this.destroyed) return;
      const message = error instanceof Error ? error.message : 'Unexpected error';
      log.warn('CSAT load failed:', message);
      this.showCsatMessage(CSAT_ERROR);
      this.trackCsat('error');
    }
  }

  /**
   * The case's `contact` sys_id, or '' when the record has none. A 400/404 means the table
   * has no `contact` column (e.g. a Case Task) — treated as "no contact", not an error.
   */
  private async fetchContactSysId(context: ServiceNowContext, csrfToken: string): Promise<string> {
    const headers: Record<string, string> = { 'X-UserToken': csrfToken, 'Accept': 'application/json' };
    const url = `/api/now/table/${encodeURIComponent(context.tableName)}/${encodeURIComponent(context.sysId)}?sysparm_fields=contact`;
    const response = await fetch(url, { method: 'GET', headers, credentials: 'include' });

    if (response.status === 400 || response.status === 404) return '';
    if (!response.ok) throw new Error(`Contact fetch failed: ${response.status}`);

    const data = await response.json();
    const field: unknown = data.result?.contact;
    const sysId = field && typeof field === 'object' ? (field as { value?: unknown }).value : field;
    return typeof sysId === 'string' && SYS_ID_PATTERN.test(sysId) ? sysId : '';
  }

  private async fetchCsatRows(contactSysId: string, csrfToken: string): Promise<CsatRow[]> {
    const headers: Record<string, string> = { 'X-UserToken': csrfToken, 'Accept': 'application/json' };
    const params = [
      `sysparm_query=${encodeURIComponent(buildCsatQuery(contactSysId))}`,
      `sysparm_fields=${CSAT_CONFIG.FIELDS.join(',')}`,
      'sysparm_display_value=true',
      `sysparm_limit=${CSAT_CONFIG.MAX_ROWS}`
    ].join('&');

    const response = await fetch(`/api/now/table/${CSAT_CONFIG.TABLE}?${params}`, { method: 'GET', headers, credentials: 'include' });
    if (!response.ok) throw new Error(`CSAT fetch failed: ${response.status}`);

    const data = await response.json();
    const results: unknown[] = Array.isArray(data.result) ? data.result : [];
    return results.map((item): CsatRow => {
      const row = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      return {
        surveyNumber: this.fieldText(row.asmtins_number),
        rawRating: this.fieldText(row.metricres_string_value)
      };
    });
  }

  /** A Table API field as text — plain string, or the display value of a {value, display_value} pair. */
  private fieldText(value: unknown): string {
    if (typeof value === 'string') return value;
    if (value && typeof value === 'object') {
      const pair = value as { display_value?: unknown; value?: unknown };
      if (typeof pair.display_value === 'string') return pair.display_value;
      if (typeof pair.value === 'string') return pair.value;
    }
    return '';
  }

  private showCsatMessage(text: string): void {
    this.csatEl.replaceChildren();
    this.csatEl.textContent = text;
    this.csatEl.classList.add('ctx-empty');
  }

  private showCsatSummary(average: number, count: number, listUrl: string): void {
    const score = document.createElement('span');
    score.className = 'ctx-csat-score';
    score.textContent = average.toFixed(1);

    const meta = document.createElement('span');
    meta.className = 'ctx-csat-meta';
    meta.textContent = ` / ${CSAT_CONFIG.SCALE_MAX} avg · ${count} ${count === 1 ? 'survey' : 'surveys'}`;

    // Opens the same filtered list in Now Support, in a new tab
    const link = document.createElement('a');
    link.className = 'ctx-csat-link';
    link.href = listUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = CSAT_LINK_TEXT;

    this.csatEl.classList.remove('ctx-empty');
    this.csatEl.replaceChildren(score, meta, link);
  }

  /** Fire-and-forget; the state only — no ratings, counts or contact data. */
  private trackCsat(state: 'data' | 'empty' | 'no_contact' | 'error'): void {
    trackEvent('csat_panel', { state });
  }

  private render(info: RecordContextInfo): void {
    this.loadingEl.style.display = 'none';
    this.errorEl.style.display = 'none';
    this.sectionsEl.style.display = '';

    this.descriptionEl.textContent = info.description || NO_DESCRIPTION;
    this.descriptionEl.classList.toggle('ctx-empty', !info.description);

    const strText = !info.stepsToReproduceAvailable ? STR_NOT_AVAILABLE : (info.stepsToReproduce || NO_STR);
    this.strEl.textContent = strText;
    this.strEl.classList.toggle('ctx-empty', !info.stepsToReproduce);

    this.commentEl.textContent = info.latestComment || NO_COMMENT;
    this.commentEl.classList.toggle('ctx-empty', !info.latestComment);
    this.commentMetaEl.textContent = info.latestCommentTimestamp || '';
    this.commentMetaEl.style.display = info.latestCommentTimestamp ? '' : 'none';
  }

  private renderError(): void {
    this.loadingEl.style.display = 'none';
    this.sectionsEl.style.display = 'none';
    this.errorEl.textContent = LOAD_ERROR;
    this.errorEl.style.display = '';
  }

  /**
   * Cleanup on composer close. Guards against a late-arriving fetch
   * rendering into a container that's about to be torn down.
   */
  destroy(): void {
    this.destroyed = true;
  }
}
