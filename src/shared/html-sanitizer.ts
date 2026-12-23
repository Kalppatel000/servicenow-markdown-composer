/**
 * HTML Sanitizer
 *
 * Allowlist sanitizer for the HTML the composer renders: what Showdown produces from the
 * user's markdown, plus any raw HTML they type or paste into it.
 *
 * Design:
 * - The input is parsed with DOMParser, which builds an inert document: nothing in it loads,
 *   runs or fires an event handler while it is being sanitized. (Parsing into a <div> of the
 *   live page is not inert: <img src=x onerror=...> fires before any cleanup can run.)
 * - The output is built fresh from that tree. Only allowlisted elements and attributes are
 *   copied across, so nothing unexpected survives by default.
 * - Elements that can run code, load content or change the page are dropped with their
 *   content. Other unknown elements are unwrapped: their text stays, the tag goes.
 * - URLs are judged the way a browser reads them (it ignores tabs, newlines and control
 *   characters inside a scheme), and only http, https, mailto and tel links are kept.
 */

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const MAX_DEPTH = 200;
const MAX_STYLE_LENGTH = 300;

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

/** Elements copied across. Anything else is unwrapped unless it is in DROP_WITH_CONTENT. */
const ALLOWED_TAGS = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'code', 'dd', 'del', 'details', 'div', 'dl', 'dt',
  'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'input', 'ins', 'kbd', 'li', 'mark',
  'ol', 'p', 'pre', 's', 'small', 'span', 'strike', 'strong', 'sub', 'summary', 'sup', 'table',
  'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul'
]);

/** Elements that run code, load content or change the page: removed together with everything inside. */
const DROP_WITH_CONTENT = new Set([
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'param',
  'noscript', 'noembed', 'noframes', 'template', 'svg', 'math', 'textarea', 'title', 'head',
  'meta', 'link', 'base', 'select', 'option', 'optgroup', 'audio', 'video', 'source', 'track',
  'canvas', 'dialog', 'xmp', 'plaintext', 'listing'
]);

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input']);

const SAFE_LINK_SCHEMES = new Set(['http', 'https', 'mailto', 'tel']);
const SAFE_IMAGE_SCHEMES = new Set(['http', 'https']);

const CLASS_TOKEN = /^[A-Za-z0-9_+#.-]{1,60}$/;
const DIMENSION = /^(\d{1,4}(px|%)?|auto)$/i;
const SMALL_INT = /^\d{1,3}$/;
const LIST_START = /^-?\d{1,6}$/;
const ALIGNMENT = /^(left|right|center|justify)$/i;

const CSS_LENGTH = /^-?[\d.]+(px|em|rem|%)?$/i;
const CSS_COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\(\s*[\d.]+%?\s*(,\s*[\d.]+%?\s*){2,3}\))$/i;

/** The only inline style properties kept, each with the only values it may take. */
const STYLE_VALUES: Record<string, RegExp> = {
  'text-align': ALIGNMENT,
  'list-style-type': /^(none|disc|circle|square|decimal|lower-alpha|upper-alpha|lower-roman|upper-roman)$/i,
  'vertical-align': /^(baseline|middle|top|bottom|text-top|text-bottom|sub|super)$/i,
  'margin': /^(-?[\d.]+(px|em|rem|%)?\s*){1,4}$/i,
  'width': CSS_LENGTH,
  'height': CSS_LENGTH,
  'max-width': CSS_LENGTH,
  'color': CSS_COLOR,
  'background-color': CSS_COLOR,
  'font-weight': /^(normal|bold|[1-9]00)$/i,
  'font-style': /^(normal|italic)$/i,
  // Common in signatures and templates. Names and keywords only: no parentheses, so no url().
  'font-size': /^([\d.]+(px|pt|em|rem|%)|xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger)$/i,
  'font-family': /^[\w\s,'"-]{1,100}$/,
  'text-decoration': /^(none|underline|line-through)$/i
};

/** Escape text for use inside HTML element content or a quoted attribute value. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A regex escape for one code point, so the source never holds the invisible character itself. */
function codePointEscape(codePoint: number): string {
  return '\\u' + ('0000' + codePoint.toString(16)).slice(-4);
}

/** A global regex matching any character in the given inclusive code point ranges. */
function characterRanges(ranges: Array<[number, number]>): RegExp {
  const body = ranges
    .map(([from, to]) => (from === to ? codePointEscape(from) : `${codePointEscape(from)}-${codePointEscape(to)}`))
    .join('');
  return new RegExp(`[${body}]`, 'g');
}

/** What URL parsers skip inside a URL: C0 controls and space, C1 controls, zero-width characters, BOM. */
const URL_IGNORED_CHARACTERS = characterRanges([[0x00, 0x20], [0x7f, 0x9f], [0x200b, 0x200d], [0x2060, 0x2060], [0xfeff, 0xfeff]]);

/** Control characters, which never belong in a URL that is kept. */
const CONTROL_CHARACTERS = characterRanges([[0x00, 0x1f], [0x7f, 0x9f]]);

/**
 * Return the URL if a browser would treat it as one of the allowed schemes (or as a relative
 * URL), otherwise null. Tabs, newlines, control and zero-width characters are ignored by URL
 * parsers, so "jav&#9;ascript:" and a leading U+0001 before "javascript:" are both rejected.
 */
function safeUrl(value: string, allowedSchemes: Set<string>): string | null {
  const asBrowserReadsIt = value.replace(URL_IGNORED_CHARACTERS, '');
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(asBrowserReadsIt);
  if (scheme && !allowedSchemes.has(scheme[1].toLowerCase())) return null;

  const cleaned = value.replace(CONTROL_CHARACTERS, '').trim();
  return cleaned === '' ? null : cleaned;
}

function safeClass(value: string): string | null {
  const tokens = value.split(/\s+/).filter(token => CLASS_TOKEN.test(token));
  return tokens.length > 0 ? tokens.join(' ') : null;
}

function safeStyle(value: string): string | null {
  if (value.length > MAX_STYLE_LENGTH) return null;

  const kept: string[] = [];
  for (const declaration of value.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon === -1) continue;

    const property = declaration.slice(0, colon).trim().toLowerCase();
    const propertyValue = declaration.slice(colon + 1).trim();
    const allowed = STYLE_VALUES[property];
    if (allowed && allowed.test(propertyValue)) kept.push(`${property}: ${propertyValue}`);
  }
  return kept.length > 0 ? kept.join('; ') + ';' : null;
}

