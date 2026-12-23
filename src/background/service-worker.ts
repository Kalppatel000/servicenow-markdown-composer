/**
 * Background Service Worker
 *
 * Handles extension lifecycle events and message passing
 */

import { StateManager } from '../shared/state-manager';
import { MessageType, SerializedFile } from '../shared/types';
import { GA4_CONFIG, STORAGE_KEYS, SN_HOST_SUFFIXES } from '../shared/config';
import { getOrCreateKey } from '../shared/crypto';
import { initCaseWatcher } from './case-watcher';
import { createLogger } from '../shared/logger';

const log = createLogger('background');

// Extension installation/update handler
chrome.runtime.onInstalled.addListener(async (details) => {
  log.debug('Extension installed/updated:', details.reason);

  if (details.reason === 'install') {
    // Pre-generate encryption key for data-at-rest protection
    await getOrCreateKey();
    log.debug('Encryption key initialized');

    // Set default settings on first install
    const defaultSettings = StateManager.getDefaultSettings();
    await StateManager.saveSettings(defaultSettings);

    log.debug('Default settings initialized');

    // Optionally open welcome/help page
    // chrome.tabs.create({ url: 'welcome.html' });
  }

  if (details.reason === 'update') {
    log.debug('Extension updated');
  }
});

// Forward keyboard shortcut command to the active tab's content script
chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'open-composer') {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
      chrome.tabs.sendMessage(tab.id, { type: 'OPEN_COMPOSER' }).catch(() => {});
    }
  }
});

// Message handler for cross-component communication
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case MessageType.SETTINGS_UPDATED:
      // Broadcast settings update to all content scripts
      broadcastToAllTabs(message);
      break;

    case MessageType.UPLOAD_ATTACHMENT:
      // Handle attachment upload
      handleAttachmentUpload(message.payload, sender.tab?.url)
        .then(data => sendResponse({ data }))
        .catch(error => sendResponse({ error: error.message }));
      return true; // Keep channel open for async response

    case MessageType.TRACK_EVENT:
      // Fire-and-forget GA4 event — no response needed
      sendGA4Event(message.payload.eventName, message.payload.params);
      break;

    case MessageType.FETCH_CASE_TASKS:
      fetchCaseTasks(message.payload.caseSysId, message.payload.instanceUrl, message.payload.csrfToken)
        .then(tasks => sendResponse({ tasks }))
        .catch(err => sendResponse({ error: (err as Error).message }));
      return true;

    case MessageType.FETCH_PARENT_CASE:
      fetchParentCase(message.payload.taskSysId, message.payload.instanceUrl, message.payload.csrfToken)
        .then(parentCase => sendResponse({ parentCase }))
        .catch(err => sendResponse({ error: (err as Error).message }));
      return true;

    case MessageType.COPY_ATTACHMENT_TO_TASK:
      copyAttachmentToTask(
        message.payload.attachmentSysId,
        message.payload.fileName,
        message.payload.targetTableName,
        message.payload.targetSysId,
        message.payload.instanceUrl,
        message.payload.csrfToken
      )
        .then(() => sendResponse({ success: true }))
        .catch(err => sendResponse({ error: (err as Error).message }));
      return true;

    case MessageType.GET_ALL_TABS:
      if (!isSNSender(sender)) { sendResponse({ error: 'Unauthorized' }); return true; }
      chrome.tabs.query({})
        .then(tabs => sendResponse({
          tabs: tabs.map(t => ({
            id: t.id ?? 0,
            url: t.url ?? '',
            title: t.title ?? '',
            windowId: t.windowId,
            active: t.active,
          }))
        }))
        .catch(err => sendResponse({ error: (err as Error).message }));
      return true;

    case MessageType.OPEN_TABS:
      if (!isSNSender(sender)) { sendResponse({ error: 'Unauthorized' }); return true; }
      openTabsInCurrentWindow(message.urls as string[])
        .then(() => sendResponse({ success: true }))
        .catch(err => sendResponse({ error: (err as Error).message }));
      return true;

    case MessageType.ERROR:
      log.error('Error reported:', message.payload);
      break;

    default:
      log.debug('Unknown message type:', message.type);
  }

  // Return true to indicate async response (if needed)
  return true;
});

