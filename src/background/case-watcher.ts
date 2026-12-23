/**
 * Case Alerts — background watcher
 *
 * Every minute (chrome.alarms) it asks ServiceNow for the signed-in user's active cases, compares
 * them with the snapshot saved by the previous poll and shows a system notification for each
 * meaningful change (new assignment, solution not accepted, customer reply, priority or state
 * change). The decision logic lives in shared/case-alerts.ts.
 *
 * The service worker sleeps between alarms, so everything it must remember is in
 * chrome.storage.local, never in module variables. It authenticates with the browser's own
 * ServiceNow session cookies (same as the other background fetches), so no tab has to be open.
 */

import { CASE_ALERT_CONFIG, STORAGE_KEYS, SN_HOST_SUFFIXES } from '../shared/config';
import {
  CaseAlert,
  CaseRecord,
  CaseSnapshot,
  CaseWatcherError,
  CaseWatcherStatus,
  RawCaseRow,
  buildSnapshot,
  classifyChanges,
  limitAlerts,
  parseCaseRow,
  pickUserName,
  resolveCaseAlertSettings
} from '../shared/case-alerts';
import { CaseAlertSettings, MessageType } from '../shared/types';
import { createLogger } from '../shared/logger';

const log = createLogger('case-alerts');

type FetchFailure = 'auth' | 'access' | 'network' | 'unexpected';

class CaseFetchError extends Error {
  readonly failure: FetchFailure;

  constructor(failure: FetchFailure, message: string) {
    super(message);
    this.name = 'CaseFetchError';
    this.failure = failure;
  }
}

const SYS_ID_PATTERN = /^[a-f0-9]{32}$/;

let polling = false;
let notificationListenersAttached = false;

// ─── Settings, permission and storage helpers ────────────────────────────────

async function readSettings(): Promise<{ extensionEnabled: boolean; alerts: CaseAlertSettings }> {
  // Read the raw record instead of StateManager.loadSettings(): this runs every minute and the
  // full load decrypts the signature and every template just to read two flags.
  const stored = await chrome.storage.sync.get(STORAGE_KEYS.SETTINGS);
  const settings = stored[STORAGE_KEYS.SETTINGS] as
    | { enabled?: boolean; caseAlerts?: Partial<CaseAlertSettings> }
    | undefined;
  return {
    extensionEnabled: settings?.enabled !== false,
    alerts: resolveCaseAlertSettings(settings?.caseAlerts)
  };
}

async function hasNotificationPermission(): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ permissions: ['notifications'] });
  } catch {
    return false;
  }
}

async function getLocal<T>(key: string): Promise<T | undefined> {
  const stored = await chrome.storage.local.get(key);
  return stored[key] as T | undefined;
}

async function writeStatus(instance: string, error: CaseWatcherError): Promise<void> {
  const status: CaseWatcherStatus = { instance, lastPollAt: Date.now(), error };
  await chrome.storage.local.set({ [CASE_ALERT_CONFIG.STATUS_KEY]: status });
}

function isServiceNowOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' && SN_HOST_SUFFIXES.some(suffix => url.hostname.endsWith(suffix));
  } catch {
    return false;
  }
}

// ─── Finding the case instance ───────────────────────────────────────────────

/**
 * The origin of a ServiceNow tab that is showing the case workspace or a case record. Polling
 * only that instance keeps the extension away from customer instances open in other tabs.
 */
async function discoverInstanceOrigin(): Promise<string | null> {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (!tab.url) continue;
    try {
      const url = new URL(tab.url);
      if (!isServiceNowOrigin(url.origin)) continue;
      if (CASE_ALERT_CONFIG.CASE_WORKSPACE_PATTERN.test(url.pathname + url.search)) return url.origin;
    } catch {
      // Not a parseable URL (e.g. a chrome:// page): skip
    }
  }
  return null;
}

// ─── ServiceNow queries ──────────────────────────────────────────────────────

async function fetchCases(
  origin: string,
  token: string,
  query: string,
  fields: readonly string[],
  limit: number
): Promise<RawCaseRow[]> {
  const url = new URL(`${origin}/api/now/table/${CASE_ALERT_CONFIG.TABLE}`);
  url.searchParams.set('sysparm_query', query);
  url.searchParams.set('sysparm_fields', fields.join(','));
  url.searchParams.set('sysparm_display_value', 'all');
  url.searchParams.set('sysparm_exclude_reference_link', 'true');
  url.searchParams.set('sysparm_limit', String(limit));

  // The Table API answers 401 to a session cookie alone; it also wants the CSRF token header
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers['X-UserToken'] = token;

  let response: Response;
  try {
    response = await fetch(url.toString(), { headers, credentials: 'include' });
  } catch (error: unknown) {
    throw new CaseFetchError('network', error instanceof Error ? error.message : 'Network error');
  }

  if (response.status === 401) throw new CaseFetchError('auth', 'HTTP 401');
  if (response.status === 400 || response.status === 403 || response.status === 404) {
    throw new CaseFetchError('access', `HTTP ${response.status}`);
  }
  if (!response.ok) throw new CaseFetchError('unexpected', `HTTP ${response.status}`);

  // An expired SSO session can answer 200 with an HTML login page instead of JSON
  if (!(response.headers.get('content-type') ?? '').includes('json')) {
    throw new CaseFetchError('auth', 'Response was not JSON (login page?)');
  }

  try {
    const body = await response.json() as { result?: RawCaseRow[] };
    return body.result ?? [];
  } catch {
    throw new CaseFetchError('unexpected', 'Invalid JSON');
  }
}

