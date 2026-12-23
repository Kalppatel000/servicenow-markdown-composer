/**
 * ServiceNow Context Detector
 *
 * Detects the current ServiceNow record context (table name and sys_id)
 * using multiple detection strategies
 */

import { ServiceNowContext, ServiceNowUserInfo } from '../shared/types';
import { idbGet, idbSet, IDB_STORES } from '../shared/indexed-db';
import { createLogger } from '../shared/logger';

const log = createLogger('servicenow-context');

// Module-level cache for current user info
let cachedUserInfo: ServiceNowUserInfo | null = null;

export class ServiceNowContextDetector {
  /**
   * Get ServiceNow CSRF token (required for API calls)
   */
  static getCsrfToken(): string | null {
    // Strategy 1: Page bridge element (MAIN world script exports g_ck here)
    const bridge = document.getElementById('sn-composer-bridge');
    if (bridge?.dataset.csrfToken) {
      log.debug('CSRF token found via page bridge');
      return bridge.dataset.csrfToken;
    }

    // Strategy 2: Hidden input field sysparm_ck
    const ckInput = document.querySelector('input[name="sysparm_ck"]') as HTMLInputElement;
    if (ckInput?.value) {
      log.debug('CSRF token found via sysparm_ck input');
      return ckInput.value;
    }

    // Strategy 3: Look for any g_ck hidden input
    const allInputs = document.querySelectorAll('input[type="hidden"]');
    for (const input of Array.from(allInputs)) {
      const htmlInput = input as HTMLInputElement;
      if (htmlInput.name === 'g_ck' && htmlInput.value) {
        log.debug('CSRF token found via hidden g_ck input');
        return htmlInput.value;
      }
    }

    // Strategy 4: Meta tag
    const metaTag = document.querySelector('meta[name="csrf-token"]') as HTMLMetaElement;
    if (metaTag?.content) {
      log.debug('CSRF token found via meta tag');
      return metaTag.content;
    }

    log.debug('Failed to detect CSRF token after trying all strategies');
    return null;
  }

  /**
   * Detect ServiceNow context using multiple strategies
   */
  static detectContext(): ServiceNowContext | null {
    const urlParams = new URLSearchParams(window.location.search);

    // Strategy 1: URL parameters (prioritize sysparm_record_target over URL path)
    const sysId = urlParams.get('sys_id');
    let tableName = urlParams.get('sysparm_table') || urlParams.get('sysparm_record_target');

    if (tableName && sysId) {
      log.debug('Context detected via URL params:', { tableName, sysId });
      return { tableName, sysId };
    }

    // Strategy 2: window.NOW global
    const now = (window as any).NOW;
    if (now?.tableName && now?.sysId) {
      log.debug('Context detected via window.NOW:', { tableName: now.tableName, sysId: now.sysId });
      return { tableName: now.tableName, sysId: now.sysId };
    }

    // Strategy 3: Form inputs
    const sysIdInput = document.querySelector('input[name="sys_id"]') as HTMLInputElement;
    const tableInput = document.querySelector('input[name="sysparm_table"]') as HTMLInputElement;

    if (sysIdInput?.value && tableInput?.value) {
      log.debug('Context detected via form inputs:', { tableName: tableInput.value, sysId: sysIdInput.value });
      return { tableName: tableInput.value, sysId: sysIdInput.value };
    }

    // Strategy 4: Parse from URL path
    const pathMatch = window.location.pathname.match(/\/(\w+)\.do/);
    const urlSysId = urlParams.get('sys_id');

    if (pathMatch && urlSysId) {
      log.debug('Context detected via URL path:', { tableName: pathMatch[1], sysId: urlSysId });
      return { tableName: pathMatch[1], sysId: urlSysId };
    }

    // Strategy 5: CWF Agent View URL path (/now/cwf/agent/record/{table}/{sysId})
    // For sub-record URLs like .../sub/record/{table}/{sysId}, prefer the sub-record
    // (e.g., Case opened under CaseTask shows the Case's context, not the CaseTask's)
    const cwfSubMatch = window.location.pathname.match(/\/sub\/record\/([^/]+)\/([a-f0-9]{32})/);
    if (cwfSubMatch) {
      log.debug('Context detected via CWF sub-record URL:', { tableName: cwfSubMatch[1], sysId: cwfSubMatch[2] });
      return { tableName: cwfSubMatch[1], sysId: cwfSubMatch[2] };
    }
    const cwfMatch = window.location.pathname.match(/\/now\/cwf\/agent\/record\/([^/]+)\/([a-f0-9]{32})/);
    if (cwfMatch) {
      log.debug('Context detected via CWF URL path:', { tableName: cwfMatch[1], sysId: cwfMatch[2] });
      return { tableName: cwfMatch[1], sysId: cwfMatch[2] };
    }

    // Strategy 6: Page bridge (g_form context exported by MAIN world script)
    const bridge = document.getElementById('sn-composer-bridge');
    if (bridge?.dataset.recordSysId && bridge?.dataset.recordTable) {
      log.debug('Context detected via page bridge g_form:', {
        tableName: bridge.dataset.recordTable,
        sysId: bridge.dataset.recordSysId
      });
      return { tableName: bridge.dataset.recordTable, sysId: bridge.dataset.recordSysId };
    }

    log.debug('Failed to detect ServiceNow context');
    return null;
  }