/** The cleaned value of one attribute, or null when the attribute must not be copied. */
function cleanAttribute(tag: string, name: string, value: string): string | null {
  switch (name) {
    case 'title':
      return value;
    case 'class':
      return safeClass(value);
    case 'style':
      return safeStyle(value);
  }

  switch (`${tag}:${name}`) {
    case 'a:href':
      return safeUrl(value, SAFE_LINK_SCHEMES);
    case 'a:target':
      return value === '_blank' ? value : null;
    case 'a:rel':
      return value;
    case 'img:src':
      return safeUrl(value, SAFE_IMAGE_SCHEMES);
    case 'img:alt':
      return value;
    case 'img:width':
    case 'img:height':
      return DIMENSION.test(value) ? value : null;
    case 'th:align':
    case 'td:align':
      return ALIGNMENT.test(value) ? value : null;
    case 'th:colspan':
    case 'th:rowspan':
    case 'td:colspan':
    case 'td:rowspan':
      return SMALL_INT.test(value) ? value : null;
    case 'ol:start':
      return LIST_START.test(value) ? value : null;
    case 'details:open':
      return '';
    case 'input:checked':
      return '';
    default:
      return null;
  }
}

/** A clean copy of one allowed element (attributes only, no children), or null to leave it out. */
function buildElement(source: Element, doc: Document): Element | null {
  const tag = source.localName;

  // Task-list checkboxes are the only form control kept, and always read-only.
  if (tag === 'input' && (source.getAttribute('type') || '').toLowerCase() !== 'checkbox') return null;

  const clean = doc.createElement(tag);
  for (const attribute of Array.from(source.attributes)) {
    const value = cleanAttribute(tag, attribute.name, attribute.value);
    if (value !== null) clean.setAttribute(attribute.name, value);
  }

  if (tag === 'input') {
    clean.setAttribute('type', 'checkbox');
    clean.setAttribute('disabled', '');
  }
  if (tag === 'img' && !clean.hasAttribute('src')) return null;
  if (tag === 'a' && clean.getAttribute('target') === '_blank') {
    clean.setAttribute('rel', 'noopener noreferrer');
  } else if (tag === 'a') {
    clean.removeAttribute('rel');
  }
  return clean;
}

function copyChildren(from: Node, to: Node, doc: Document, depth: number): void {
  // Pathologically deep nesting is cut off rather than followed.
  if (depth > MAX_DEPTH) return;

  for (const child of Array.from(from.childNodes)) {
    if (child.nodeType === TEXT_NODE) {
      to.appendChild(doc.createTextNode(child.nodeValue ?? ''));
      continue;
    }
    if (child.nodeType !== ELEMENT_NODE) continue; // comments, processing instructions

    const element = child as Element;
    const tag = element.localName;
    if (element.namespaceURI !== HTML_NAMESPACE || DROP_WITH_CONTENT.has(tag)) continue;

    if (!ALLOWED_TAGS.has(tag)) {
      copyChildren(element, to, doc, depth + 1); // unwrap: keep the content, lose the tag
      continue;
    }

    const clean = buildElement(element, doc);
    if (!clean) continue;
    if (!VOID_TAGS.has(tag)) copyChildren(element, clean, doc, depth + 1);
    to.appendChild(clean);
  }
}

/** Sanitize an HTML string. Returns markup that is safe to assign to innerHTML. */
export function sanitizeHtml(html: string): string {
  const source = new DOMParser().parseFromString(html, 'text/html');
  const doc = source.implementation.createHTMLDocument('');
  const container = doc.createElement('div');
  copyChildren(source.body, container, doc, 0);
  return container.innerHTML;
}
