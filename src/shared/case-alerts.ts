/**
 * Case Alerts — pure logic
 *
 * Turns ServiceNow case rows into records and a snapshot, compares a snapshot with the latest
 * rows and decides which system notifications to show. No chrome.* calls live here, so the
 * logic can be exercised outside the extension. The service worker (background/case-watcher.ts)
 * does the fetching, storage and notifying.
 */

import { CASE_ALERT_CONFIG, CASE_STATE, DEFAULT_CASE_ALERT_SETTINGS } from './config';
import { CaseAlertSettings } from './types';

export type CaseAlertKind =
  | 'newAssignment'
  | 'reopened'
  | 'customerReply'
  | 'priorityChange'
  | 'stateChange';

// A field as the Table API returns it with sysparm_display_value=all (an object), or a plain string
type RawField = string | { value?: string; display_value?: string } | null | undefined;
export type RawCaseRow = Record<string, RawField>;

export interface CaseRecord {
  sysId: string;
  number: string;
  shortDescription: string;
  stateCode: string;
  stateLabel: string;
  priorityCode: string;
  priorityLabel: string;
  account: string;
  active: boolean;
  customerCommentedAt: string;   // UTC "YYYY-MM-DD HH:MM:SS", '' when the customer never commented
  customerWaiting: boolean;      // customer commented after the last update sent to them
  updatedBy: string;             // user_name that last touched the case
  assigneeUserName: string;      // user_name of the assignee ('' when not requested)
}

export interface CaseSnapshotEntry {
  stateCode: string;
  stateLabel: string;
  priorityCode: string;
  priorityLabel: string;
  customerCommentedAt: string;
}

export interface CaseSnapshot {
  instance: string;
  takenAt: number;
  userName: string;              // the signed-in user's user_name, learned from the assignee column
  cases: Record<string, CaseSnapshotEntry>;   // keyed by sys_id
}

// Why the last poll could not produce results; '' means it worked. Shown in the popup.
export type CaseWatcherError = '' | 'no-instance' | 'auth' | 'access' | 'network' | 'unexpected';

export interface CaseWatcherStatus {
  instance: string;              // origin being watched, '' while none is known yet
  lastPollAt: number;
  error: CaseWatcherError;
}

export interface CaseAlert {
  kind: CaseAlertKind;
  sysId: string;
  number: string;
  title: string;
  message: string;
  context: string;
}

// Lower rank = more important. A case that triggers several kinds is shown once, as its highest rank.
const KIND_RANK: Record<CaseAlertKind, number> = {
  newAssignment: 0,
  reopened: 1,
  customerReply: 2,
  priorityChange: 3,
  stateChange: 4
};

interface CaseEvent {
  kind: CaseAlertKind;
  title: string;
  line: string;
}

const EMPTY_MESSAGE_FALLBACK = 'Open the case for details.';

/** Settings saved by an older version may lack newer keys; fill them from the defaults. */
export function resolveCaseAlertSettings(saved: Partial<CaseAlertSettings> | undefined): CaseAlertSettings {
  return { ...DEFAULT_CASE_ALERT_SETTINGS, ...saved };
}

function rawValue(field: RawField): string {
  if (field === null || field === undefined) return '';
  return typeof field === 'string' ? field : (field.value ?? '');
}

function rawDisplay(field: RawField): string {
  if (field === null || field === undefined) return '';
  if (typeof field === 'string') return field;
  return field.display_value || field.value || '';
}

/** Convert one Table API row into a CaseRecord; null when it lacks an id or a number. */
export function parseCaseRow(row: RawCaseRow): CaseRecord | null {
  const sysId = rawValue(row.sys_id);
  const number = rawValue(row.number);
  if (!sysId || !number) return null;

  const commentedAt = rawValue(row.u_last_commented_by_customer);
  const lastUpdateToCustomer = rawValue(row.u_last_update_to_customer);

  return {
    sysId,
    number,
    shortDescription: rawDisplay(row.short_description),
    stateCode: rawValue(row.state),
    stateLabel: rawDisplay(row.state),
    priorityCode: rawValue(row.priority),
    priorityLabel: rawDisplay(row.priority),
    account: rawDisplay(row.account),
    active: rawValue(row.active) !== 'false',
    customerCommentedAt: commentedAt,
    // Both are UTC strings in the same format, so a plain string comparison is a time comparison
    customerWaiting: commentedAt !== '' && commentedAt > lastUpdateToCustomer,
    updatedBy: rawValue(row.sys_updated_by),
    assigneeUserName: rawValue(row['assigned_to.user_name'])
  };
}

/** The signed-in user's user_name: every row of the active query is assigned to them. */
export function pickUserName(records: CaseRecord[], previous: string): string {
  const fromRows = records.find(r => r.assigneeUserName !== '')?.assigneeUserName;
  return fromRows ?? previous;
}

