/**
 * Analytics Helper
 *
 * Lightweight wrapper that sends tracking events to the background service worker
 * via chrome.runtime.sendMessage. The background worker forwards them to GA4
 * using the Measurement Protocol.
 *
 * All calls are fire-and-forget — analytics never blocks the UI.
 */

import { MessageType } from './types';

/**
 * Number of non-blank lines in a piece of text. A size measure for analytics: it reports
 * how much was written without ever including what was written.
 */
export function countNonBlankLines(text: string): number {
  return text.split('\n').filter(line => line.trim() !== '').length;
}

export function trackEvent(eventName: string, params?: Record<string, string | number>): void {
  try {
    chrome.runtime.sendMessage({
      type: MessageType.TRACK_EVENT,
      payload: { eventName, params: params || {} }
    }).catch(() => {}); // Silent — never block UI
  } catch {
    // Extension context invalidated (e.g., after extension reload).
    // Analytics is non-critical — silently ignore.
  }
}
