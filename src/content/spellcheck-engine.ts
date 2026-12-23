/**
 * Custom Offline Spell Check & Grammar Engine
 *
 * Combines nspell (Hunspell-compatible spell checker) with a regex-based
 * grammar rule engine. Fully offline — no external API calls.
 * Markdown-aware: skips code blocks, URLs, links, and syntax markers.
 */

// @ts-expect-error — nspell is CommonJS without type declarations
import NSpell from 'nspell';
import { STORAGE_KEYS } from '../shared/config';
import { encrypt, decrypt } from '../shared/crypto';
import { trackEvent } from '../shared/analytics';
import { idbGet, idbSet, IDB_STORES } from '../shared/indexed-db';
import { createLogger } from '../shared/logger';

const log = createLogger('spellcheck-engine');

// ─── Types ───────────────────────────────────────────────────────

export interface SpellCheckResult {
  from: number;
  to: number;
  word: string;
  suggestions: string[];
  type: 'spelling' | 'grammar';
  message: string;
}

interface SkipRange {
  from: number;
  to: number;
}

interface GrammarRule {
  id: string;
  pattern: RegExp;
  message: string | ((match: RegExpExecArray) => string);
  replacement: string | ((match: RegExpExecArray) => string);
}

// ─── Module State ────────────────────────────────────────────────

let spellChecker: any = null;
let customWords: Set<string> = new Set();
let initPromise: Promise<void> | null = null;

// ─── Markdown Skip-Range Tokenizer ──────────────────────────────

