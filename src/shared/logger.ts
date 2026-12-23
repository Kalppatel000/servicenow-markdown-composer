/**
 * Logging for every part of the extension.
 *
 * - debug(): printed only while "Debug logging" is on in the popup, so the browser console stays quiet
 * - warn() / error(): always printed, because something actually went wrong
 *
 * Every line starts with "[SNComposer:<area>]", so the console can be filtered by area.
 *
 * The switch lives in chrome.storage.local. The service worker, the content scripts and the popup all
 * follow it live (no reload). The page-bridge runs in the page's own world and has no chrome.storage:
 * it reads a data attribute that the content script mirrors onto <html>.
 */
import { DEBUG_LOG_CONFIG } from './config';

export interface Logger {
  debug(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

interface HeldLine {
  tag: string;
  args: unknown[];
}

const hasStorage = detectStorage();
const isWebPage = typeof document !== 'undefined' && /^https?:$/.test(location.protocol);

let debugOn = false;
let flagKnown = false;      // false until the saved switch has been read
let held: HeldLine[] = [];  // debug lines logged before that, kept so start-up lines are not lost

function detectStorage(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
  } catch {
    return false;
  }
}

function readDomFlag(): boolean {
  try {
    return document.documentElement?.getAttribute(DEBUG_LOG_CONFIG.DOM_FLAG) === '1';
  } catch {
    return false;
  }
}

function mirrorToDom(on: boolean): void {
  if (!isWebPage) return;
  try {
    document.documentElement?.setAttribute(DEBUG_LOG_CONFIG.DOM_FLAG, on ? '1' : '0');
  } catch {
    // The page is going away; nothing to mirror to
  }
}

function applyFlag(on: boolean): void {
  debugOn = on;
  flagKnown = true;
  mirrorToDom(on);
  const lines = held;
  held = [];
  if (on) {
    for (const line of lines) console.log(line.tag, ...line.args);
  }
}

function watchFlag(): void {
  if (!hasStorage) return;
  try {
    chrome.storage.local.get(DEBUG_LOG_CONFIG.STORAGE_KEY)
      .then(stored => applyFlag(stored[DEBUG_LOG_CONFIG.STORAGE_KEY] === true))
      .catch(() => applyFlag(false));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[DEBUG_LOG_CONFIG.STORAGE_KEY]) {
        applyFlag(changes[DEBUG_LOG_CONFIG.STORAGE_KEY].newValue === true);
      }
    });
  } catch {
    applyFlag(false); // extension context invalidated: stay quiet
  }
}

function debugLine(tag: string, args: unknown[]): void {
  if (!hasStorage) {
    if (readDomFlag()) console.log(tag, ...args);
    return;
  }
  if (!flagKnown) {
    held.push({ tag, args });
    if (held.length > DEBUG_LOG_CONFIG.MAX_QUEUED) held.shift();
    return;
  }
  if (debugOn) console.log(tag, ...args);
}

/** A logger for one area of the extension, e.g. createLogger('case-alerts'). */
export function createLogger(scope: string): Logger {
  const tag = `${DEBUG_LOG_CONFIG.PREFIX}:${scope}]`;
  return {
    debug: (...args: unknown[]): void => debugLine(tag, args),
    warn: (...args: unknown[]): void => console.warn(tag, ...args),
    error: (...args: unknown[]): void => console.error(tag, ...args)
  };
}

export async function readDebugLogging(): Promise<boolean> {
  const stored = await chrome.storage.local.get(DEBUG_LOG_CONFIG.STORAGE_KEY);
  return stored[DEBUG_LOG_CONFIG.STORAGE_KEY] === true;
}

export async function writeDebugLogging(on: boolean): Promise<void> {
  await chrome.storage.local.set({ [DEBUG_LOG_CONFIG.STORAGE_KEY]: on });
}

watchFlag();