  /**
   * Get current user's display name and info.
   * Content scripts run in an isolated world and cannot access page JS globals directly.
   * We inject a script into the page's main world to read window.NOW/g_user,
   * then pass data back via DOM data attributes.
   */
  static async getCurrentUser(): Promise<ServiceNowUserInfo | null> {
    if (cachedUserInfo) return cachedUserInfo;

    // Step 1: Collect partial info from DOM (fast, synchronous)
    let partialName = '';
    let partialUserName = '';

    // Check #userNameDiv (populated by recLoaderForm.js)
    const userNameDiv = document.getElementById('userNameDiv');
    if (userNameDiv) {
      partialName = (userNameDiv.textContent || '').trim();
      if (partialName) {
        log.debug('Found #userNameDiv:', partialName);
      }
    }

    // Check page bridge (populated by page-bridge.js in MAIN world)
    const bridge = document.getElementById('sn-composer-bridge');
    if (!partialName) {
      partialName = bridge?.dataset.displayName || '';
    }
    partialUserName = bridge?.dataset.userName || '';

    log.debug('getCurrentUser() - DOM data:', {
      partialName, partialUserName, bridgeFound: !!bridge
    });

    // Step 2: Always try API to get full user data (including title)
    const csrfToken = ServiceNowContextDetector.getCsrfToken();
    const headers: Record<string, string> = { 'Accept': 'application/json' };
    if (csrfToken) {
      headers['X-UserToken'] = csrfToken;
    }

    try {
      const query = partialUserName
        ? `user_name=${encodeURIComponent(partialUserName)}`
        : 'sys_id=javascript:gs.getUserID()';
      const url = `/api/now/table/sys_user?sysparm_query=${query}&sysparm_fields=name,email,first_name,last_name,user_name,title,employee_number&sysparm_limit=1`;
      log.debug('Fetching current user via API:', url);
      const response = await fetch(url, {
        method: 'GET',
        headers,
        credentials: 'include'
      });
      if (response.ok) {
        const data = await response.json();
        const user = data.result?.[0];
        if (user?.name) {
          cachedUserInfo = {
            displayName: user.name,
            userName: user.user_name || partialUserName,
            firstName: user.first_name || '',
            lastName: user.last_name || '',
            email: user.email || '',
            title: user.title || ''
          };
          log.debug('Current user from API:', cachedUserInfo.displayName, '| Title:', cachedUserInfo.title);
          return cachedUserInfo;
        }
      }
    } catch (error) {
      log.warn('Failed to fetch user info from API:', error);
    }

    // Step 3: Fall back to partial DOM data if API failed
    if (partialName) {
      cachedUserInfo = {
        displayName: partialName,
        userName: partialUserName,
        firstName: bridge?.dataset.firstName || '',
        lastName: bridge?.dataset.lastName || '',
        email: bridge?.dataset.email || '',
        title: ''
      };
      log.debug('Using partial user info from DOM:', cachedUserInfo.displayName);
      return cachedUserInfo;
    }

    log.debug('Could not detect current user info');
    return null;
  }

  /**
   * Clear cached user info (call on composer close)
   */
  static clearUserCache(): void {
    cachedUserInfo = null;
  }

  /**
   * Check if current user is a contractor (employee_number starts with 'C').
   * Result is cached in IndexedDB — only fetched once via API.
   * Contractors should not see the "Ask Claude" button.
   */
  static async isContractor(): Promise<boolean> {
    // Check IndexedDB cache first
    const cached = await idbGet<boolean>(IDB_STORES.KEYS, 'is_contractor');
    if (cached !== undefined) return cached;

    // Fetch employee_number from sys_user API
    const csrfToken = ServiceNowContextDetector.getCsrfToken();
    const headers: Record<string, string> = { 'Accept': 'application/json' };
    if (csrfToken) headers['X-UserToken'] = csrfToken;

    try {
      const bridge = document.getElementById('sn-composer-bridge');
      const userName = bridge?.dataset.userName || '';
      const query = userName
        ? `user_name=${encodeURIComponent(userName)}`
        : 'sys_id=javascript:gs.getUserID()';
      const url = `/api/now/table/sys_user?sysparm_query=${query}&sysparm_fields=employee_number&sysparm_limit=1`;

      const response = await fetch(url, { method: 'GET', headers, credentials: 'include' });
      if (response.ok) {
        const data = await response.json();
        const empNumber = data.result?.[0]?.employee_number || '';
        const isContractor = empNumber.toUpperCase().startsWith('C');

        // Cache in IndexedDB — one-time check
        await idbSet(IDB_STORES.KEYS, 'is_contractor', isContractor);
        log.debug(`Employee number: ${empNumber}, isContractor: ${isContractor}`);
        return isContractor;
      }
    } catch (error) {
      log.warn('Failed to check contractor status:', error);
    }

    // Default to showing the button (non-contractor) if API fails
    return false;
  }
}