// ─── CSRF token (X-UserToken) ────────────────────────────────────────────────

async function getCachedToken(origin: string): Promise<string> {
  const stored = await chrome.storage.session.get(CASE_ALERT_CONFIG.TOKEN_KEY);
  const tokens = stored[CASE_ALERT_CONFIG.TOKEN_KEY] as Record<string, string> | undefined;
  return tokens?.[origin] ?? '';
}

/** Memory-only (chrome.storage.session): the token is never written to disk and is gone when Chrome closes. */
async function cacheToken(origin: string, token: string): Promise<void> {
  const stored = await chrome.storage.session.get(CASE_ALERT_CONFIG.TOKEN_KEY);
  const tokens = (stored[CASE_ALERT_CONFIG.TOKEN_KEY] as Record<string, string> | undefined) ?? {};
  await chrome.storage.session.set({ [CASE_ALERT_CONFIG.TOKEN_KEY]: { ...tokens, [origin]: token } });
}

/** Ask an open ServiceNow tab on this instance for its CSRF token. */
async function pullTokenFromTabs(origin: string): Promise<string> {
  const tabs = await chrome.tabs.query({ url: `${origin}/*` });
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    try {
      const reply = await chrome.tabs.sendMessage(tab.id, { type: MessageType.GET_CSRF_TOKEN }, { frameId: 0 }) as
        | { csrfToken?: string }
        | undefined;
      if (reply?.csrfToken) {
        await cacheToken(origin, reply.csrfToken);
        return reply.csrfToken;
      }
    } catch {
      // This tab has no live content script (opened before the extension was reloaded): try the next
    }
  }
  return '';
}

/**
 * fetchCases with the session's CSRF token. Uses the cached token; on a 401 it asks an open
 * ServiceNow tab for a fresh one and retries once.
 */
async function fetchCasesWithSession(
  origin: string,
  query: string,
  fields: readonly string[],
  limit: number
): Promise<RawCaseRow[]> {
  const cached = await getCachedToken(origin);
  try {
    return await fetchCases(origin, cached, query, fields, limit);
  } catch (error: unknown) {
    if (!(error instanceof CaseFetchError) || error.failure !== 'auth') throw error;
    const fresh = await pullTokenFromTabs(origin);
    if (fresh === '' || fresh === cached) throw error;
    return fetchCases(origin, fresh, query, fields, limit);
  }
}

function toRecords(rows: RawCaseRow[]): CaseRecord[] {
  return rows.map(parseCaseRow).filter((record): record is CaseRecord => record !== null);
}

/** Look up cases that dropped off the active list: closed (alert) or reassigned (ignored). */
async function lookupDeparted(origin: string, sysIds: string[]): Promise<CaseRecord[]> {
  const ids = sysIds.filter(id => SYS_ID_PATTERN.test(id)).slice(0, CASE_ALERT_CONFIG.CLOSED_LOOKUP_LIMIT);
  if (ids.length === 0) return [];
  try {
    const rows = await fetchCasesWithSession(origin, `sys_idIN${ids.join(',')}`, CASE_ALERT_CONFIG.CLOSED_FIELDS, ids.length);
    return toRecords(rows);
  } catch (error: unknown) {
    log.warn('lookup of departed cases failed:', error);
    return [];
  }
}

// ─── Polling ─────────────────────────────────────────────────────────────────

