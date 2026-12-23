/**
 * Mention Autocomplete Source
 *
 * Provides @mention autocomplete for ServiceNow users
 * in the CodeMirror editor. Queries the ServiceNow mention API
 * when the user types @ followed by 2+ characters.
 * Also pre-fetches case-context users (watchlist, assigned_to, etc.)
 * for higher-priority suggestions.
 */

import { CompletionContext, CompletionResult, Completion, CompletionSource } from '@codemirror/autocomplete';
import { EditorView } from '@codemirror/view';
import { MentionUser, MentionContext } from '../shared/types';
import { trackEvent } from '../shared/analytics';
import { createLogger } from '../shared/logger';

const log = createLogger('mention-source');

// Cache for recent API results
const mentionCache = new Map<string, { users: MentionUser[]; timestamp: number }>();
const CACHE_TTL_MS = 30_000; // 30 seconds

// Pre-fetched case-context users (watchlist, assigned_to, caller, etc.)
let caseContextUsers: MentionUser[] = [];

// Display name of the case's `contact` (empty until resolved) — used by the greeting suggestion
let caseContactName = '';

// Bumped on every fetch and on clear, so a slow fetch from a previous composer
// session can't overwrite state (e.g. greet the wrong contact) after close/reopen.
let contextRequestId = 0;

/**
 * Pre-fetch users from the case context fields (watchlist, assigned_to, caller, etc.)
 * Call this once when the composer opens.
 */
export async function fetchCaseContextUsers(context: MentionContext): Promise<void> {
  const requestId = ++contextRequestId;
  try {
    // Step 1: Fetch case record reference fields with display values
    const recordUrl = `/api/now/table/${encodeURIComponent(context.tableName)}/${encodeURIComponent(context.sysId)}?sysparm_fields=watch_list,assigned_to,caller_id,opened_by,contact&sysparm_display_value=all`;

    const recordResponse = await fetch(recordUrl, {
      method: 'GET',
      headers: {
        'X-UserToken': context.csrfToken,
        'Accept': 'application/json'
      },
      credentials: 'include'
    });

    if (!recordResponse.ok) {
      log.warn('Failed to fetch case context:', recordResponse.status);
      return;
    }

    const recordData = await recordResponse.json();
    const result = recordData.result;
    if (!result) return;

    // The case contact (sys_id) — resolved to a name below for the greeting suggestion
    const contactField = result.contact;
    const contactSysId: string = (contactField && typeof contactField === 'object' ? contactField.value : contactField) || '';

    // Step 2: Extract user sys_ids from all fields
    const userSysIds = new Set<string>();

    // Reference fields (assigned_to, caller_id, opened_by, contact) have {value, display_value}
    for (const field of ['assigned_to', 'caller_id', 'opened_by', 'contact']) {
      const fieldVal = result[field];
      if (fieldVal) {
        const sysId = typeof fieldVal === 'object' ? fieldVal.value : fieldVal;
        if (sysId && sysId.length === 32) {
          userSysIds.add(sysId);
        }
      }
    }

    // Watch list is comma-separated sys_ids
    const watchList = result.watch_list;
    if (watchList) {
      const watchListValue = typeof watchList === 'object' ? watchList.value : watchList;
      if (watchListValue) {
        watchListValue.split(',').forEach((id: string) => {
          const trimmed = id.trim();
          if (trimmed && trimmed.length === 32) {
            userSysIds.add(trimmed);
          }
        });
      }
    }

    if (userSysIds.size === 0) {
      log.debug('No case-context users found');
      return;
    }

    log.debug(`Found ${userSysIds.size} case-context user IDs`);

    // Step 3: Fetch user details from sys_user table
    const ids = Array.from(userSysIds).join(',');
    const usersUrl = `/api/now/table/sys_user?sysparm_query=sys_idIN${encodeURIComponent(ids)}&sysparm_fields=sys_id,name,email,user_name&sysparm_limit=20`;

    const usersResponse = await fetch(usersUrl, {
      method: 'GET',
      headers: {
        'X-UserToken': context.csrfToken,
        'Accept': 'application/json'
      },
      credentials: 'include'
    });

    if (!usersResponse.ok) {
      log.warn('Failed to fetch case-context user details:', usersResponse.status);
      return;
    }

    const usersData = await usersResponse.json();
    const users = usersData.result || [];

    // Composer was closed (or reopened) while fetching — drop this stale result
    if (requestId !== contextRequestId) return;

    // Convert to MentionUser format
    caseContextUsers = users.map((u: any) => ({
      sys_id: u.sys_id,
      initials: u.name ? u.name.split(' ').map((p: string) => p[0]).join('').substring(0, 2).toUpperCase() : '',
      name: u.name || '',
      avatar: null,
      email: u.email || '',
      username: u.user_name || '',
      lastname: u.name ? u.name.split(' ').pop() || '' : ''
    }));

    log.debug(`Pre-fetched ${caseContextUsers.length} case-context users:`, caseContextUsers.map(u => u.name));

    // Resolve the case contact's name for the greeting suggestion. The batch above is capped
    // at 20 users, so on a large watch list the contact may be missing — look it up directly.
    if (contactSysId) {
      const contactUser = users.find((u: { sys_id: string; name?: string }) => u.sys_id === contactSysId);
      const contactName: string = contactUser?.name || await fetchUserName(contactSysId, context.csrfToken);
      if (requestId !== contextRequestId) return;
      caseContactName = contactName;
    }
  } catch (error) {
    log.error('Failed to fetch case-context users:', error);
  }
}