const SKIP_PATTERNS: RegExp[] = [
  /```[\s\S]*?```/g,                            // Fenced code blocks
  /`[^`\n]+`/g,                                  // Inline code
  /https?:\/\/[^\s)>\]]+/g,                     // URLs
  /!\[[^\]]*\]\([^)]+\)/g,                      // Images ![alt](url)
  /\]\([^)]+\)/g,                                // Link URL part ](url)
  /<[^>]+>/g,                                    // HTML tags
  /^#{1,6}\s/gm,                                 // Heading markers
  /(\*{1,3}|_{1,3})/g,                          // Bold/italic markers
  /~~/g,                                          // Strikethrough markers
  /^[\s]*[-*_]{3,}[\s]*$/gm,                    // Horizontal rules
  /^[\s]*(?:[-*+]|\d+\.)\s/gm,                  // List markers
  /^>\s/gm,                                      // Blockquote markers
  /^\|[-:\s|]+\|$/gm,                           // Table separators
  /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, // Emails
  /attachment:[a-f0-9]{32}/g,                    // SN attachment refs
];

function computeSkipRanges(text: string): SkipRange[] {
  const ranges: SkipRange[] = [];

  for (const pattern of SKIP_PATTERNS) {
    // Reset lastIndex for global patterns
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      ranges.push({ from: match.index, to: match.index + match[0].length });
    }
  }

  // Sort by start position and merge overlapping
  ranges.sort((a, b) => a.from - b.from);
  const merged: SkipRange[] = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.from <= last.to) {
      last.to = Math.max(last.to, range.to);
    } else {
      merged.push({ ...range });
    }
  }

  return merged;
}

function isInSkipRange(from: number, to: number, skipRanges: SkipRange[]): boolean {
  for (const range of skipRanges) {
    if (range.from > to) break; // Skip ranges are sorted
    if (from >= range.from && to <= range.to) return true;
  }
  return false;
}

// ─── Spell Checker ──────────────────────────────────────────────

const WORD_REGEX = /[a-zA-Z'\u2019]{2,}/g;

// Words to skip: common abbreviations, markdown-related terms
const ALWAYS_VALID = new Set([
  'url', 'http', 'https', 'html', 'css', 'js', 'ts', 'json', 'xml',
  'api', 'sdk', 'cli', 'gui', 'ui', 'ux', 'cdn', 'dns', 'ssl', 'tls',
  'img', 'src', 'href', 'div', 'br', 'hr', 'td', 'tr', 'th',
  'async', 'await', 'const', 'var', 'let', 'func', 'param', 'args',
  'config', 'configs', 'plugin', 'plugins', 'webpack', 'npm',
  'localhost', 'servicenow', 'github', 'jira', 'regex', 'timestamp',
  'markdown', 'readonly', 'checkbox', 'dropdown', 'tooltip', 'navbar',
]);

function shouldSkipWord(word: string): boolean {
  const lower = word.toLowerCase();

  // Skip very short words
  if (lower.length < 2) return true;

  // Skip words in always-valid list
  if (ALWAYS_VALID.has(lower)) return true;

  // Skip ALL_CAPS (acronyms like API, DNS, etc.)
  if (word === word.toUpperCase() && word.length >= 2) return true;

  // Skip camelCase / PascalCase (like ServiceNow, innerHTML)
  if (/^[a-z]+[A-Z]/.test(word) || /^[A-Z][a-z]+[A-Z]/.test(word)) return true;

  // Skip words in custom dictionary
  if (customWords.has(lower)) return true;

  // Skip contractions — check the base word
  if (lower.includes("'") || lower.includes('\u2019')) return true;

  return false;
}

function spellCheck(text: string, skipRanges: SkipRange[]): SpellCheckResult[] {
  if (!spellChecker) return [];

  const results: SpellCheckResult[] = [];
  WORD_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = WORD_REGEX.exec(text)) !== null) {
    const word = match[0];
    const from = match.index;
    const to = from + word.length;

    // Skip if in markdown syntax
    if (isInSkipRange(from, to, skipRanges)) continue;

    // Skip special words
    if (shouldSkipWord(word)) continue;

    // Check spelling
    if (!spellChecker.correct(word)) {
      // Also check lowercase version
      if (spellChecker.correct(word.toLowerCase())) continue;

      const suggestions = spellChecker.suggest(word).slice(0, 5);
      results.push({
        from,
        to,
        word,
        suggestions,
        type: 'spelling',
        message: `"${word}" may be misspelled`
      });
    }
  }

  return results;
}

// ─── Grammar Rule Engine ────────────────────────────────────────

const GRAMMAR_RULES: GrammarRule[] = [
  // 1. Double word
  {
    id: 'double-word',
    pattern: /\b(\w+)\s+\1\b/gi,
    message: 'Repeated word',
    replacement: (m) => m[1]
  },
  // 2. a → an before vowel sound
  {
    id: 'a-vowel',
    pattern: /\ba\s+((?:a|e|i|o|u|honest|hour|heir|herb)\w*)\b/gi,
    message: (m) => `Use "an" before "${m[1]}"`,
    replacement: (m) => `an ${m[1]}`
  },
  // 3. an → a before consonant sound
  {
    id: 'an-consonant',
    pattern: /\ban\s+((?:b|c|d|f|g|j|k|l|m|n|p|q|r|s|t|v|w|x|y|z|uni(?:que|form|on|t|versi)|us(?:er|ual|able|eful|age)|one|once)\w*)\b/gi,
    message: (m) => `Use "a" before "${m[1]}"`,
    replacement: (m) => `a ${m[1]}`
  },
  // 4. your → you're (before verbs/adjectives)
  {
    id: 'your-youre',
    pattern: /\byour\s+(welcome|right|wrong|correct|sure|going|doing|making|having|being|getting|coming|looking|trying|running|working|saying|using|taking|giving)\b/gi,
    message: (m) => `Did you mean "you're" (you are)?`,
    replacement: (m) => `you're ${m[1]}`
  },
  // 5. it's → its (before possessive context)
  {
    id: 'its-possessive',
    pattern: /\bit's\s+(own|self|configuration|performance|functionality|default|current|original|internal|initial)\b/gi,
    message: `Use "its" (possessive, no apostrophe)`,
    replacement: (m) => `its ${m[1]}`
  },
  // 6. its → it's (before verbs/articles)
  {
    id: 'its-contraction',
    pattern: /\bits\s+(a|an|the|not|been|likely|possible|important|necessary|recommended|expected|working|failing|causing|going|coming|getting)\b/gi,
    message: `Did you mean "it's" (it is)?`,
    replacement: (m) => `it's ${m[1]}`
  },
  // 7. then → than (after comparatives)
  {
    id: 'then-than',
    pattern: /\b(more|less|better|worse|greater|fewer|larger|smaller|higher|lower|rather|other|bigger|faster|slower|easier|harder|longer|shorter|stronger|weaker)\s+then\b/gi,
    message: `Use "than" for comparisons`,
    replacement: (m) => `${m[1]} than`
  },
  // 8. there → their (before nouns)
  {
    id: 'there-their',
    pattern: /\bthere\s+(team|system|environment|issue|request|ticket|case|account|server|instance|configuration|setup|organization|company|department|manager|response|feedback|problem|concern|question|answer|solution|suggestion|recommendation)\b/gi,
    message: `Did you mean "their" (possessive)?`,
    replacement: (m) => `their ${m[1]}`
  },
  // 9. their → there (before verbs)
  {
    id: 'their-there',
    pattern: /\btheir\s+(is|are|was|were|will|would|should|could|might|may|can|has|have|had)\b/gi,
    message: `Did you mean "there"?`,
    replacement: (m) => `there ${m[1]}`
  },
  // 10. the affect → the effect
  {
    id: 'affect-effect',
    pattern: /\bthe\s+affect\b/gi,
    message: `Did you mean "effect" (noun)?`,
    replacement: 'the effect'
  },
  // 11. will loose → will lose
  {
    id: 'loose-lose',
    pattern: /\b(will|might|could|would|may|to|don't|didn't|won't|can't|cannot|shouldn't)\s+loose\b/gi,
    message: `Did you mean "lose"?`,
    replacement: (m) => `${m[1]} lose`
  },
  // 12. Incorrect plural apostrophe: "issue's are" → "issues are"
  {
    id: 'plural-apostrophe',
    pattern: /\b(\w{2,})[''\u2019]s\s+(are|were|have|do|go|come|take|need|seem|appear|remain|look|exist|include|require|contain|belong|happen|occur)\b/gi,
    message: (m) => `Incorrect apostrophe — use "${m[1]}s" (plural)`,
    replacement: (m) => `${m[1]}s ${m[2]}`
  },
  // 13. Subject-verb: I/you/we/they + is/was/has
  {
    id: 'sv-plural-subject',
    pattern: /\b(I|you|we|they)\s+(is|was|has)\b/gi,
    message: (m) => {
      const fixes: Record<string, Record<string, string>> = {
        'is': { 'I': 'am', 'you': 'are', 'we': 'are', 'they': 'are' },
        'was': { 'I': 'was', 'you': 'were', 'we': 'were', 'they': 'were' },
        'has': { 'I': 'have', 'you': 'have', 'we': 'have', 'they': 'have' }
      };
      const verb = m[2].toLowerCase();
      const subj = m[1].toLowerCase() === 'i' ? 'I' : m[1].toLowerCase();
      return `Subject-verb disagreement — use "${fixes[verb]?.[subj] || m[2]}"`;
    },
    replacement: (m) => {
      const fixes: Record<string, Record<string, string>> = {
        'is': { 'i': 'am', 'you': 'are', 'we': 'are', 'they': 'are' },
        'was': { 'i': 'was', 'you': 'were', 'we': 'were', 'they': 'were' },
        'has': { 'i': 'have', 'you': 'have', 'we': 'have', 'they': 'have' }
      };
      const verb = m[2].toLowerCase();
      const subj = m[1].toLowerCase();
      return `${m[1]} ${fixes[verb]?.[subj] || m[2]}`;
    }
  },
  // 14. Plural nouns + singular verb: "things was" → "things were"
  {
    id: 'sv-plural-noun',
    pattern: /\b(things|people|items|changes|issues|concerns|ideas|problems|errors|bugs|features|results|tasks|steps|fixes|tests|cases|rules|examples|details|updates|questions|answers|files|records|fields|values|options|settings|comments|notes|attachments|tickets|requests|incidents|customers|users|members|agents|managers|engineers)\s+(was|has|does|is)\b/gi,
    message: (m) => {
      const fixes: Record<string, string> = { 'was': 'were', 'has': 'have', 'does': 'do', 'is': 'are' };
      return `Subject-verb disagreement — "${m[1]}" is plural, use "${fixes[m[2].toLowerCase()]}"`;
    },
    replacement: (m) => {
      const fixes: Record<string, string> = { 'was': 'were', 'has': 'have', 'does': 'do', 'is': 'are' };
      return `${m[1]} ${fixes[m[2].toLowerCase()] || m[2]}`;
    }
  },
  // 15. Missing comma after introductory adverb
  {
    id: 'missing-comma-intro',
    pattern: /^(However|Therefore|Furthermore|Moreover|Additionally|Consequently|Unfortunately|Fortunately|Meanwhile|Nevertheless|Nonetheless|Otherwise|Accordingly|Subsequently|Also|Indeed|Similarly|Likewise|Hence|Thus)\s+(?!,)(\w)/gm,
    message: (m) => `Add a comma after "${m[1]}"`,
    replacement: (m) => `${m[1]}, ${m[2]}`
  },
  // 16. could of → could have
  {
    id: 'could-of',
    pattern: /\b(could|would|should|must|might)\s+of\b/gi,
    message: (m) => `"${m[1]} of" should be "${m[1]} have"`,
    replacement: (m) => `${m[1]} have`
  },
  // 17. alot → a lot
  {
    id: 'alot',
    pattern: /\balot\b/gi,
    message: `"alot" is not a word — use "a lot"`,
    replacement: 'a lot'
  },
  // 18. suppose to → supposed to
  {
    id: 'suppose-to',
    pattern: /\bsuppose\s+to\b/gi,
    message: `Use "supposed to"`,
    replacement: 'supposed to'
  },
  // 19. use to → used to (when not preceded by "to" or after did)
  {
    id: 'use-to',
    pattern: /\buse\s+to\s+(be|have|do|go|get|make|take|come|know|think|see|want|look|find)\b/gi,
    message: `Use "used to"`,
    replacement: (m) => `used to ${m[1]}`
  },
  // 20. accept for → except for
  {
    id: 'accept-except',
    pattern: /\baccept\s+(for|that|when|where)\b/gi,
    message: (m) => `Did you mean "except ${m[1]}"?`,
    replacement: (m) => `except ${m[1]}`
  },
  // 21. bare in mind → bear in mind
  {
    id: 'bare-bear',
    pattern: /\bbare\s+(in\s+mind|with)\b/gi,
    message: `Did you mean "bear"?`,
    replacement: (m) => `bear ${m[1]}`
  },
  // 22. doing good → doing well (when not before a noun)
  {
    id: 'doing-good',
    pattern: /\b(doing|am|is|are|was|were)\s+good\b(?!\s+(?:job|work|thing|things|idea|point|deed|news|morning|afternoon|evening|night))/gi,
    message: `Use "well" (adverb) instead of "good" (adjective)`,
    replacement: (m) => `${m[1]} well`
  },
  // 23. Wrong noun form: "your understand" → "your understanding"
  {
    id: 'wrong-noun-form',
    pattern: /\b(your|the|my|his|her|their|our|for\s+your|thanks\s+for\s+your)\s+(understand|assign|manage|develop|create|perform|require|improve|cooperate|participate|involve|attend|respond|correspond|recommend|suggest|consider|discuss|investigate|communicate|coordinate|maintain|contribute|acknowledge|appreciate|apologize|authorize|collaborate|demonstrate|evaluate|implement|negotiate|organize|prioritize|recognize|facilitate)\b/gi,
    message: (m) => {
      const nounForms: Record<string, string> = {
        'understand': 'understanding', 'assign': 'assignment', 'manage': 'management',
        'develop': 'development', 'create': 'creation', 'perform': 'performance',
        'require': 'requirement', 'improve': 'improvement', 'cooperate': 'cooperation',
        'participate': 'participation', 'involve': 'involvement', 'attend': 'attendance',
        'respond': 'response', 'correspond': 'correspondence', 'recommend': 'recommendation',
        'suggest': 'suggestion', 'consider': 'consideration', 'discuss': 'discussion',
        'investigate': 'investigation', 'communicate': 'communication',
        'coordinate': 'coordination', 'maintain': 'maintenance', 'contribute': 'contribution',
        'acknowledge': 'acknowledgment', 'appreciate': 'appreciation',
        'apologize': 'apology', 'authorize': 'authorization', 'collaborate': 'collaboration',
        'demonstrate': 'demonstration', 'evaluate': 'evaluation', 'implement': 'implementation',
        'negotiate': 'negotiation', 'organize': 'organization', 'prioritize': 'prioritization',
        'recognize': 'recognition', 'facilitate': 'facilitation'
      };
      const noun = nounForms[m[2].toLowerCase()] || m[2] + 'ing';
      return `Use the noun form "${noun}"`;
    },
    replacement: (m) => {
      const nounForms: Record<string, string> = {
        'understand': 'understanding', 'assign': 'assignment', 'manage': 'management',
        'develop': 'development', 'create': 'creation', 'perform': 'performance',
        'require': 'requirement', 'improve': 'improvement', 'cooperate': 'cooperation',
        'participate': 'participation', 'involve': 'involvement', 'attend': 'attendance',
        'respond': 'response', 'correspond': 'correspondence', 'recommend': 'recommendation',
        'suggest': 'suggestion', 'consider': 'consideration', 'discuss': 'discussion',
        'investigate': 'investigation', 'communicate': 'communication',
        'coordinate': 'coordination', 'maintain': 'maintenance', 'contribute': 'contribution',
        'acknowledge': 'acknowledgment', 'appreciate': 'appreciation',
        'apologize': 'apology', 'authorize': 'authorization', 'collaborate': 'collaboration',
        'demonstrate': 'demonstration', 'evaluate': 'evaluation', 'implement': 'implementation',
        'negotiate': 'negotiation', 'organize': 'organization', 'prioritize': 'prioritization',
        'recognize': 'recognition', 'facilitate': 'facilitation'
      };
      const noun = nounForms[m[2].toLowerCase()] || m[2] + 'ing';
      return `${m[1]} ${noun}`;
    }
  },
  // 24. irregardless → regardless
  {
    id: 'irregardless',
    pattern: /\birregardless\b/gi,
    message: `"irregardless" is non-standard — use "regardless"`,
    replacement: 'regardless'
  },
  // 25. Task/job + base verb → past participle
  {
    id: 'task-assign',
    pattern: /\b(task|job|work|project|assignment|issue|ticket|case|request|incident)\s+(assign|complete|finish|submit|deliver|review|close|resolve|escalate|update|create|schedule|allocate|delegate)\s+(to|by|for)\b/gi,
    message: (m) => `Use past participle: "${m[2]}ed"`,
    replacement: (m) => `${m[1]} ${m[2]}ed ${m[3]}`
  },
];

