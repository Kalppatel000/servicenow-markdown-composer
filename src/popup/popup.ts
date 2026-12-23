/**
 * Popup Script
 *
 * Handles extension popup UI and settings
 */

import { StateManager } from '../shared/state-manager';
import { MessageType, CaseAlertSettings } from '../shared/types';
import { CASE_ALERT_CONFIG } from '../shared/config';
import { CaseWatcherStatus, resolveCaseAlertSettings } from '../shared/case-alerts';
import { createLogger, readDebugLogging, writeDebugLogging } from '../shared/logger';

const log = createLogger('popup');

// Each Case Alerts option checkbox and the setting it controls
const CASE_ALERT_OPTIONS: ReadonlyArray<readonly [keyof CaseAlertSettings, string]> = [
  ['newAssignment', 'case-alert-new-assignment'],
  ['reopened', 'case-alert-reopened'],
  ['customerReply', 'case-alert-customer-reply'],
  ['priorityChange', 'case-alert-priority-change'],
  ['stateChange', 'case-alert-state-change'],
  ['hideTitles', 'case-alert-hide-titles']
];

class PopupController {
  private enabledToggle: HTMLInputElement | null = null;
  private spellCheckToggle: HTMLInputElement | null = null;
  private preloadToggle: HTMLInputElement | null = null;
  private preloadSetting: HTMLElement | null = null;
  private escCopyToggle: HTMLInputElement | null = null;
  private copyOnSelectToggle: HTMLInputElement | null = null;
  private caseAlertsToggle: HTMLInputElement | null = null;
  private caseAlertsOptions: HTMLElement | null = null;
  private caseAlertsStatus: HTMLElement | null = null;
  private caseAlertOptionInputs = new Map<keyof CaseAlertSettings, HTMLInputElement>();
  private debugLoggingToggle: HTMLInputElement | null = null;
  private statusText: HTMLElement | null = null;

  constructor() {
    this.init();
  }

  /**
   * Initialize popup
   */
  private async init(): Promise<void> {
    // Get DOM elements
    this.enabledToggle = document.getElementById('enabled-toggle') as HTMLInputElement;
    this.spellCheckToggle = document.getElementById('spellcheck-toggle') as HTMLInputElement;
    this.preloadToggle = document.getElementById('preload-toggle') as HTMLInputElement;
    this.preloadSetting = document.getElementById('preload-setting');
    this.escCopyToggle = document.getElementById('esc-copy-toggle') as HTMLInputElement;
    this.copyOnSelectToggle = document.getElementById('copy-on-select-toggle') as HTMLInputElement;
    this.caseAlertsToggle = document.getElementById('case-alerts-toggle') as HTMLInputElement;
    this.caseAlertsOptions = document.getElementById('case-alerts-options');
    this.caseAlertsStatus = document.getElementById('case-alerts-status');
    for (const [key, id] of CASE_ALERT_OPTIONS) {
      const input = document.getElementById(id) as HTMLInputElement | null;
      if (input) this.caseAlertOptionInputs.set(key, input);
    }
    this.debugLoggingToggle = document.getElementById('debug-logging-toggle') as HTMLInputElement | null;
    this.statusText = document.getElementById('status-text');

    // Load settings
    await this.loadSettings();

    // Setup event listeners
    this.setupEventListeners();

    // Check if on ServiceNow page
    this.checkCurrentPage();
  }

  /**
   * Load settings from storage
   */
  private async loadSettings(): Promise<void> {
    const settings = await StateManager.loadSettings();

    if (this.enabledToggle) {
      this.enabledToggle.checked = settings.enabled;
    }
    if (this.spellCheckToggle) {
      this.spellCheckToggle.checked = settings.spellCheckEnabled !== false;
    }
    if (this.preloadToggle) {
      this.preloadToggle.checked = settings.spellCheckPreload === true;
    }
    if (this.escCopyToggle) {
      this.escCopyToggle.checked = settings.escCopyEnabled === true;
    }
    if (this.copyOnSelectToggle) {
      this.copyOnSelectToggle.checked = settings.copyOnSelectEnabled !== false;
    }
    this.updatePreloadVisibility(settings.spellCheckEnabled !== false);

    await this.loadCaseAlerts(settings.caseAlerts);

    if (this.debugLoggingToggle) {
      this.debugLoggingToggle.checked = await readDebugLogging().catch(() => false);
    }

    this.updateStatus(settings.enabled);
  }

