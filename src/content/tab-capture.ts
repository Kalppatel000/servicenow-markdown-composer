/**
 * Tab Capture Component
 *
 * Captures all open browser tabs, groups them by subdomain, and generates
 * a markdown work note with per-instance HOP links and a "Reopen All" button.
 *
 * Reopen mechanism: the work note contains <a href="#snc-tabs-UUID"> which
 * survives ServiceNow HTML sanitization. The tab-reopen-scanner in index.ts
 * intercepts clicks on those links, loads the tab group from IndexedDB, and
 * sends OPEN_TABS to the service worker to open them in the current window.
 */

import { BrowserTab, TabEntry, AffectedInstance, TabGroup, MessageType } from '../shared/types';
import { IDB_STORES, idbGet, idbSet } from '../shared/indexed-db';
import { createLogger } from '../shared/logger';

const log = createLogger('tab-capture');

const HOP_BASE_URL = 'https://hihop.service-now.com/hop.do?sysparm_instance=';
const TAB_GROUP_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const SN_DOMAINS = ['.service-now.com', '.servicenow.com', '.servicenowcloud.com'] as const;

// ─── Pure helpers ─────────────────────────────────────────────────────────────

function getSubdomain(url: string): string {
  try {
    const h = new URL(url).hostname;
    for (const domain of SN_DOMAINS) {
      if (h.endsWith(domain)) return h.slice(0, h.length - domain.length);
    }
    return h;
  } catch {
    return '';
  }
}

function isSNUrl(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return SN_DOMAINS.some(d => h.endsWith(d));
  } catch { return false; }
}

// Portals, docs, and meta-sites that are SN domains but not HOP-able customer instances.
const NON_INSTANCE_SUBDOMAINS = new Set([
  'hi', 'docs', 'community', 'store', 'developer', 'support', 'www', 'hihop', 'statsnow', 'splunk'
]);

/**
 * Returns true when a subdomain key (from getSubdomain) represents a real SN
 * instance that can be HOP-ed into.  Rules:
 *   - Must not contain a dot (pure subdomain like "kpatelsc1", not "docs.servicenow.com")
 *   - Must not be a known portal/meta subdomain
 */
function isSNInstanceSubdomain(sub: string): boolean {
  if (sub.includes('.')) return false;
  return !NON_INSTANCE_SUBDOMAINS.has(sub.toLowerCase());
}

/**
 * Read all affected instances from the Case form's macro table.
 * Instance names are bare text nodes inside .affectedInstancesDivLink divs.
 */
function getAffectedInstances(): AffectedInstance[] {
  const rows = document.querySelectorAll<HTMLTableRowElement>(
    '#affectedInstancesTableBody tr[id^="affectedInstanceRow_"]'
  );
  const instances: AffectedInstance[] = [];
  rows.forEach(row => {
    const nameDiv = row.querySelector('.affectedInstancesDivLink');
    const typeCell = row.querySelector('.instanceTypePurposeCell');
    const verCells = row.querySelectorAll('.instanceVersionCell');
    let name = '';
    if (nameDiv) {
      for (const node of nameDiv.childNodes) {
        if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
          name = node.textContent.trim();
          break;
        }
      }
    }
    if (!name) return;
    const type = typeCell?.textContent?.trim() ?? '';
    const version = verCells[0]?.textContent?.trim() ?? '';
    const isProd = type.toLowerCase().includes('prod') && !type.toLowerCase().includes('subprod');
    instances.push({ name, type, version, isProd });
  });
  return instances;
}

function sortGroupKeys(keys: string[], affectedNames: string[]): string[] {
  return [...keys].sort((a, b) => {
    const ai = affectedNames.indexOf(a);
    const bi = affectedNames.indexOf(b);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    const oa = a === 'hi' ? 0 : a.includes('docs') ? 1 : 99;
    const ob = b === 'hi' ? 0 : b.includes('docs') ? 1 : 99;
    return oa - ob;
  });
}

function escapeMarkdownText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