function grammarCheck(text: string, skipRanges: SkipRange[]): SpellCheckResult[] {
  const results: SpellCheckResult[] = [];

  for (const rule of GRAMMAR_RULES) {
    rule.pattern.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = rule.pattern.exec(text)) !== null) {
      const from = match.index;
      const to = from + match[0].length;

      // Skip if in markdown syntax
      if (isInSkipRange(from, to, skipRanges)) continue;

      const message = typeof rule.message === 'function' ? rule.message(match) : rule.message;
      const replacement = typeof rule.replacement === 'function' ? rule.replacement(match) : rule.replacement;

      results.push({
        from,
        to,
        word: match[0],
        suggestions: [replacement],
        type: 'grammar',
        message
      });
    }
  }

  return results;
}

// ─── Public API ─────────────────────────────────────────────────

/**
 * Initialize the spell checker (lazy, safe to call multiple times).
 */
export async function initializeSpellChecker(): Promise<void> {
  if (spellChecker) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const affUrl = chrome.runtime.getURL('dictionaries/en_US.aff');
      const dicUrl = chrome.runtime.getURL('dictionaries/en_US.dic');

      const [affResponse, dicResponse] = await Promise.all([
        fetch(affUrl),
        fetch(dicUrl)
      ]);

      const affText = await affResponse.text();
      const dicText = await dicResponse.text();

      spellChecker = NSpell(affText, dicText);
      await loadCustomDictionary();

      log.debug('Spell checker initialized');
    } catch (error) {
      log.error('Failed to initialize spell checker:', error);
      trackEvent('error_occurred', { error_type: 'spellcheck_init', context: 'dictionary_load_failed' });
      // Reset so it can be retried
      initPromise = null;
    }
  })();

  return initPromise;
}