  // ─── Case Alerts ──────────────────────────────────────────────────────────

  private async hasNotificationPermission(): Promise<boolean> {
    try {
      return await chrome.permissions.contains({ permissions: ['notifications'] });
    } catch {
      return false;
    }
  }

  /** Show the saved Case Alerts settings. The toggle reads "on" only if Chrome's permission is also granted. */
  private async loadCaseAlerts(saved: Partial<CaseAlertSettings> | undefined): Promise<void> {
    const alerts = resolveCaseAlertSettings(saved);
    const active = alerts.enabled && await this.hasNotificationPermission();

    if (this.caseAlertsToggle) this.caseAlertsToggle.checked = active;
    for (const [key, input] of this.caseAlertOptionInputs) {
      input.checked = alerts[key];
    }
    this.updateCaseAlertsVisibility(active);
    await this.renderCaseAlertsStatus(active);
  }

  private async saveCaseAlerts(changes: Partial<CaseAlertSettings>): Promise<void> {
    const settings = await StateManager.loadSettings();
    settings.caseAlerts = { ...resolveCaseAlertSettings(settings.caseAlerts), ...changes };
    await StateManager.saveSettings(settings);
  }

  private updateCaseAlertsVisibility(active: boolean): void {
    if (this.caseAlertsOptions) this.caseAlertsOptions.hidden = !active;
  }

  private async onCaseAlertsToggled(): Promise<void> {
    // The "notifications" permission is part of the manifest, so no prompt is needed here
    const wantOn = this.caseAlertsToggle?.checked === true;

    await this.saveCaseAlerts({ enabled: wantOn });
    this.updateCaseAlertsVisibility(wantOn);
    await this.renderCaseAlertsStatus(wantOn);
  }

  private showCaseAlertsMessage(text: string, warn: boolean): void {
    if (!this.caseAlertsStatus) return;
    this.caseAlertsStatus.textContent = text;
    this.caseAlertsStatus.classList.toggle('status-warn', warn);
    this.caseAlertsStatus.hidden = false;
  }

