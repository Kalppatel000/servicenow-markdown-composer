/**
 * TypeScript interfaces and types for ServiceNow Markdown Composer
 */

import { EditorView } from '@codemirror/view';

// Composer State
export interface ComposerState {
  markdown: string;
  isOpen: boolean;
  targetField: HTMLElement | null;
  editorInstance: EditorView | null;
}

// Editor State
export interface EditorState {
  fieldId: string;
  content: string;
  timestamp: number;
}

// Case-level Draft (auto-saved per case with 12-hour TTL)
export interface CaseDraft {
  tableName: string;
  sysId: string;
  content: string;
  timestamp: number;
}

// Global Settings
export interface GlobalSettings {
  enabled: boolean;
  customSelectors: string[];
  theme: 'light' | 'dark' | 'auto';
  autoSave: boolean;
  closeAfterInsert: boolean;
  shortcuts: Record<string, string>;
  // Signature settings
  signatureEnabled: boolean;
  signatureText: string;
  // Template settings
  templates: Template[];
  // Spell check settings
  spellCheckEnabled: boolean;
  spellCheckPreload: boolean;
  // Toolbar mode settings
  escCopyEnabled: boolean;
  // Copy text to the clipboard as soon as it is selected with the mouse
  copyOnSelectEnabled: boolean;
  // Ask Claude prompt
  claudeFormatPrompt?: string;
  // System notifications for new assignments and changes on the user's cases.
  // Always read through resolveCaseAlertSettings() so keys added later get their defaults.
  caseAlerts: CaseAlertSettings;
}

// Case Alerts: which system notifications to show for the signed-in user's cases
export interface CaseAlertSettings {
  enabled: boolean;
  newAssignment: boolean;   // a case appears in the user's queue
  reopened: boolean;        // Solution Proposed -> back to an active state (customer did not accept)
  customerReply: boolean;   // the customer commented and is waiting on the engineer
  priorityChange: boolean;
  stateChange: boolean;     // any other state change, including a case being closed
  hideTitles: boolean;      // show only the case number, never the short description
}

// Template
export interface Template {
  id: string;
  name: string;
  content: string;
  variables: string[];  // Extracted from content: ['customer_name', 'case_number']
  useCount: number;     // For sorting by most-used
  createdAt: number;
  updatedAt: number;
}

// Template Variable (for processing)
export interface TemplateVariable {
  name: string;
  value: string;
}

// Toolbar Button
export interface ToolbarButton {
  id: string;
  label: string;
  icon: string;
  tooltip: string;
  action: 'wrap' | 'prefix' | 'list' | 'template' | 'block' | 'upload' | 'find' | 'dropdown';
  markdown: string;
  shortcuts?: string[];
  dropdown?: boolean;  // For dropdown-style buttons like Templates
}

// Keyboard Shortcut
export interface Shortcut {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
  action: () => void;
}

// Configuration Selectors
export interface SelectorConfig {
  COMMENT_FIELDS: string[];
  PAGE_INDICATORS: string[];
}

// Editor Configuration
export interface EditorConfig {
  DEBOUNCE_DELAY: number;
  MAX_CONTENT_LENGTH: number;
  PREVIEW_MAX_HEIGHT: number;
  AUTO_SAVE_INTERVAL: number;
}

// Keyboard Shortcuts Configuration
export interface KeyboardShortcutsConfig {
  [key: string]: {
    key: string;
    ctrl?: boolean;
    shift?: boolean;
    alt?: boolean;
    meta?: boolean;
  };
}

// Claude Chat Message
export interface ClaudeChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

// Claude Chat Request (sent over port to service worker)
export interface ClaudeChatRequest {
  type: 'CLAUDE_CHAT_REQUEST';
  messages: ClaudeChatMessage[];
  systemPrompt: string;
}

// Claude Stream Response (sent back over port from service worker)
export interface ClaudeStreamResponse {
  type: 'delta' | 'done' | 'error';
  text?: string;
  message?: string;
  usage?: { input_tokens: number; output_tokens: number };
}

// Browser Tab (lightweight subset returned by GET_ALL_TABS)
export interface BrowserTab {
  id: number;
  url: string;
  title: string;
  windowId: number;
  active: boolean;
}

