/**
 * PII Redactor
 *
 * Two-pass redaction for user-generated content before it is sent to external
 * APIs (Claude Chat).
 *
 * Write path:  redactPII(text)   → send/write the `redacted` string
 * Restore path: unredactPII(text, map) → re-insert reversible originals after receiving a response
 *
 * REVERSIBLE_TYPES are restored post-response (email, phone, company, etc.).
 * Sensitive categories (SSN, HEALTH, CRIMINAL, etc.) are permanently masked and
 * never added to the reverse map, so they never re-appear in output.
 *
 * Ported from servicenow-composer-assistant-1/popup.js (client-side PII layer).
 */

export interface RedactResult {
  redacted: string;
  counts: Record<string, number>;
  /** placeholder → original value; only populated for REVERSIBLE_TYPES */
  map: Record<string, string>;
}

// Categories whose original values are restored into Claude's response.
// Everything not in this set stays permanently masked.
const REVERSIBLE_TYPES: ReadonlySet<string> = new Set([
  'EMAIL', 'PHONE', 'COMPANY', 'ADDRESS', 'LOCATION', 'IP_ADDRESS',
  'DEVICE_ID', 'GEOLOCATION', 'ID_NUMBER', 'COOKIE_ID', 'AD_ID', 'JOB_INFO',
  'SN_INSTANCE'
]);

// ServiceNow instance URL pattern — captures scheme, subdomain, and domain separately
// so only the subdomain is replaced while the URL structure is preserved.
// Matches: https://lumntest.service-now.com/... → https://[SN_INSTANCE_1].service-now.com/...
const SN_INSTANCE_URL_PATTERN = /(https?:\/\/)([a-zA-Z0-9][a-zA-Z0-9-]*)(\.(?:service-now|servicenow|servicenowcloud)\.com)/gi;