/**
 * Fetch a single user's display name by sys_id ('' on any failure).
 */
async function fetchUserName(sysId: string, csrfToken: string): Promise<string> {
  try {
    const response = await fetch(`/api/now/table/sys_user/${encodeURIComponent(sysId)}?sysparm_fields=name`, {
      method: 'GET',
      headers: {
        'X-UserToken': csrfToken,
        'Accept': 'application/json'
      },
      credentials: 'include'
    });
    if (!response.ok) return '';
    const data = await response.json();
    return data.result?.name || '';
  } catch (error) {
    log.warn('Failed to fetch contact name:', error);
    return '';
  }
}

/**
 * Query the ServiceNow mention API
 */
async function fetchMentionUsers(
  term: string,
  context: MentionContext
): Promise<MentionUser[]> {
  const cacheKey = `${context.tableName}:${context.sysId}:${term.toLowerCase()}`;
  const cached = mentionCache.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return cached.users;
  }

  try {
    const url = `/api/now/form/mention/record/${encodeURIComponent(context.tableName)}/${encodeURIComponent(context.sysId)}?term=${encodeURIComponent(term)}`;

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'X-UserToken': context.csrfToken,
        'content-type': 'application/json',
        'Accept': 'application/json'
      },
      credentials: 'include'
    });

    if (!response.ok) {
      log.error('Mention API error:', response.status);
      return [];
    }

    const data = await response.json();
    const users: MentionUser[] = data.result || [];

    mentionCache.set(cacheKey, { users, timestamp: Date.now() });

    return users;
  } catch (error) {
    log.error('Mention fetch error:', error);
    return [];
  }
}

export interface MentionSuggestion {
  user: MentionUser;
  isCaseContext: boolean;
}

/**
 * Suggestions for an @mention search term: case-context users first (watchers, assignee,
 * contact…), then mention API results, deduplicated by sys_id. Shared by the editor's
 * autocomplete and the Preview's mention popup so both suggest the same people.
 */
export async function getMentionSuggestions(
  searchTerm: string,
  context: MentionContext
): Promise<MentionSuggestion[]> {
  const searchLower = searchTerm.toLowerCase();

  // Filter case-context users locally by search term
  const contextMatches = caseContextUsers.filter(u =>
    u.name.toLowerCase().includes(searchLower)
  );

  // Fetch from mention API
  const apiUsers = await fetchMentionUsers(searchTerm, context);

  const seenIds = new Set<string>();
  const merged: MentionSuggestion[] = [];

  for (const user of contextMatches) {
    if (!seenIds.has(user.sys_id)) {
      seenIds.add(user.sys_id);
      merged.push({ user, isCaseContext: true });
    }
  }

  for (const user of apiUsers) {
    if (!seenIds.has(user.sys_id)) {
      seenIds.add(user.sys_id);
      merged.push({ user, isCaseContext: false });
    }
  }

  return merged;
}

/**
 * Create a CompletionSource for @mentions
 * Merges case-context users with mention API results
 */
function createMentionSource(mentionContext: MentionContext) {
  return async function mentionCompletionSource(
    ctx: CompletionContext
  ): Promise<CompletionResult | null> {
    // Match @<word> where word is at least 2 characters
    const match = ctx.matchBefore(/@\w{2,}/);
    if (!match) return null;

    const searchTerm = match.text.slice(1); // Remove the @

    if (ctx.aborted) return null;

    try {
      // Case-context users first, then API results (deduplicated by sys_id)
      const mergedUsers = await getMentionSuggestions(searchTerm, mentionContext);

      if (ctx.aborted) return null;

      if (mergedUsers.length === 0) return null;

      const options: Completion[] = mergedUsers.map(({ user, isCaseContext }) => ({
        label: user.name,
        detail: isCaseContext ? `${user.email} (case)` : user.email,
        type: 'mention',
        apply: (view: EditorView, _completion: Completion, from: number, to: number) => {
          const insertText = `@[${user.name}] `;
          trackEvent('mention_inserted', { source: 'write' });
          view.dispatch({
            changes: { from, to, insert: insertText },
            selection: { anchor: from + insertText.length }
          });
        },
        boost: isCaseContext ? 2 : ((user as any).record_is_visible ? 1 : 0)
      }));

      return {
        from: match.from,
        to: match.to,
        options,
        filter: false // API does server-side filtering
      };
    } catch (error) {
      log.error('Mention autocomplete error:', error);
      return null;
    }
  };
}

/**
 * Return just the CompletionSource for use in a combined autocompletion extension.
 */
export function createMentionCompletionSource(mentionContext: MentionContext): CompletionSource {
  return createMentionSource(mentionContext);
}

/**
 * Clear the mention cache and case-context users (call on composer close)
 */
export function clearMentionCache(): void {
  mentionCache.clear();
  caseContextUsers = [];
  caseContactName = '';
  contextRequestId++;
}

/**
 * Name of the case's contact, or '' if unknown / not yet fetched.
 * Same `sys_user.name` the @mention autocomplete inserts.
 */
export function getCaseContactName(): string {
  return caseContactName;
}
