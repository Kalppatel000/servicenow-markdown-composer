/**
 * KB Auto-Link Source
 *
 * Provides KB number autocomplete for CodeMirror 6.
 * When user types KB followed by 7 digits (e.g. KB2943095),
 * fetches the article title from the SN REST API and offers
 * to replace the typed text with a formatted <a> link.
 *
 * Also exports helpers to attach KB articles to the current case.
 */

import { CompletionContext, CompletionResult, Completion, CompletionSource, pickedCompletion, startCompletion } from '@codemirror/autocomplete';
import { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { KBArticle, ServiceNowContext } from '../shared/types';
import { trackEvent } from '../shared/analytics';
import { createLogger } from '../shared/logger';

const log = createLogger('kb-link-source');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface KBKnowledgeRecord {
  sys_id: string;
  number: string;
  short_description?: string;
  u_kb_audience?: string | { display_value: string };
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

const kbCache = new Map<string, { article: KBArticle | null; timestamp: number }>();
const KB_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

// Audience lookup keyed by KB number — read by addToOptions in composer.ts
export const kbAudienceCache = new Map<string, string>();

// ---------------------------------------------------------------------------
// KB Lookup API
// ---------------------------------------------------------------------------

/**
 * Fetch KB article by number from the SN REST API.
 * Returns null if not found or on any error.
 */
async function fetchKBArticle(
  kbNumber: string,
  csrfToken: string
): Promise<KBArticle | null> {
  const cached = kbCache.get(kbNumber);
  if (cached && Date.now() - cached.timestamp < KB_CACHE_TTL_MS) {
    return cached.article;
  }

  try {
    const url = `/api/now/table/kb_knowledge?sysparm_query=number=${encodeURIComponent(kbNumber)}&sysparm_fields=sys_id,number,short_description,u_kb_audience&sysparm_display_value=true&sysparm_limit=1`;

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'X-UserToken': csrfToken,
        'Accept': 'application/json'
      },
      credentials: 'include'
    });

    if (!response.ok) {
      log.warn('KB lookup failed:', response.status);
      kbCache.set(kbNumber, { article: null, timestamp: Date.now() });
      return null;
    }

    const data = await response.json();
    const results = (data.result as KBKnowledgeRecord[]) || [];

    if (results.length === 0) {
      kbCache.set(kbNumber, { article: null, timestamp: Date.now() });
      return null;
    }

    const rawAudience = results[0].u_kb_audience;
    const audience = rawAudience && typeof rawAudience === 'object'
      ? rawAudience.display_value
      : String(rawAudience ?? '');

    const article: KBArticle = {
      sys_id: results[0].sys_id,
      number: results[0].number,
      short_description: results[0].short_description || '',
      audience,
    };

    kbCache.set(kbNumber, { article, timestamp: Date.now() });
    if (audience) kbAudienceCache.set(article.number, audience);
    return article;
  } catch (error) {
    log.error('KB lookup error:', error);
    kbCache.set(kbNumber, { article: null, timestamp: Date.now() });
    return null;
  }
}

// ---------------------------------------------------------------------------
// KB-to-Case Attachment API
// ---------------------------------------------------------------------------

// Where an attach attempt came from, and how it ended — the only things analytics records about it
type KBAttachTrigger = 'accept' | 'post';
type KBAttachResult = 'attached' | 'already_attached' | 'failed';

/**
 * Attach a KB article to a case via the m2m_kb_task table.
 * This is the "Knowledge Applied to Tasks" join table that ServiceNow CS Management
 * uses to show related KB articles on a case — fields: kb_knowledge + task.
 */