// Affected ServiceNow instance (read from Case form DOM)
export interface AffectedInstance {
  name: string;    // e.g. "nestlebiz"
  type: string;    // e.g. "Shared-Prod", "Shared-Subprod"
  version: string; // e.g. "Yokohama P10HF2b"
  isProd: boolean;
}

// Single tab entry stored inside a TabGroup
export interface TabEntry {
  url: string;
  title: string;
  subdomain: string; // first hostname segment or full host for non-SN domains
}

// Tab Group — persisted in IndexedDB for the reopen-all feature (7-day TTL)
export interface TabGroup {
  id: string;
  caseId: string;
  instances: AffectedInstance[];
  tabs: TabEntry[];
  capturedAt: number;
  expiresAt: number;
}

// Message Types
export enum MessageType {
  SETTINGS_UPDATED = 'SETTINGS_UPDATED',
  ENABLE_EXTENSION = 'ENABLE_EXTENSION',
  DISABLE_EXTENSION = 'DISABLE_EXTENSION',
  UPLOAD_ATTACHMENT = 'UPLOAD_ATTACHMENT',
  TRACK_EVENT = 'TRACK_EVENT',
  FETCH_CASE_TASKS = 'FETCH_CASE_TASKS',
  FETCH_PARENT_CASE = 'FETCH_PARENT_CASE',
  COPY_ATTACHMENT_TO_TASK = 'COPY_ATTACHMENT_TO_TASK',
  GET_ALL_TABS = 'GET_ALL_TABS',
  OPEN_TABS = 'OPEN_TABS',
  // Service worker -> content script: reply with the page's CSRF token (X-UserToken)
  GET_CSRF_TOKEN = 'GET_CSRF_TOKEN',
  ERROR = 'ERROR'
}

// CaseTask returned from FETCH_CASE_TASKS
export interface CaseTaskInfo {
  sysId: string;
  number: string;
  shortDescription: string;
  state: string;
  active: boolean;  // false = closed/cancelled/resolved
  closed: boolean;  // true when active=false OR state contains closed keywords
}

// Parent Case returned from FETCH_PARENT_CASE
export interface ParentCaseInfo {
  caseSysId: string;
  number: string;
  shortDescription: string;
  state: string;
  active: boolean;
  closed: boolean;
}

// Message Interface
export interface Message {
  type: MessageType;
  payload?: any;
}

// Selection Info
export interface SelectionInfo {
  from: number;
  to: number;
  text: string;
}

// ServiceNow Context
export interface ServiceNowContext {
  tableName: string;
  sysId: string;
}

// Record Context Info (Context tab: description, STR, latest customer comment)
export interface RecordContextInfo {
  description: string;
  stepsToReproduce: string;
  stepsToReproduceAvailable: boolean; // false when the field doesn't exist on this table
  latestComment: string;
  latestCommentTimestamp: string;
}

// Contact CSAT (Context panel)
export interface CsatRow {
  surveyNumber: string; // asmtins_number — one per submitted survey, used to de-duplicate
  rawRating: string;    // metricres_string_value, e.g. "10 = Extremely Satisfied"
}

export interface CsatSummary {
  count: number;           // surveys with a readable 0–10 rating
  average: number | null;  // null when count is 0
}

// Mention API types
export interface MentionUser {
  sys_id: string;
  initials: string;
  name: string;
  avatar: string | null;
  email: string;
  username: string;
  lastname: string;
}

export interface MentionContext {
  tableName: string;
  sysId: string;
  csrfToken: string;
}

// ServiceNow Current User Info
export interface ServiceNowUserInfo {
  displayName: string;
  userName: string;
  firstName: string;
  lastName: string;
  email: string;
  title: string;
}

// Attachment Metadata
export interface AttachmentMetadata {
  sysId: string;
  fileName: string;
  contentType: string;
  size: number;
  tableName: string;
  tableSysId: string;
  uploadedAt?: number;
}

// KB Article (for KB auto-link feature)
export interface KBArticle {
  sys_id: string;
  number: string;          // e.g. "KB2943095"
  short_description: string;
  audience: string;        // u_kb_audience display value e.g. "Internal", "Customer", "Public"
}

// Serialized File (for message passing)
export interface SerializedFile {
  name: string;
  type: string;
  size: number;
  data: number[];
}

// Showdown Converter Type (from window object)
declare global {
  interface Window {
    showdown?: any;
    Prism?: any;
  }
}

export {};