/**
 * Broadcast message to all tabs
 */
async function broadcastToAllTabs(message: any): Promise<void> {
  const tabs = await chrome.tabs.query({});

  for (const tab of tabs) {
    if (tab.id) {
      try {
        await chrome.tabs.sendMessage(tab.id, message);
      } catch (error) {
        // Tab may not have content script, ignore
      }
    }
  }
}

/**
 * Handle attachment upload to ServiceNow
 */
async function handleAttachmentUpload(payload: any, tabUrl?: string): Promise<any> {
  if (!tabUrl) {
    throw new Error('Cannot determine ServiceNow instance URL');
  }

  log.debug('Starting upload for file:', payload.file.name);

  const instanceUrl = new URL(tabUrl).origin;

  // Deserialize file
  const file = deserializeFile(payload.file);

  // Create FormData
  const formData = new FormData();
  formData.append('table_name', payload.tableName);
  formData.append('table_sys_id', payload.tableSysId);
  formData.append('file', file);

  // Prepare headers with CSRF token
  const headers: HeadersInit = {};
  if (payload.csrfToken) {
    headers['X-UserToken'] = payload.csrfToken;
    log.debug('Added CSRF token to request headers');
  } else {
    log.debug('No CSRF token provided, relying on session cookies');
  }

  // Upload to ServiceNow API
  log.debug('Uploading to:', `${instanceUrl}/api/now/attachment/upload`);
  log.debug('Table:', payload.tableName, 'Sys ID:', payload.tableSysId);

  const response = await fetch(`${instanceUrl}/api/now/attachment/upload`, {
    method: 'POST',
    headers,
    body: formData,
    credentials: 'include' // Use session cookies
  });

  log.debug('Response status:', response.status, response.statusText);

  if (!response.ok) {
    const errorText = await response.text();
    log.error('Upload failed:', response.status, errorText);

    // Provide more helpful error messages
    if (response.status === 401) {
      throw new Error('Authentication failed. Please ensure you are logged into ServiceNow and try again.');
    } else if (response.status === 403) {
      throw new Error('Permission denied. You may not have rights to attach files to this record.');
    } else {
      throw new Error(`Upload failed: ${response.status} - ${errorText}`);
    }
  }

  const result = await response.json();
  log.debug('Upload successful:', result);

  return result;
}

/**
 * Deserialize file from message payload
 */
function deserializeFile(serialized: SerializedFile): File {
  const buffer = new Uint8Array(serialized.data).buffer;
  return new File([buffer], serialized.name, { type: serialized.type });
}

/**
 * Get or create a persistent GA4 client ID (UUID per installation)
 */
async function getOrCreateClientId(): Promise<string> {
  const result = await chrome.storage.local.get(STORAGE_KEYS.GA4_CLIENT_ID);
  if (result[STORAGE_KEYS.GA4_CLIENT_ID]) {
    return result[STORAGE_KEYS.GA4_CLIENT_ID];
  }
  const clientId = crypto.randomUUID();
  await chrome.storage.local.set({ [STORAGE_KEYS.GA4_CLIENT_ID]: clientId });
  return clientId;
}

/**
 * Send event to GA4 via the standard collect endpoint (same as gtag.js)
 */