// allDisplayTabs: all selected tabs shown in the work note (may include non-SN).
// group.tabs: only SN tabs persisted for reopen (privacy: no personal URLs stored).
function buildMarkdown(group: TabGroup, allDisplayTabs?: TabEntry[]): string {
  const displayTabs = allDisplayTabs ?? group.tabs;
  const now = new Date(group.capturedAt);
  const dateStr = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const timeStr = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

  const instSummary = group.instances.length > 0
    ? group.instances.map(i => `${i.name} (${i.type}${i.version ? ', ' + i.version : ''})`).join(' · ')
    : window.location.hostname;

  const bySubdomain = new Map<string, TabEntry[]>();
  for (const tab of displayTabs) {
    const arr = bySubdomain.get(tab.subdomain) ?? [];
    arr.push(tab);
    bySubdomain.set(tab.subdomain, arr);
  }

  const affectedNames = group.instances.map(i => i.name);
  const sortedKeys = sortGroupKeys([...bySubdomain.keys()], affectedNames);

  const lines: string[] = [
    `## 🗂️ Tab Session — ${dateStr} ${timeStr}`,
    '',
    `*Affected Instances: ${instSummary}*`,
  ];

  for (const sub of sortedKeys) {
    const tabs = bySubdomain.get(sub)!;
    const inst = group.instances.find(i => i.name === sub);
    const header = inst?.version ? `${sub} — ${inst.version}` : sub;
    const typeLabel = inst ? ` (${inst.type})` : '';

    lines.push('', `### ${header}${typeLabel}`);
    if (isSNInstanceSubdomain(sub)) {
      lines.push('', `🔑 [HOP into ${sub}](${HOP_BASE_URL}${sub}) — then open links below`);
    }
    lines.push('');
    for (const tab of tabs) {
      lines.push(`- [${escapeMarkdownText(tab.title)}](${tab.url})`);
    }
  }

  const reopenCount = group.tabs.length;
  if (reopenCount > 0) {
    lines.push('', '---', '', `[↩ Reopen ${reopenCount} SN tab${reopenCount === 1 ? '' : 's'} in current window](#snc-tabs-${group.id})`);
  }
  return lines.join('\n');
}

// ─── IndexedDB helpers ────────────────────────────────────────────────────────

export async function saveTabGroup(group: TabGroup): Promise<void> {
  await idbSet(IDB_STORES.TAB_GROUPS, `tabgroup_${group.id}`, group);
  if (group.caseId) {
    await idbSet(IDB_STORES.TAB_GROUPS, `case_tabs_${group.caseId}`, group.id);
  }
}

export async function loadTabGroup(uuid: string): Promise<TabGroup | null> {
  const group = await idbGet<TabGroup>(IDB_STORES.TAB_GROUPS, `tabgroup_${uuid}`);
  if (!group || group.expiresAt < Date.now()) return null;
  return group;
}

// ─── TabCaptureComponent ──────────────────────────────────────────────────────

export class TabCaptureComponent {
  private container: HTMLElement;
  private onInsertContent: (markdown: string) => void;
  private getCaseId: () => string;

  private allTabs: BrowserTab[] = [];
  private instances: AffectedInstance[] = [];
  private selectedUrls = new Set<string>();
  private filterMode: 'all' | 'sn' = 'all';
  private snapped = false;
  private tabRowMap = new Map<string, { row: HTMLElement; chk: HTMLElement }>();

  private groupsListEl: HTMLElement | null = null;
  private footerEl: HTMLElement | null = null;
  private snapMetaEl: HTMLElement | null = null;
  private selSummaryEl: HTMLElement | null = null;
  private insertBtnEl: HTMLButtonElement | null = null;
  private emptyStateEl: HTMLElement | null = null;
  private countBadgeEl: HTMLElement | null = null;
  private filterAllBtn: HTMLButtonElement | null = null;
  private filterSNBtn: HTMLButtonElement | null = null;
  private instanceBadgesEl: HTMLElement | null = null;
  private lastSessionEl: HTMLElement | null = null;

  constructor(
    container: HTMLElement,
    callbacks: {
      onInsertContent: (markdown: string) => void;
      getCaseId: () => string;
    }
  ) {
    this.container = container;
    this.onInsertContent = callbacks.onInsertContent;
    this.getCaseId = callbacks.getCaseId;
    this.buildUI();
    this.loadLastSession().catch(() => {});
  }