  /** One line under the toggle: what is being watched, or why nothing is. */
  private async renderCaseAlertsStatus(active: boolean): Promise<void> {
    if (!this.caseAlertsStatus) return;
    if (!active) {
      this.caseAlertsStatus.hidden = true;
      return;
    }

    const stored = await chrome.storage.local.get(CASE_ALERT_CONFIG.STATUS_KEY);
    const status = stored[CASE_ALERT_CONFIG.STATUS_KEY] as CaseWatcherStatus | undefined;
    if (!status) {
      this.showCaseAlertsMessage('Linking to your ServiceNow instance…', false);
      return;
    }

    let host = '';
    try { host = new URL(status.instance).hostname; } catch { /* no instance yet */ }

    switch (status.error) {
      case '':
        this.showCaseAlertsMessage(
          `Watching ${host} · checked ${new Date(status.lastPollAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
          false
        );
        break;
      case 'no-instance':
        this.showCaseAlertsMessage('Open your case workspace in a Chrome tab once so Case Alerts can find your instance.', true);
        break;
      case 'auth':
        this.showCaseAlertsMessage('Case Alerts needs a live ServiceNow session. Refresh a ServiceNow tab, or sign in again.', true);
        break;
      case 'access':
        this.showCaseAlertsMessage(`Cannot read cases on ${host}. Open your case workspace in a tab to retry.`, true);
        break;
      case 'network':
        this.showCaseAlertsMessage('Cannot reach ServiceNow. Will retry automatically.', true);
        break;
      default:
        this.showCaseAlertsMessage('ServiceNow returned an unexpected response. Will retry automatically.', true);
    }
  }

  /**
   * Setup event listeners
   */
  private setupEventListeners(): void {
    // Enable/disable toggle
    if (this.enabledToggle) {
      this.enabledToggle.addEventListener('change', async () => {
        const settings = await StateManager.loadSettings();
        settings.enabled = this.enabledToggle!.checked;
        await StateManager.saveSettings(settings);

        this.updateStatus(settings.enabled);

        // Notify content scripts
        this.broadcastSettingsUpdate(settings);
      });
    }

    // Spell check toggle
    if (this.spellCheckToggle) {
      this.spellCheckToggle.addEventListener('change', async () => {
        const settings = await StateManager.loadSettings();
        settings.spellCheckEnabled = this.spellCheckToggle!.checked;
        if (!settings.spellCheckEnabled) {
          settings.spellCheckPreload = false;
          if (this.preloadToggle) this.preloadToggle.checked = false;
        }
        await StateManager.saveSettings(settings);
        this.updatePreloadVisibility(settings.spellCheckEnabled);
        this.broadcastSettingsUpdate(settings);
      });
    }

    // Pre-load dictionary toggle
    if (this.preloadToggle) {
      this.preloadToggle.addEventListener('change', async () => {
        const settings = await StateManager.loadSettings();
        settings.spellCheckPreload = this.preloadToggle!.checked;
        await StateManager.saveSettings(settings);
        this.broadcastSettingsUpdate(settings);
      });
    }

    // Esc to Copy toggle
    if (this.escCopyToggle) {
      this.escCopyToggle.addEventListener('change', async () => {
        const settings = await StateManager.loadSettings();
        settings.escCopyEnabled = this.escCopyToggle!.checked;
        await StateManager.saveSettings(settings);
        this.broadcastSettingsUpdate(settings);
      });
    }

    // Copy on Select toggle
    if (this.copyOnSelectToggle) {
      this.copyOnSelectToggle.addEventListener('change', async () => {
        const settings = await StateManager.loadSettings();
        settings.copyOnSelectEnabled = this.copyOnSelectToggle!.checked;
        await StateManager.saveSettings(settings);
        this.broadcastSettingsUpdate(settings);
      });
    }

    // Case Alerts master toggle and per-alert options
    if (this.caseAlertsToggle) {
      this.caseAlertsToggle.addEventListener('change', () => { void this.onCaseAlertsToggled(); });
    }
    for (const [key, input] of this.caseAlertOptionInputs) {
      input.addEventListener('change', () => { void this.saveCaseAlerts({ [key]: input.checked }); });
    }

    // Debug logging: other tabs and the service worker follow the saved flag immediately, no reload
    if (this.debugLoggingToggle) {
      this.debugLoggingToggle.addEventListener('change', () => {
        writeDebugLogging(this.debugLoggingToggle!.checked).catch(error => log.error('Could not save the debug logging switch:', error));
      });
    }

    // Keep the status line current while the popup is open (the first poll can finish after it opens)
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[CASE_ALERT_CONFIG.STATUS_KEY]) {
        void this.renderCaseAlertsStatus(this.caseAlertsToggle?.checked === true);
      }
    });

    // Help button
    const helpButton = document.getElementById('help-button');
    if (helpButton) {
      helpButton.addEventListener('click', () => {
        chrome.tabs.create({
          url: 'https://support.servicenow.com/kb?id=kb_article_view&sysparm_article=KB2744097'
        });
      });
    }

    // Feedback button
    const feedbackButton = document.getElementById('feedback-button');
    if (feedbackButton) {
      feedbackButton.addEventListener('click', () => {
        chrome.tabs.create({
          url: 'mailto:kalp.patel@servicenow.com?subject=Feedback%3A%20ServiceNow%20MarKdown%20Composer'
        });
      });
    }
  }

  /**
   * Update status display
   */
  private updateStatus(enabled: boolean): void {
    if (!this.statusText) return;

    if (enabled) {
      this.statusText.textContent = 'Active on ServiceNow pages';
      this.statusText.className = 'status-active';
    } else {
      this.statusText.textContent = 'Disabled';
      this.statusText.className = 'status-inactive';
    }
  }

  /**
   * Show/hide pre-load option based on spell check state
   */
  private updatePreloadVisibility(spellCheckEnabled: boolean): void {
    if (this.preloadSetting) {
      this.preloadSetting.style.display = spellCheckEnabled ? '' : 'none';
    }
  }

  /**
   * Check if current page is ServiceNow
   */
  private async checkCurrentPage(): Promise<void> {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

      if (tab && tab.url) {
        const isServiceNow = tab.url.includes('service-now.com') || tab.url.includes('servicenow.com') || tab.url.includes('servicenowcloud.com');

        if (this.statusText && isServiceNow) {
          const settings = await StateManager.loadSettings();
          if (settings.enabled) {
            this.statusText.textContent = 'Active on this ServiceNow page';
          }
        }
      }
    } catch (error) {
      log.error('Error checking current page:', error);
    }
  }

  /**
   * Broadcast settings update to content scripts
   */
  private broadcastSettingsUpdate(settings: any): void {
    chrome.runtime.sendMessage({
      type: MessageType.SETTINGS_UPDATED,
      payload: settings
    });
  }
}

// Initialize popup when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  new PopupController();
});