async function sendGA4Event(eventName: string, params: Record<string, string | number>): Promise<void> {
  try {
    const clientId = await getOrCreateClientId();

    const url = new URL('https://www.google-analytics.com/g/collect');
    url.searchParams.set('v', '2');
    url.searchParams.set('tid', GA4_CONFIG.MEASUREMENT_ID);
    url.searchParams.set('cid', clientId);
    url.searchParams.set('en', eventName);
    url.searchParams.set('_p', String(Math.floor(Math.random() * 2147483647)));

    // Add event parameters (ep. for strings, epn. for numbers)
    for (const [key, value] of Object.entries(params)) {
      const prefix = typeof value === 'number' ? 'epn.' : 'ep.';
      url.searchParams.set(prefix + key, String(value));
    }

    await fetch(url.toString(), { method: 'POST', body: null });
    log.debug('GA4 event sent:', eventName);
  } catch (error) {
    log.debug('GA4 event failed:', error);
  }
}

// Keep service worker alive (optional, for debugging)
chrome.runtime.onStartup.addListener(() => {
  log.debug('Extension startup');
});

// ─── Attachment copy helpers ──────────────────────────────────────────────────

const CLOSED_STATE_KEYWORDS = ['closed', 'cancelled', 'canceled', 'resolved', 'complete'];

interface RawTask {
  sys_id: string;
  number: string;
  short_description: string;
  state: string;
  active: string; // "true" | "false" as string from REST API
}

/**
 * Fetch CaseTasks associated with a case from the ServiceNow REST API.
 * Uses active=false as the primary closed indicator (reliable across all instances),
 * with state keyword matching as a fallback.
 */
async function fetchCaseTasks(
  caseSysId: string,
  instanceUrl: string,
  csrfToken: string
): Promise<object[]> {
  const url = new URL(`${instanceUrl}/api/now/table/sn_customerservice_task`);
  url.searchParams.set('sysparm_query', `parent=${caseSysId}`);
  url.searchParams.set('sysparm_fields', 'sys_id,number,short_description,state,active');
  url.searchParams.set('sysparm_display_value', 'true');
  url.searchParams.set('sysparm_limit', '50');

  const headers: Record<string, string> = { 'Accept': 'application/json' };
  if (csrfToken) headers['X-UserToken'] = csrfToken;

  const response = await fetch(url.toString(), {
    headers,
    credentials: 'include',
  });

  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const data = await response.json() as { result: RawTask[] };
  return (data.result || []).map(t => {
    const isActive = t.active === 'true' || t.active === true as unknown as string;
    const stateIsClosed = CLOSED_STATE_KEYWORDS.some(k => t.state.toLowerCase().includes(k));
    return {
      sysId: t.sys_id,
      number: t.number,
      shortDescription: t.short_description,
      state: t.state,
      active: isActive,
      closed: !isActive || stateIsClosed,
    };
  });
}

/**
 * Download an attachment and re-upload it to any SN record (Case or CaseTask).
 */