  private mk(tag: string, cls?: string, text?: string): HTMLElement {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  private buildUI(): void {
    // Last session reopen card (populated asynchronously from IndexedDB)
    this.lastSessionEl = this.mk('div', 'tc-last-session');
    this.lastSessionEl.style.display = 'none';
    this.container.appendChild(this.lastSessionEl);

    // Affected instances strip
    const strip = this.mk('div', 'tc-instances-strip');
    strip.appendChild(this.mk('span', 'tc-instances-label', 'Affected:'));
    this.instanceBadgesEl = this.mk('span', 'tc-instance-badges');
    strip.appendChild(this.instanceBadgesEl);

    // Toolbar
    const toolbar = this.mk('div', 'tc-toolbar');
    const snapBtn = this.mk('button', 'tc-snap-btn', '📸 Snap Tabs') as HTMLButtonElement;
    snapBtn.addEventListener('click', () => this.handleSnap());

    const filterToggle = this.mk('div', 'tc-filter-toggle');
    this.filterAllBtn = this.mk('button', 'tc-filter-opt active', 'All Tabs') as HTMLButtonElement;
    this.filterSNBtn  = this.mk('button', 'tc-filter-opt', 'SN Only') as HTMLButtonElement;
    this.filterAllBtn.addEventListener('click', () => this.setFilter('all'));
    this.filterSNBtn.addEventListener('click',  () => this.setFilter('sn'));
    filterToggle.appendChild(this.filterAllBtn);
    filterToggle.appendChild(this.filterSNBtn);

    this.snapMetaEl = this.mk('span', 'tc-snap-meta');
    this.snapMetaEl.style.display = 'none';
    this.countBadgeEl = this.mk('span', 'tc-count-badge', '0');
    this.snapMetaEl.appendChild(this.countBadgeEl);
    this.snapMetaEl.appendChild(document.createTextNode(' shown'));

    toolbar.appendChild(snapBtn);
    toolbar.appendChild(filterToggle);
    toolbar.appendChild(this.snapMetaEl);

    // Empty state
    this.emptyStateEl = this.mk('div', 'tc-empty');
    this.emptyStateEl.appendChild(this.mk('div', 'tc-empty-icon', '📑'));
    this.emptyStateEl.appendChild(this.mk('div', 'tc-empty-title', 'No tabs captured yet'));
    this.emptyStateEl.appendChild(this.mk('div', 'tc-empty-sub', 'Click "Snap Tabs" to capture all open browser tabs'));

    // Groups list
    this.groupsListEl = this.mk('div', 'tc-groups-list');
    this.groupsListEl.style.display = 'none';

    // Footer
    this.footerEl = this.mk('div', 'tc-footer');
    this.footerEl.style.display = 'none';
    this.selSummaryEl = this.mk('span', 'tc-sel-summary');
    this.insertBtnEl = this.mk('button', 'tc-insert-btn', '↩ Insert Tab Session') as HTMLButtonElement;
    this.insertBtnEl.disabled = true;
    this.insertBtnEl.addEventListener('click', () => this.handleInsert());
    this.footerEl.appendChild(this.selSummaryEl);
    this.footerEl.appendChild(this.insertBtnEl);

    this.container.appendChild(strip);
    this.container.appendChild(toolbar);
    this.container.appendChild(this.emptyStateEl);
    this.container.appendChild(this.groupsListEl);
    this.container.appendChild(this.footerEl);
  }

  private async loadLastSession(): Promise<void> {
    const caseId = this.getCaseId();
    if (!caseId) return;
    const groupId = await idbGet<string>(IDB_STORES.TAB_GROUPS, `case_tabs_${caseId}`);
    if (!groupId) return;
    const group = await loadTabGroup(groupId);
    if (!group) return;
    this.showLastSessionCard(group);
  }

  private showLastSessionCard(group: TabGroup): void {
    if (!this.lastSessionEl) return;
    const el = this.lastSessionEl;
    while (el.firstChild) el.removeChild(el.firstChild);

    const d = new Date(group.capturedAt);
    const dateStr = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const timeStr = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

    const info = this.mk('div', 'tc-ls-info');
    info.appendChild(this.mk('span', 'tc-ls-icon', '📋'));
    info.appendChild(this.mk('span', 'tc-ls-label', `Last session · ${group.tabs.length} tabs · ${dateStr}, ${timeStr}`));

    const reopenBtn = this.mk('button', 'tc-ls-reopen', `↩ Reopen All ${group.tabs.length} Tabs`) as HTMLButtonElement;
    reopenBtn.addEventListener('click', async () => {
      reopenBtn.disabled = true;
      reopenBtn.textContent = '⏳ Opening…';
      const urls = group.tabs.map(t => t.url).filter(Boolean);
      try {
        await chrome.runtime.sendMessage({ type: MessageType.OPEN_TABS, urls });
        reopenBtn.textContent = `✓ Opened ${urls.length} tabs`;
      } catch (err) {
        log.error('Failed to reopen tabs:', err);
        reopenBtn.disabled = false;
        reopenBtn.textContent = `↩ Reopen All ${group.tabs.length} Tabs`;
      }
    });

    el.appendChild(info);
    el.appendChild(reopenBtn);
    el.style.display = 'flex';
  }

  private async handleSnap(): Promise<void> {
    this.instances = getAffectedInstances();
    this.renderInstanceBadges();

    try {
      const response = await chrome.runtime.sendMessage({ type: MessageType.GET_ALL_TABS });
      if (response?.error) throw new Error(response.error as string);
      this.allTabs = (response?.tabs ?? []) as BrowserTab[];
    } catch (err) {
      log.error('Tab capture failed:', err);
      return;
    }

    const visible = this.visibleTabs();
    this.selectedUrls.clear();
    visible.forEach(t => { if (t.url) this.selectedUrls.add(t.url); });

    this.snapped = true;
    this.renderGroups();
    if (this.snapMetaEl) this.snapMetaEl.style.display = 'inline-flex';
    if (this.footerEl)   this.footerEl.style.display   = 'flex';
    this.refreshFooter();
  }

  private renderInstanceBadges(): void {
    if (!this.instanceBadgesEl) return;
    while (this.instanceBadgesEl.firstChild) this.instanceBadgesEl.removeChild(this.instanceBadgesEl.firstChild);

    if (this.instances.length === 0) {
      const fallback = this.mk('span', 'tc-inst-none', 'Not detected on this page');
      this.instanceBadgesEl.appendChild(fallback);
      return;
    }

    for (const inst of this.instances) {
      const badge = this.mk('span', inst.isProd ? 'tc-inst-badge tc-inst-prod' : 'tc-inst-badge tc-inst-subprod');
      badge.textContent = `${inst.name} (${inst.type})`;

      const hop = document.createElement('a');
      hop.className = 'tc-hop-badge';
      hop.textContent = '🔑 HOP';
      hop.href = HOP_BASE_URL + inst.name;
      hop.target = '_blank';
      hop.rel = 'noopener noreferrer';

      this.instanceBadgesEl.appendChild(badge);
      this.instanceBadgesEl.appendChild(hop);
    }
  }

  private visibleTabs(): BrowserTab[] {
    const tabs = this.filterMode === 'sn'
      ? this.allTabs.filter(t => isSNUrl(t.url))
      : this.allTabs;

    // Deduplicate by URL — if the same page is open in multiple tabs,
    // only the first occurrence is shown and included in the work note.
    const seen = new Set<string>();
    return tabs.filter(t => {
      if (!t.url || seen.has(t.url)) return false;
      seen.add(t.url);
      return true;
    });
  }

  private setFilter(mode: 'all' | 'sn'): void {
    this.filterMode = mode;
    if (this.filterAllBtn) this.filterAllBtn.className = 'tc-filter-opt' + (mode === 'all' ? ' active' : '');
    if (this.filterSNBtn)  this.filterSNBtn.className  = 'tc-filter-opt' + (mode === 'sn'  ? ' active' : '');
    if (!this.snapped) return;
    this.renderGroups();
    this.refreshFooter();
  }

  private groupTabs(tabs: BrowserTab[]): Map<string, BrowserTab[]> {
    const map = new Map<string, BrowserTab[]>();
    for (const t of tabs) {
      if (!t.url) continue;
      const sub = getSubdomain(t.url) || new URL(t.url).hostname;
      const arr = map.get(sub) ?? [];
      arr.push(t);
      map.set(sub, arr);
    }
    return map;
  }

  private renderGroups(): void {
    if (!this.groupsListEl) return;
    this.tabRowMap.clear();

    const visible = this.visibleTabs();
    const grouped = this.groupTabs(visible);
    const affectedNames = this.instances.map(i => i.name);
    const sortedKeys = sortGroupKeys([...grouped.keys()], affectedNames);

    if (this.countBadgeEl) this.countBadgeEl.textContent = String(visible.length);
    while (this.groupsListEl.firstChild) this.groupsListEl.removeChild(this.groupsListEl.firstChild);

    for (const sub of sortedKeys) {
      const inst = this.instances.find(i => i.name === sub);
      this.groupsListEl.appendChild(this.buildGroupSection(sub, grouped.get(sub)!, inst));
    }

    if (this.emptyStateEl) this.emptyStateEl.style.display = 'none';
    this.groupsListEl.style.display = 'block';
  }

  private buildGroupSection(sub: string, tabs: BrowserTab[], inst?: AffectedInstance): HTMLElement {
    const section = this.mk('div', 'tc-group-section');

    // Header
    const header = this.mk('div', 'tc-group-header');
    const chevron = this.mk('span', 'tc-chevron', '▼');
    const nameEl  = this.mk('span', 'tc-group-name', sub);

    let tagCls = 'tc-group-tag tc-tag-other';
    let tagText = 'Other';
    if (inst) {
      tagCls  = inst.isProd ? 'tc-group-tag tc-tag-prod' : 'tc-group-tag tc-tag-subprod';
      tagText = inst.isProd ? 'Prod ★' : 'Subprod';
    } else if (sub === 'hi') {
      tagCls = 'tc-group-tag tc-tag-hi'; tagText = 'HI Portal';
    } else if (sub.includes('docs')) {
      tagCls = 'tc-group-tag tc-tag-docs'; tagText = 'Docs';
    }
    const tagEl = this.mk('span', tagCls, tagText);

    header.appendChild(chevron);
    header.appendChild(nameEl);
    header.appendChild(tagEl);

    if (inst?.version) {
      header.appendChild(this.mk('span', 'tc-group-version', inst.version));
    }

    const countEl = this.mk('span', 'tc-group-count', `${tabs.length} tabs`);
    header.appendChild(countEl);

    const allSel = tabs.every(t => this.selectedUrls.has(t.url));
    const toggleEl = this.mk('span', 'tc-group-toggle', allSel ? 'Deselect all' : 'Select all');
    (toggleEl as HTMLElement).dataset.groupToggle = sub;
    header.appendChild(toggleEl);

    header.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).dataset.groupToggle) return;
      section.classList.toggle('tc-collapsed');
    });
    toggleEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleGroup(sub, tabs);
    });

    section.appendChild(header);

    // Tabs body
    const tabsDiv = this.mk('div', 'tc-tabs-div');

    // HOP row for any real SN instance (affected or not)
    if (isSNInstanceSubdomain(sub)) {
      const hopRow = this.mk('div', 'tc-hop-row');
      hopRow.appendChild(this.mk('span', 'tc-hop-lbl', '🔑 HOP first:'));
      const hopA = document.createElement('a');
      hopA.className = 'tc-hop-link';
      hopA.textContent = `hihop → ${sub}`;
      hopA.href = HOP_BASE_URL + sub;
      hopA.target = '_blank';
      hopA.rel = 'noopener noreferrer';
      hopRow.appendChild(hopA);
      tabsDiv.appendChild(hopRow);
    }

    for (const tab of tabs) {
      tabsDiv.appendChild(this.buildTabRow(tab));
    }
    section.appendChild(tabsDiv);
    return section;
  }

  private buildTabRow(tab: BrowserTab): HTMLElement {
    const on  = this.selectedUrls.has(tab.url);
    const row = this.mk('div', 'tc-tab-row' + (on ? '' : ' tc-deselected'));
    const chk = this.mk('div', 'tc-checkbox' + (on ? ' tc-checked' : ''), on ? '✓' : '');
    const info = this.mk('div', 'tc-tab-info');
    info.appendChild(this.mk('div', 'tc-tab-title', tab.title || tab.url));
    info.appendChild(this.mk('div', 'tc-tab-url',   tab.url));
    row.appendChild(chk);
    row.appendChild(info);
    if (tab.active) row.appendChild(this.mk('span', 'tc-active-dot'));

    this.tabRowMap.set(tab.url, { row, chk });

    row.addEventListener('click', () => {
      const nowOn = this.selectedUrls.has(tab.url);
      if (nowOn) this.selectedUrls.delete(tab.url); else this.selectedUrls.add(tab.url);
      const isOn = this.selectedUrls.has(tab.url);
      row.classList.toggle('tc-deselected', !isOn);
      chk.classList.toggle('tc-checked', isOn);
      chk.textContent = isOn ? '✓' : '';
      this.refreshGroupToggle(getSubdomain(tab.url) || new URL(tab.url).hostname);
      this.refreshFooter();
    });
    return row;
  }

  private toggleGroup(sub: string, tabs: BrowserTab[]): void {
    const allSel = tabs.every(t => this.selectedUrls.has(t.url));
    for (const t of tabs) {
      if (allSel) this.selectedUrls.delete(t.url); else this.selectedUrls.add(t.url);
      const isOn = this.selectedUrls.has(t.url);
      const els  = this.tabRowMap.get(t.url);
      if (els) {
        els.row.classList.toggle('tc-deselected', !isOn);
        els.chk.classList.toggle('tc-checked', isOn);
        els.chk.textContent = isOn ? '✓' : '';
      }
    }
    this.refreshGroupToggle(sub);
    this.refreshFooter();
  }

  private refreshGroupToggle(sub: string): void {
    const tabs = this.groupTabs(this.visibleTabs()).get(sub) ?? [];
    const allSel = tabs.length > 0 && tabs.every(t => this.selectedUrls.has(t.url));
    const togEl = this.groupsListEl?.querySelector<HTMLElement>(`[data-group-toggle="${sub}"]`);
    if (togEl) togEl.textContent = allSel ? 'Deselect all' : 'Select all';
  }

  private refreshFooter(): void {
    const visible = this.visibleTabs();
    const sel   = visible.filter(t => this.selectedUrls.has(t.url)).length;
    if (this.selSummaryEl) this.selSummaryEl.textContent = `${sel} of ${visible.length} selected`;
    if (this.insertBtnEl)  this.insertBtnEl.disabled = sel === 0;
  }

  private async handleInsert(): Promise<void> {
    const selected = this.visibleTabs().filter(t => this.selectedUrls.has(t.url));
    if (selected.length === 0) return;

    const id = 'tg_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    const now = Date.now();

    // Only persist SN-domain tabs to avoid storing unencrypted personal browsing data.
    // Non-SN tabs (Google Docs, Slack, etc.) are still shown in the work note markdown
    // but are excluded from the stored group used for reopen.
    const snTabs = selected.filter(t => isSNUrl(t.url));

    const group: TabGroup = {
      id,
      caseId: this.getCaseId(),
      instances: this.instances,
      tabs: snTabs.map(t => ({
        url: t.url,
        title: t.title || t.url,
        subdomain: getSubdomain(t.url) || new URL(t.url).hostname,
      })),
      capturedAt: now,
      expiresAt: now + TAB_GROUP_TTL_MS,
    };

    try {
      await saveTabGroup(group);
    } catch (err) {
      log.error('Failed to save tab group:', err);
    }

    // Build markdown using all selected tabs for display (including non-SN tabs like Slack/Docs).
    // The stored group only has SN tabs, so the reopen count reflects what actually reopens.
    const allSelectedEntries: TabEntry[] = selected.map(t => ({
      url: t.url,
      title: t.title || t.url,
      subdomain: getSubdomain(t.url) || new URL(t.url).hostname,
    }));
    this.onInsertContent(buildMarkdown(group, allSelectedEntries));
  }
}
