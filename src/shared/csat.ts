/**
 * Contact CSAT helpers (pure — no DOM, no network).
 *
 * The Context panel uses these to turn the contact's submitted CSAT answers
 * (task_assessment_detail rows) into "average + count" for the last 90 days.
 */

import { CsatRow, CsatSummary } from './types';
import { CSAT_CONFIG } from './config';

const SYS_ID_PATTERN = /^[0-9a-f]{32}$/i;
// Ratings arrive as "0 = Extremely Dissatisfied", "5 = Neutral", "10 = Extremely Satisfied" or a bare "7".
const RATING_PATTERN = /^\s*(\d{1,2})(?!\d)/;

/**
 * Read the 0–10 score from a raw rating string. Returns null for anything unreadable
 * (empty, non-numeric, or outside the scale) so a bad row never skews the average.
 */
export function parseCsatRating(raw: string): number | null {
  const match = RATING_PATTERN.exec(raw);
  if (!match) return null;
  const score = Number(match[1]);
  return score >= 0 && score <= CSAT_CONFIG.SCALE_MAX ? score : null;
}

/**
 * Average and count of the readable ratings. A survey that appears on several rows
 * (same survey number) is counted once.
 */
export function summarizeCsat(rows: readonly CsatRow[]): CsatSummary {
  const seen = new Set<string>();
  let total = 0;
  let count = 0;

  for (const row of rows) {
    const score = parseCsatRating(row.rawRating);
    if (score === null) continue;
    if (row.surveyNumber) {
      if (seen.has(row.surveyNumber)) continue;
      seen.add(row.surveyNumber);
    }
    total += score;
    count += 1;
  }

  return { count, average: count > 0 ? total / count : null };
}

/**
 * Encoded query for a contact's CSAT answers in the last 90 days — the same filter as the
 * Now Support list. Throws on a malformed sys_id so nothing unvalidated reaches the query.
 */
export function buildCsatQuery(contactSysId: string): string {
  if (!SYS_ID_PATTERN.test(contactSysId)) {
    throw new Error('Invalid contact sys_id');
  }
  return [
    `metricres_metric.questionSTARTSWITH${CSAT_CONFIG.QUESTION_PREFIX}`,
    `asmtins_taken_onON${CSAT_CONFIG.WINDOW_QUERY}`,
    `metricres_instance.user=${contactSysId}`
  ].join('^');
}

/**
 * Link to the Now Support list of the same surveys (task_assessment_detail_list), filtered
 * exactly like the panel's query, so the engineer can open the individual answers.
 */
export function buildCsatListUrl(origin: string, contactSysId: string): string {
  return `${origin}${CSAT_CONFIG.LIST_PATH}?sysparm_query=${encodeURIComponent(buildCsatQuery(contactSysId))}`;
}