async function copyAttachmentToTask(
  attachmentSysId: string,
  fallbackFileName: string,
  targetTableName: string,
  targetSysId: string,
  instanceUrl: string,
  csrfToken: string
): Promise<void> {
  // 1. Download the attachment binary
  const fileResponse = await fetch(
    `${instanceUrl}/api/now/attachment/${attachmentSysId}/file`,
    { credentials: 'include' }
  );
  if (!fileResponse.ok) throw new Error(`Download failed: HTTP ${fileResponse.status}`);

  const contentType = fileResponse.headers.get('content-type') || 'application/octet-stream';

  const disposition = fileResponse.headers.get('content-disposition') || '';
  const nameMatch = disposition.match(/filename\*?=["']?(?:UTF-\d+''\s*)?([^;"'\n]+)/i);
  const fileName = nameMatch ? decodeURIComponent(nameMatch[1].trim()) : fallbackFileName;

  const blob = await fileResponse.blob();
  const file = new File([blob], fileName, { type: contentType });

  // 2. Upload to the target record
  const formData = new FormData();
  formData.append('table_name', targetTableName);
  formData.append('table_sys_id', targetSysId);
  formData.append('file', file);

  const headers: Record<string, string> = {};
  if (csrfToken) headers['X-UserToken'] = csrfToken;

  const uploadResponse = await fetch(`${instanceUrl}/api/now/attachment/upload`, {
    method: 'POST',
    headers,
    body: formData,
    credentials: 'include',
  });

  if (!uploadResponse.ok) {
    const text = await uploadResponse.text().catch(() => '');
    throw new Error(`Upload failed: HTTP ${uploadResponse.status}${text ? ` — ${text.slice(0, 200)}` : ''}`);
  }
}

/**
 * Fetch the parent Case for a given CaseTask sys_id.
 */
async function fetchParentCase(
  taskSysId: string,
  instanceUrl: string,
  csrfToken: string
): Promise<object> {
  const headers: Record<string, string> = { 'Accept': 'application/json' };
  if (csrfToken) headers['X-UserToken'] = csrfToken;

  // Step 1: get parent field (sys_id) from the CaseTask
  const taskUrl = new URL(`${instanceUrl}/api/now/table/sn_customerservice_task`);
  taskUrl.searchParams.set('sysparm_query', `sys_id=${taskSysId}`);
  taskUrl.searchParams.set('sysparm_fields', 'parent');
  taskUrl.searchParams.set('sysparm_limit', '1');

  const taskResp = await fetch(taskUrl.toString(), { headers, credentials: 'include' });
  if (!taskResp.ok) throw new Error(`HTTP ${taskResp.status}`);

  const taskData = await taskResp.json() as { result: { parent: string | { value: string } }[] };
  const parentRaw = taskData.result?.[0]?.parent;
  if (!parentRaw) throw new Error('No parent case found for this task');

  const caseSysId = typeof parentRaw === 'object' ? parentRaw.value : parentRaw;

  // Step 2: get Case details
  const caseUrl = new URL(`${instanceUrl}/api/now/table/sn_customerservice_case`);
  caseUrl.searchParams.set('sysparm_query', `sys_id=${caseSysId}`);
  caseUrl.searchParams.set('sysparm_fields', 'number,short_description,state,active');
  caseUrl.searchParams.set('sysparm_display_value', 'true');
  caseUrl.searchParams.set('sysparm_limit', '1');

  const caseResp = await fetch(caseUrl.toString(), { headers, credentials: 'include' });
  if (!caseResp.ok) throw new Error(`HTTP ${caseResp.status}`);

  const caseData = await caseResp.json() as { result: { number: string; short_description: string; state: string; active: string }[] };
  const c = caseData.result?.[0];
  if (!c) throw new Error('Parent case record not found');

  const isActive = c.active === 'true' || (c.active as unknown as boolean) === true;
  const stateIsClosed = CLOSED_STATE_KEYWORDS.some(k => c.state.toLowerCase().includes(k));

  return {
    caseSysId,
    number: c.number,
    shortDescription: c.short_description,
    state: c.state,
    active: isActive,
    closed: !isActive || stateIsClosed,
  };
}

/** Verify the message came from a content script running on an SN domain. */
function isSNSender(sender: chrome.runtime.MessageSender): boolean {
  try {
    if (!sender.tab?.url) return false;
    const host = new URL(sender.tab.url).hostname;
    return SN_HOST_SUFFIXES.some(d => host.endsWith(d));
  } catch { return false; }
}

/**
 * Open a list of URLs as new tabs in the current window, staggered by 50ms.
 * Only https/http URLs are opened — file://, chrome-extension://, etc. are dropped.
 * The last URL gets active:true so the user lands there.
 */
async function openTabsInCurrentWindow(urls: string[]): Promise<void> {
  const safeUrls = urls.filter(url => {
    try {
      const proto = new URL(url).protocol;
      return proto === 'https:' || proto === 'http:';
    } catch { return false; }
  });
  for (let i = 0; i < safeUrls.length; i++) {
    await chrome.tabs.create({ url: safeUrls[i], active: i === safeUrls.length - 1 });
    if (i < safeUrls.length - 1) {
      await new Promise<void>(r => setTimeout(r, 50));
    }
  }
}

// Case Alerts: system notifications for new assignments and changes on the user's cases
initCaseWatcher();

log.debug('Background service worker initialized');