// Tier 1 — strong patterns, auto-detected anywhere in the text (most-specific first)
const TIER1_PATTERNS: ReadonlyArray<[string, RegExp]> = [
  ['EMAIL',       /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/gi],
  ['CREDIT_CARD', /\b(?:\d{4}[-\s]?){3}\d{4}\b/g],
  ['SSN',         /\b\d{3}-\d{2}-\d{4}\b/g],
  ['IP_ADDRESS',  /\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\b/g],
  ['IP_ADDRESS',  /\b(?:[A-F0-9]{1,4}:){7}[A-F0-9]{1,4}\b/gi],
  ['PHONE',       /(\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g],
  ['DEVICE_ID',   /\b(?:[0-9A-F]{2}:){5}[0-9A-F]{2}\b/gi],
  ['GEOLOCATION', /[-+]?\d{1,3}\.\d{3,},\s*[-+]?\d{1,3}\.\d{3,}/g]
];

// Tier 2/3 — "Field: value" label-based detection at line start.
// Labels that collide with common ServiceNow field names (State, Region, License,
// Title, Profile, Account, Client, Status) are intentionally excluded to avoid
// over-redacting legitimate work-note content.
const LABELED_GROUPS: ReadonlyArray<[string, string[]]> = [
  ['DOB',                ['date of birth', 'birth date', 'birthdate', 'dob', 'born']],
  ['COMPANY',            ['account name', 'company name', 'company', 'customer', 'organization', 'organisation']],
  ['ADDRESS',            ['street address', 'mailing address', 'address', 'street']],
  ['LOCATION',           ['postal code', 'postcode', 'zip code', 'zip', 'city', 'province', 'country']],
  ['SALARY',             ['salary', 'compensation', 'pay grade', 'pay']],
  ['JOB_INFO',           ['job title', 'job position', 'workplace', 'employer', 'occupation']],
  ['BENEFIT_INFO',       ['benefit information', 'benefits', 'benefit']],
  ['HOUSEHOLD',          ['household']],
  ['IMMIGRATION',        ['immigration status', 'immigration', 'visa status', 'visa']],
  ['BACKGROUND',         ['background information', 'background']],
  ['PASSPORT',           ['passport number', 'passport']],
  ['DRIVERS_LICENSE',    ["driver's license", 'drivers license', 'driver license', 'dl number']],
  ['ID_NUMBER',          ['employee id', 'employee number', 'student id', 'student number', 'badge number', 'id number']],
  ['DEVICE_ID',          ['device id', 'imei']],
  ['COOKIE_ID',          ['cookie id', 'cookie']],
  ['AD_ID',              ['advertising id', 'ad id', 'idfa', 'gaid']],
  ['AGE',                ['age']],
  ['GENDER',             ['gender', 'sex']],
  ['RACE',               ['race']],
  ['NATIONALITY',        ['nationality']],
  ['ETHNICITY',          ['ethnicity', 'ethnic group']],
  ['POLITICAL',          ['political affiliation', 'political opinion', 'political party', 'party affiliation', 'political']],
  ['RELIGION',           ['religious belief', 'religion', 'religious', 'faith']],
  ['TRADE_UNION',        ['trade union', 'union membership', 'union']],
  ['BIOMETRIC',          ['biometric', 'fingerprint', 'face id', 'voiceprint', 'retina']],
  ['HEALTH',             ['health condition', 'medical condition', 'blood pressure', 'medical', 'health', 'diagnosis', 'weight', 'height']],
  ['SEXUAL_ORIENTATION', ['sexual orientation', 'sex life']],
  ['CRIMINAL',           ['criminal record', 'criminal history', 'conviction', 'offense', 'offence']],
  ['BROWSER_HISTORY',    ['browsing history', 'browser history']],
  ['SEARCH_HISTORY',     ['search history']],
  ['PROFILE_DATA',       ['behavioral profile', 'profile data']],
  ['GEOLOCATION',        ['geolocation', 'gps coordinates', 'coordinates', 'gps']]
];

/**
 * Redact PII from text before sending to an external API or writing to disk.
 *
 * Returns `redacted` (safe to transmit) and `map` (placeholder → original,
 * REVERSIBLE_TYPES only) for later restoration via `unredactPII`.
 *
 * Calling this multiple times with the same logical map (by merging map outputs)
 * keeps placeholder numbers consistent across a multi-turn conversation.
 */
export function redactPII(text: string): RedactResult {
  if (!text) return { redacted: '', counts: {}, map: {} };

  let redacted = text;
  const counts: Record<string, number> = {};
  const seen: Record<string, Record<string, string>> = {};
  const map: Record<string, string> = {};

  function mask(type: string, value: string): string {
    if (!seen[type]) seen[type] = {};
    if (!(value in seen[type])) {
      const placeholder = `[${type}_${Object.keys(seen[type]).length + 1}]`;
      seen[type][value] = placeholder;
      counts[type] = (counts[type] ?? 0) + 1;
      if (REVERSIBLE_TYPES.has(type)) map[placeholder] = value;
    }
    return seen[type][value];
  }

  // SN instance URLs — replace subdomain only, URL structure stays intact
  redacted = redacted.replace(SN_INSTANCE_URL_PATTERN, (_, scheme, subdomain, domainPart) => {
    return scheme + mask('SN_INSTANCE', subdomain) + domainPart;
  });

  // Tier 1 — pattern matching (safe to use global-flag regexes as constants because
  // String.prototype.replace always resets lastIndex before scanning)
  for (const [type, regex] of TIER1_PATTERNS) {
    redacted = redacted.replace(regex, (m) => mask(type, m));
  }

  // Tier 2/3 — labeled "Field: value" detection at line start
  for (const [type, labels] of LABELED_GROUPS) {
    const alt = labels.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const re = new RegExp('(^|\\n)([ \\t]*(?:' + alt + ')[ \\t]*[:\\-][ \\t]*)([^\\n]+)', 'gi');
    redacted = redacted.replace(re, (m, p1: string, p2: string, val: string) => {
      const v = val.trim();
      if (/^\[[A-Z_]+_\d+\]$/.test(v)) return m; // already redacted by Tier 1
      return p1 + p2 + mask(type, v);
    });
  }

  return { redacted, counts, map };
}

/**
 * Restore reversible PII placeholders in text returned by an external API.
 *
 * Sensitive placeholders (SSN, HEALTH, etc.) were never added to `map`, so they
 * remain masked in the output regardless of what `map` contains.
 */
export function unredactPII(text: string, map: Record<string, string>): string {
  if (!text) return text;
  const entries = Object.entries(map);
  if (entries.length === 0) return text;

  let out = text;
  for (const [placeholder, original] of entries) {
    // split/join handles all occurrences without needing a global regex
    out = out.split(placeholder).join(original);
  }
  return out;
}