async function tryAttachKBToCase(
  kbSysId: string,
  kbNumber: string,
  caseSysId: string,
  caseTableName: string,
  csrfToken: string
): Promise<KBAttachResult> {
  log.debug('attachKBToCase — kb:', kbNumber, 'case:', caseSysId);
  try {
    // Check if already attached to avoid duplicates
    const checkUrl = `/api/now/table/m2m_kb_task?sysparm_query=kb_knowledge=${encodeURIComponent(kbSysId)}^task=${encodeURIComponent(caseSysId)}&sysparm_limit=1&sysparm_fields=sys_id`;
    const checkResponse = await fetch(checkUrl, {
      method: 'GET',
      headers: { 'X-UserToken': csrfToken, 'Accept': 'application/json' },
      credentials: 'include'
    });

    if (!checkResponse.ok) {
      log.warn('KB attachment check failed:', checkResponse.status);
      return 'failed';
    }

    const checkData = await checkResponse.json();
    if ((checkData.result || []).length > 0) {
      log.debug('KB already attached to case, skipping');
      return 'already_attached';
    }

    // Create the m2m_kb_task record
    const attachResponse = await fetch('/api/now/table/m2m_kb_task', {
      method: 'POST',
      headers: {
        'X-UserToken': csrfToken,
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      credentials: 'include',
      body: JSON.stringify({ kb_knowledge: kbSysId, task: caseSysId })
    });

    const attachBody = await attachResponse.text();
    log.debug('KB attach response:', attachResponse.status, attachBody.slice(0, 200));

    if (!attachResponse.ok && attachResponse.status !== 409) {
      log.warn('KB attachment failed:', attachResponse.status);
      return 'failed';
    }

    // 409 = someone attached it between our check and our create
    if (attachResponse.status === 409) return 'already_attached';

    log.debug('KB article attached to case successfully');
    return 'attached';
  } catch (error) {
    log.error('KB attachment error:', error);
    return 'failed';
  }
}

/**
 * Attach a KB article to the case and record how it went. Analytics gets the trigger
 * and the result only — never the article number, title or case.
 */
async function attachKBToCase(
  kbSysId: string,
  kbNumber: string,
  caseSysId: string,
  caseTableName: string,
  csrfToken: string,
  trigger: KBAttachTrigger
): Promise<void> {
  const result = await tryAttachKBToCase(kbSysId, kbNumber, caseSysId, caseTableName, csrfToken);
  trackEvent('kb_attach', { trigger, result });
}

/**
 * Scan editor content for KB numbers, look each up in the cache,
 * and attach any found articles to the current case.
 * Only attaches KB numbers that were previously autocompleted (i.e. in cache with non-null article).
 */
export async function attachKBArticlesFromContent(
  content: string,
  csrfToken: string,
  caseContext: ServiceNowContext
): Promise<void> {
  const matches = content.match(/KB\d{7}/g);
  if (!matches) return;

  const unique = Array.from(new Set(matches));

  await Promise.all(
    unique
      .filter(kbNumber => kbCache.get(kbNumber)?.article != null)
      .map(kbNumber =>
        attachKBToCase(
          kbCache.get(kbNumber)!.article!.sys_id,
          kbCache.get(kbNumber)!.article!.number,
          caseContext.sysId,
          caseContext.tableName,
          csrfToken,
          'post'
        ).catch(e => log.warn('KB attach error in batch:', e))
      )
  );
}

/**
 * Clear the KB cache (call on composer close).
 */
export function clearKBCache(): void {
  kbCache.clear();
  kbAudienceCache.clear();
}

// ---------------------------------------------------------------------------
// CM6 Autocomplete Extension
// ---------------------------------------------------------------------------

/**
 * Escape HTML special characters to prevent XSS when embedding
 * API-sourced strings (e.g. short_description) in HTML content.
 */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Create a CM6 CompletionSource for KB number auto-linking.
 * Triggers on a complete KB\d{7} pattern at the cursor.
 */
function createKBSource(csrfToken: string, caseContext: ServiceNowContext | null): CompletionSource {
  return async function kbCompletionSource(
    ctx: CompletionContext
  ): Promise<CompletionResult | null> {
    // Only match when a complete KB + 7 digits pattern is present at cursor
    const match = ctx.matchBefore(/KB\d{7}/);
    if (!match) return null;
    if (ctx.aborted) return null;
    log.debug('KB autocomplete triggered for:', match.text);

    const kbNumber = match.text; // e.g. "KB2943095"

    const article = await fetchKBArticle(kbNumber, csrfToken);

    if (ctx.aborted) return null;

    if (!article) {
      // Not found — show disabled entry so user knows lookup was attempted
      const options: Completion[] = [{
        label: `${kbNumber} — article not found`,
        type: 'text',
        apply: () => { /* no-op — user dismisses with Escape */ }
      }];
      return { from: match.from, to: match.to, options, filter: false };
    }

    const displayTitle = article.short_description || article.number;
    const linkHtml = `<a href="${window.location.origin}/kb?id=kb_article_view&sysparm_article=${article.number}" target="_blank">${article.number} - ${escapeHtml(displayTitle)}</a>`;

    const options: Completion[] = [{
      label: `${article.number} —`,           // KB number + separator (label@50)
      detail: article.short_description || '', // title rendered at detail@80
      type: 'kb',
      apply: (view: EditorView, _completion: Completion, from: number, to: number) => {
        view.dispatch({
          changes: { from, to, insert: linkHtml },
          selection: { anchor: from + linkHtml.length },
          annotations: pickedCompletion.of(_completion)
        });

        trackEvent('kb_link_inserted');

        // Fire-and-forget attachment on accept
        if (caseContext) {
          attachKBToCase(article.sys_id, article.number, caseContext.sysId, caseContext.tableName, csrfToken, 'accept').catch(() => {});
        }
      }
    }];

    return { from: match.from, to: match.to, options, filter: false };
  };
}

/**
 * Return just the CompletionSource for use in a combined autocompletion extension.
 */
export function createKBCompletionSource(
  csrfToken: string,
  caseContext: ServiceNowContext | null
): CompletionSource {
  return createKBSource(csrfToken, caseContext);
}

/**
 * Extension that triggers KB autocomplete on paste events.
 * CM6's activateOnTypingDelay only fires on keystroke events — paste
 * events are not treated as "typing", so we must call startCompletion manually.
 */
export function kbPasteCompletionTrigger(): Extension {
  return EditorView.updateListener.of((update) => {
    if (!update.docChanged) return;

    const hasPaste = update.transactions.some(tr => tr.isUserEvent('input.paste'));
    if (!hasPaste) return;

    // Check if the cursor is now positioned right after a complete KB\d{7} pattern
    const pos = update.state.selection.main.head;
    const textBefore = update.state.doc.sliceString(Math.max(0, pos - 9), pos);
    if (/KB\d{7}$/.test(textBefore)) {
      startCompletion(update.view);
    }
  });
}