export function buildSnapshot(
  instance: string,
  userName: string,
  records: CaseRecord[],
  takenAt: number
): CaseSnapshot {
  const cases: Record<string, CaseSnapshotEntry> = {};
  for (const rec of records) {
    cases[rec.sysId] = {
      stateCode: rec.stateCode,
      stateLabel: rec.stateLabel,
      priorityCode: rec.priorityCode,
      priorityLabel: rec.priorityLabel,
      customerCommentedAt: rec.customerCommentedAt
    };
  }
  return { instance, takenAt, userName, cases };
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** "1 - Severe" -> "P1". Falls back to the full label if the code is not a plain number. */
function shortPriority(code: string, label: string): string {
  return /^\d+$/.test(code) ? `P${code}` : label;
}

function priorityDirection(beforeCode: string, afterCode: string): string {
  const before = Number(beforeCode);
  const after = Number(afterCode);
  if (Number.isNaN(before) || Number.isNaN(after)) return 'changed';
  // Priority 1 is the most urgent, so a smaller number means the case was raised
  return after < before ? 'raised' : 'lowered';
}

/** Events for a case that was already in the snapshot. */
function eventsForKnownCase(
  before: CaseSnapshotEntry,
  rec: CaseRecord,
  settings: CaseAlertSettings,
  bySelf: boolean
): CaseEvent[] {
  const events: CaseEvent[] = [];
  const replied = rec.customerWaiting && rec.customerCommentedAt !== before.customerCommentedAt;
  const transition = `${before.stateLabel} → ${rec.stateLabel}`;

  if (before.stateCode !== rec.stateCode) {
    if (before.stateCode === CASE_STATE.SOLUTION_PROPOSED) {
      // The solution was not accepted. If the engineer moved it back themselves and the customer
      // did not write, there is nothing to tell them. Otherwise always alert: a missed rejection
      // costs more than a redundant alert.
      const movedBackByEngineer = bySelf && !replied;
      if (!movedBackByEngineer) {
        if (settings.reopened) {
          events.push({
            kind: 'reopened',
            title: `Solution not accepted — ${rec.number}`,
            line: `Moved back to ${rec.stateLabel}.`
          });
        } else if (settings.stateChange) {
          events.push({ kind: 'stateChange', title: `${rec.number}: ${transition}`, line: transition });
        }
      }
    } else if (!bySelf && settings.stateChange) {
      events.push({ kind: 'stateChange', title: `${rec.number}: ${transition}`, line: transition });
    }
  }

  if (replied && settings.customerReply) {
    events.push({
      kind: 'customerReply',
      title: `Customer replied — ${rec.number}`,
      line: 'Customer is waiting for a reply.'
    });
  }

  if (before.priorityCode !== rec.priorityCode && !bySelf && settings.priorityChange) {
    const from = shortPriority(before.priorityCode, before.priorityLabel);
    const to = shortPriority(rec.priorityCode, rec.priorityLabel);
    events.push({
      kind: 'priorityChange',
      title: `Priority ${priorityDirection(before.priorityCode, rec.priorityCode)} to ${to} — ${rec.number}`,
      line: `${from} → ${to}`
    });
  }

  return events;
}

function toAlert(rec: CaseRecord, events: CaseEvent[], settings: CaseAlertSettings): CaseAlert {
  const ordered = [...events].sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind]);
  const primary = ordered[0];

  const lines = ordered.map(e => e.line).filter(line => line !== '');
  if (!settings.hideTitles && rec.shortDescription) {
    lines.push(truncate(rec.shortDescription, CASE_ALERT_CONFIG.MAX_DESCRIPTION_CHARS));
  }

  // Second line of the notification: "P3 | Customer Name" (just "P3" for internal or hidden accounts)
  const priority = shortPriority(rec.priorityCode, rec.priorityLabel);
  const account = CASE_ALERT_CONFIG.INTERNAL_ACCOUNT_PATTERN.test(rec.account.trim()) ? '' : rec.account;
  const context = settings.hideTitles
    ? priority
    : [priority, account].filter(part => part !== '').join(' | ');

  return {
    kind: primary.kind,
    sysId: rec.sysId,
    number: rec.number,
    title: primary.title,
    message: lines.length > 0 ? lines.join('\n') : EMPTY_MESSAGE_FALLBACK,
    context
  };
}

/**
 * Decide which alerts to show.
 *
 * @param prev        the snapshot taken by the previous successful poll
 * @param current     the user's active cases right now
 * @param departed    cases that were in `prev` but are not in `current`, looked up individually
 * @param selfUserName the signed-in user's user_name, used to skip changes they made themselves
 */
export function classifyChanges(
  prev: CaseSnapshot,
  current: CaseRecord[],
  departed: CaseRecord[],
  settings: CaseAlertSettings,
  selfUserName: string
): CaseAlert[] {
  const alerts: CaseAlert[] = [];
  const isSelf = (updatedBy: string): boolean => selfUserName !== '' && updatedBy === selfUserName;

  for (const rec of current) {
    const before = prev.cases[rec.sysId];
    let events: CaseEvent[];

    if (!before) {
      events = settings.newAssignment
        ? [{ kind: 'newAssignment', title: `New case assigned — ${rec.number}`, line: '' }]
        : [];
    } else {
      events = eventsForKnownCase(before, rec, settings, isSelf(rec.updatedBy));
    }

    if (events.length > 0) alerts.push(toAlert(rec, events, settings));
  }

  // Cases that dropped off the active list: closed (alert) or reassigned elsewhere (ignored)
  for (const rec of departed) {
    const before = prev.cases[rec.sysId];
    if (!before || rec.active || !settings.stateChange || isSelf(rec.updatedBy)) continue;

    const transition = `${before.stateLabel} → ${rec.stateLabel}`;
    alerts.push(
      toAlert(rec, [{ kind: 'stateChange', title: `Case closed — ${rec.number}`, line: transition }], settings)
    );
  }

  return alerts.sort(
    (a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.number.localeCompare(b.number)
  );
}

/** Split alerts into the ones shown individually and a single summary for the overflow. */
export function limitAlerts(alerts: CaseAlert[], max: number): CaseAlert[] {
  if (alerts.length <= max) return alerts;

  const shown = alerts.slice(0, max);
  const overflow = alerts.slice(max);
  const listed = overflow.slice(0, 8).map(a => a.number).join(', ');
  const rest = overflow.length > 8 ? ` and ${overflow.length - 8} more` : '';

  shown.push({
    kind: 'stateChange',
    sysId: '',
    number: '',
    title: `${overflow.length} more case update${overflow.length === 1 ? '' : 's'}`,
    message: `${listed}${rest}`,
    context: ''
  });
  return shown;
}
