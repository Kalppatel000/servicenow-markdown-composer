/**
 * DOM Utilities for Shadow DOM Traversal
 *
 * Provides deep querySelector functions that traverse shadow roots
 * to find elements inside web components (e.g., ServiceNow CWF Agent View)
 */

/**
 * Deep querySelector that searches through shadow roots
 * Returns the first matching element, or null if not found
 */
export function querySelectorDeep(selector: string, root: Document | ShadowRoot | Element = document): HTMLElement | null {
  // First try normal querySelector on the current root
  const result = root.querySelector(selector) as HTMLElement;
  if (result) return result;

  // Traverse shadow roots of all elements
  const allElements = root.querySelectorAll('*');
  for (let i = 0; i < allElements.length; i++) {
    const el = allElements[i];
    if (el.shadowRoot) {
      const found = querySelectorDeep(selector, el.shadowRoot);
      if (found) return found;
    }
  }

  return null;
}

/**
 * Deep querySelectorAll that searches through shadow roots
 * Returns all matching elements across all shadow boundaries
 */
export function querySelectorAllDeep(selector: string, root: Document | ShadowRoot | Element = document): HTMLElement[] {
  const results: HTMLElement[] = [];

  // Collect matches from the current root
  root.querySelectorAll(selector).forEach(el => results.push(el as HTMLElement));

  // Traverse shadow roots of all elements
  root.querySelectorAll('*').forEach(el => {
    if (el.shadowRoot) {
      results.push(...querySelectorAllDeep(selector, el.shadowRoot));
    }
  });

  return results;
}

/**
 * Get the deeply active element, traversing through shadow root activeElement chains.
 * In shadow DOM, document.activeElement returns the shadow host, not the actual focused element.
 */
export function getDeepActiveElement(): Element | null {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active;
}