async function pollCases(): Promise<void> {
  if (polling) return;
  polling = true;

  try {
    const { extensionEnabled, alerts: settings } = await readSettings();
    if (!extensionEnabled || !settings.enabled || !(await hasNotificationPermission())) return;

    const previousStatus = await getLocal<CaseWatcherStatus>(CASE_ALERT_CONFIG.STATUS_KEY);
    let origin = await getLocal<string>(CASE_ALERT_CONFIG.INSTANCE_KEY);

    // Look for the case instance when none is known, or when the known one cannot serve cases
    if (!origin || previousStatus?.error === 'access') {
      const found = await discoverInstanceOrigin();
      if (found && found !== origin) {
        origin = found;
        await chrome.storage.local.set({ [CASE_ALERT_CONFIG.INSTANCE_KEY]: origin });
      }
    }
    if (!origin) {
      await writeStatus('', 'no-instance');
      return;
    }

    let records: CaseRecord[];
    try {
      records = toRecords(
        await fetchCasesWithSession(origin, CASE_ALERT_CONFIG.ACTIVE_QUERY, CASE_ALERT_CONFIG.ACTIVE_FIELDS, CASE_ALERT_CONFIG.ACTIVE_LIMIT)
      );
    } catch (error: unknown) {
      await handleFetchFailure(error, origin, previousStatus);
      return;
    }

    const previous = await getLocal<CaseSnapshot>(CASE_ALERT_CONFIG.SNAPSHOT_KEY);
    const userName = pickUserName(records, previous?.userName ?? '');

    // First poll (or a different instance): record what exists now, announce nothing
    if (!previous || previous.instance !== origin) {
      await chrome.storage.local.set({
        [CASE_ALERT_CONFIG.SNAPSHOT_KEY]: buildSnapshot(origin, userName, records, Date.now())
      });
      await writeStatus(origin, '');
      log.debug('baseline taken —', records.length, 'active case(s) on', origin);
      return;
    }

    const currentIds = new Set(records.map(record => record.sysId));
    const missingIds = Object.keys(previous.cases).filter(id => !currentIds.has(id));
    const departed = missingIds.length > 0 && settings.stateChange
      ? await lookupDeparted(origin, missingIds)
      : [];

    const alerts = classifyChanges(previous, records, departed, settings, userName);

    // Notify first, save second: if the worker is killed in between, a repeated alert is better
    // than a lost one
    await showAlerts(alerts);
    await chrome.storage.local.set({
      [CASE_ALERT_CONFIG.SNAPSHOT_KEY]: buildSnapshot(origin, userName, records, Date.now())
    });
    await writeStatus(origin, '');
    log.debug('checked', records.length, 'active case(s),', alerts.length, 'alert(s)');
  } catch (error: unknown) {
    log.error('poll failed:', error);
  } finally {
    polling = false;
  }
}

async function handleFetchFailure(
  error: unknown,
  origin: string,
  previousStatus: CaseWatcherStatus | undefined
): Promise<void> {
  const failure: FetchFailure = error instanceof CaseFetchError ? error.failure : 'unexpected';
  // A problem that lasts is reported once, when it starts; later polls only log it in debug mode
  const detail = error instanceof Error ? error.message : error;
  if (previousStatus?.error !== failure) log.warn('fetch failed:', failure, detail);
  else log.debug('fetch still failing:', failure, detail);
  await writeStatus(origin, failure);

  // Tell the user once that the session ended, not on every minute it stays that way. With no
  // token at all (e.g. right after Chrome started, before any ServiceNow tab loaded) the popup
  // explains it; a notification would only be noise.
  const hadToken = (await getCachedToken(origin)) !== '';
  if (failure === 'auth' && hadToken && previousStatus?.error !== 'auth') {
    await notify(
      CASE_ALERT_CONFIG.AUTH_ID,
      'Case alerts paused',
      'Open or refresh a ServiceNow tab (or sign in again) to resume case alerts.',
      ''
    );
  }
}

// ─── Notifications ───────────────────────────────────────────────────────────

async function notify(id: string, title: string, message: string, context: string): Promise<void> {
  if (!chrome.notifications) {
    log.warn('chrome.notifications is unavailable (permission not granted?)');
    return;
  }
  try {
    await chrome.notifications.create(id, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL(CASE_ALERT_CONFIG.ICON_PATH),
      title,
      message,
      contextMessage: context || undefined,
      priority: 1
    });
  } catch (error: unknown) {
    log.warn('could not show notification:', error);
  }
}

async function showAlerts(alerts: CaseAlert[]): Promise<void> {
  if (alerts.length > 0) {
    log.debug('showing', alerts.length, 'notification(s):', alerts.map(a => `${a.number} ${a.kind}`).join(', '));
  }
  for (const alert of limitAlerts(alerts, CASE_ALERT_CONFIG.MAX_NOTIFICATIONS_PER_POLL)) {
    // One notification per case: a later alert for the same case replaces the earlier one
    const id = alert.sysId ? caseNotificationId(alert.sysId, alert.number) : CASE_ALERT_CONFIG.SUMMARY_ID;
    await notify(id, alert.title, alert.message, alert.context);
  }
}

/** The id carries the case number too, so a click can open the case without another request. */
function caseNotificationId(sysId: string, number: string): string {
  return `${CASE_ALERT_CONFIG.NOTIFICATION_PREFIX}${sysId}|${number}`;
}