/**
 * Check text for spelling and grammar issues.
 */
export async function checkText(text: string): Promise<SpellCheckResult[]> {
  if (!text.trim()) return [];

  await initializeSpellChecker();

  const skipRanges = computeSkipRanges(text);
  const spellingResults = spellCheck(text, skipRanges);
  const grammarResults = grammarCheck(text, skipRanges);

  return [...spellingResults, ...grammarResults];
}

/**
 * Add a word to the custom dictionary (in-memory + persistent storage).
 */
export async function addToCustomDictionary(word: string): Promise<void> {
  const lower = word.toLowerCase();

  // Add to in-memory
  customWords.add(lower);
  if (spellChecker) {
    spellChecker.add(word);
  }

  // Persist to IndexedDB (encrypted)
  try {
    const stored: string = await idbGet<string>(IDB_STORES.DICTIONARY, 'words') || '';
    const decrypted = stored ? await decrypt(stored) : '[]';
    const words: string[] = JSON.parse(decrypted);
    if (!words.includes(lower)) {
      words.push(lower);
      const encrypted = await encrypt(JSON.stringify(words));
      await idbSet(IDB_STORES.DICTIONARY, 'words', encrypted);
    }
    log.debug(`Added "${word}" to custom dictionary`);
  } catch (error) {
    log.warn('Failed to persist custom word:', error);
  }
}

/**
 * Load custom dictionary from IndexedDB.
 */
async function loadCustomDictionary(): Promise<void> {
  try {
    const stored = await idbGet<string | string[]>(IDB_STORES.DICTIONARY, 'words');

    let words: string[] = [];
    if (stored) {
      if (Array.isArray(stored)) {
        // Legacy unencrypted format (plain array) — migrate on next save
        words = stored;
      } else {
        // Encrypted string format
        const decrypted = await decrypt(stored);
        words = JSON.parse(decrypted);
      }
    }

    customWords = new Set(words);

    if (spellChecker && words.length > 0) {
      for (const word of words) {
        spellChecker.add(word);
      }
      log.debug(`Loaded ${words.length} custom dictionary words`);
    }
  } catch (error) {
    log.warn('Failed to load custom dictionary:', error);
  }
}

/**
 * Destroy the spell checker and free memory.
 */
export function destroyEngine(): void {
  spellChecker = null;
  customWords = new Set();
  initPromise = null;
  log.debug('Spell check engine destroyed');
}