/** Classic case form, found by case number: `/sn_customerservice_case.do?sysparm_query=GOTOnumber%3dCS…`. */
function caseFormUrl(origin: string, sysId: string, number: string): string {
  const query = CASE_ALERT_CONFIG.CASE_NUMBER_PATTERN.test(number)
    ? `sysparm_query=GOTOnumber%3d${encodeURIComponent(number)}`
    : `sys_id=${sysId}`;
  return `${origin}${CASE_ALERT_CONFIG.CASE_FORM_PATH}?${query}`;
}

async function handleNotificationClick(notificationId: string): Promise<void> {
  if (!notificationId.startsWith(CASE_ALERT_CONFIG.NOTIFICATION_PREFIX)) return;

  try {
    const origin = await getLocal<string>(CASE_ALERT_CONFIG.INSTANCE_KEY);
    if (!origin || !isServiceNowOrigin(origin)) return;

    const [sysId = '', number = ''] = notificationId.slice(CASE_ALERT_CONFIG.NOTIFICATION_PREFIX.length).split('|');
    const isCase = SYS_ID_PATTERN.test(sysId);
    const targetUrl = isCase ? caseFormUrl(origin, sysId, number) : `${origin}${CASE_ALERT_CONFIG.WORKSPACE_PATH}`;

    // Reuse a tab that already shows this case (or the workspace) instead of opening another
    const tabs = await chrome.tabs.query({ url: `${origin}/*` });
    const existing = tabs.find(tab => (isCase ? tab.url?.includes(sysId) : tab.url?.includes(CASE_ALERT_CONFIG.WORKSPACE_PATH)));

    if (existing?.id !== undefined) {
      await chrome.tabs.update(existing.id, { active: true });
      await chrome.windows.update(existing.windowId, { focused: true });
    } else {
      await chrome.tabs.create({ url: targetUrl });
    }
    await chrome.notifications.clear(notificationId);
  } catch (error: unknown) {
    log.warn('could not open the case:', error);
  }
}

/**
 * chrome.notifications only exists once the optional permission is granted, so listeners are
 * attached lazily: at worker start when it was granted earlier, or right after the grant.
 */
function attachNotificationListeners(): void {
  if (notificationListenersAttached || !chrome.notifications) return;
  chrome.notifications.onClicked.addListener(notificationId => {
    void handleNotificationClick(notificationId);
  });
  notificationListenersAttached = true;
}

// ─── Start / stop ────────────────────────────────────────────────────────────

/** Make the alarm match the settings: run while enabled and permitted, otherwise stop and forget. */
async function syncCaseAlerts(): Promise<void> {
  try {
    const { extensionEnabled, alerts } = await readSettings();
    const permitted = await hasNotificationPermission();

    if (!extensionEnabled || !alerts.enabled || !permitted) {
      await chrome.alarms.clear(CASE_ALERT_CONFIG.ALARM_NAME);
      // Forget the snapshot: re-enabling later must start from a fresh baseline, not announce
      // everything that changed while alerts were off
      await chrome.storage.local.remove([CASE_ALERT_CONFIG.SNAPSHOT_KEY, CASE_ALERT_CONFIG.STATUS_KEY]);
      await chrome.storage.session.remove(CASE_ALERT_CONFIG.TOKEN_KEY);
      return;
    }

    attachNotificationListeners();

    // Alarms are not guaranteed to survive a browser restart, so re-create a missing one
    const existing = await chrome.alarms.get(CASE_ALERT_CONFIG.ALARM_NAME);
    if (!existing) {
      await chrome.alarms.create(CASE_ALERT_CONFIG.ALARM_NAME, {
        delayInMinutes: CASE_ALERT_CONFIG.POLL_PERIOD_MINUTES,
        periodInMinutes: CASE_ALERT_CONFIG.POLL_PERIOD_MINUTES
      });
    }

    // No snapshot yet: take the baseline now instead of waiting for the first alarm
    const snapshot = await getLocal<CaseSnapshot>(CASE_ALERT_CONFIG.SNAPSHOT_KEY);
    if (!snapshot) void pollCases();
  } catch (error: unknown) {
    log.error('sync failed:', error);
  }
}

/**
 * Register the listeners. Must run synchronously at service-worker start so Chrome can deliver
 * the alarm that wakes the worker.
 */
export function initCaseWatcher(): void {
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === CASE_ALERT_CONFIG.ALARM_NAME) void pollCases();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync' && changes[STORAGE_KEYS.SETTINGS]) void syncCaseAlerts();
  });

  chrome.permissions.onAdded.addListener(() => { void syncCaseAlerts(); });
  chrome.permissions.onRemoved.addListener(() => { void syncCaseAlerts(); });

  attachNotificationListeners();
  void syncCaseAlerts();
}
