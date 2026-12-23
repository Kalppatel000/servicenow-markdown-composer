/**
 * Template Manager
 *
 * Handles template CRUD operations, storage, and variable processing
 */

import { Template, TemplateVariable } from '../shared/types';
import { STORAGE_KEYS, TEMPLATE_CONFIG } from '../shared/config';
import { createLogger } from '../shared/logger';

const log = createLogger('template-manager');

export class TemplateManager {
  private templates: Template[] = [];
  private isLoaded = false;

  /**
   * Load templates from chrome.storage.sync
   */
  async loadTemplates(): Promise<Template[]> {
    try {
      const result = await chrome.storage.sync.get(STORAGE_KEYS.TEMPLATES);
      this.templates = result[STORAGE_KEYS.TEMPLATES] || [];
      this.isLoaded = true;
      return this.templates;
    } catch (error) {
      log.error('Failed to load templates:', error);
      this.templates = [];
      this.isLoaded = true;
      return [];
    }
  }

  /**
   * Save templates to chrome.storage.sync
   */
  private async saveTemplates(): Promise<void> {
    try {
      await chrome.storage.sync.set({
        [STORAGE_KEYS.TEMPLATES]: this.templates
      });
    } catch (error) {
      log.error('Failed to save templates:', error);
      throw error;
    }
  }

  /**
   * Get all templates
   */
  getAll(): Template[] {
    return [...this.templates];
  }

  /**
   * Get template by ID
   */
  getById(id: string): Template | undefined {
    return this.templates.find(t => t.id === id);
  }

  /**
   * Get most used templates (sorted by useCount descending)
   */
  getMostUsed(limit: number = 5): Template[] {
    return [...this.templates]
      .sort((a, b) => b.useCount - a.useCount)
      .slice(0, limit);
  }

  /**
   * Create a new template
   */
  async createTemplate(name: string, content: string): Promise<Template> {
    // Check template limit
    if (this.templates.length >= TEMPLATE_CONFIG.MAX_TEMPLATES) {
      throw new Error(`Maximum ${TEMPLATE_CONFIG.MAX_TEMPLATES} templates allowed. Delete one to add more.`);
    }

    // Validate name
    const trimmedName = name.trim();
    if (!trimmedName) {
      throw new Error('Template name is required');
    }
    if (trimmedName.length > TEMPLATE_CONFIG.MAX_NAME_LENGTH) {
      throw new Error(`Template name must be ${TEMPLATE_CONFIG.MAX_NAME_LENGTH} characters or less`);
    }

    // Validate content
    const trimmedContent = content.trim();
    if (!trimmedContent) {
      throw new Error('Template content is required');
    }
    if (trimmedContent.length > TEMPLATE_CONFIG.MAX_CONTENT_LENGTH) {
      throw new Error(`Template content must be ${TEMPLATE_CONFIG.MAX_CONTENT_LENGTH} characters or less`);
    }

    const now = Date.now();
    const template: Template = {
      id: `tpl_${now}`,
      name: trimmedName,
      content: trimmedContent,
      variables: this.extractVariables(trimmedContent),
      useCount: 0,
      createdAt: now,
      updatedAt: now
    };

    this.templates.push(template);
    await this.saveTemplates();
    return template;
  }

  /**
   * Update an existing template
   */
  async updateTemplate(id: string, updates: Partial<Pick<Template, 'name' | 'content'>>): Promise<Template> {
    const index = this.templates.findIndex(t => t.id === id);
    if (index === -1) {
      throw new Error('Template not found');
    }

    const template = this.templates[index];
    const now = Date.now();

    if (updates.name !== undefined) {
      const trimmedName = updates.name.trim();
      if (!trimmedName) {
        throw new Error('Template name is required');
      }
      if (trimmedName.length > TEMPLATE_CONFIG.MAX_NAME_LENGTH) {
        throw new Error(`Template name must be ${TEMPLATE_CONFIG.MAX_NAME_LENGTH} characters or less`);
      }
      template.name = trimmedName;
    }

    if (updates.content !== undefined) {
      const trimmedContent = updates.content.trim();
      if (!trimmedContent) {
        throw new Error('Template content is required');
      }
      if (trimmedContent.length > TEMPLATE_CONFIG.MAX_CONTENT_LENGTH) {
        throw new Error(`Template content must be ${TEMPLATE_CONFIG.MAX_CONTENT_LENGTH} characters or less`);
      }
      template.content = trimmedContent;
      template.variables = this.extractVariables(trimmedContent);
    }

    template.updatedAt = now;
    this.templates[index] = template;
    await this.saveTemplates();
    return template;
  }

  /**
   * Delete a template
   */
  async deleteTemplate(id: string): Promise<void> {
    const index = this.templates.findIndex(t => t.id === id);
    if (index === -1) {
      throw new Error('Template not found');
    }

    this.templates.splice(index, 1);
    await this.saveTemplates();
  }

  /**
   * Increment use count for a template
   */
  async incrementUseCount(id: string): Promise<void> {
    const template = this.templates.find(t => t.id === id);
    if (template) {
      template.useCount++;
      await this.saveTemplates();
    }
  }

  /**
   * Extract variable names from template content
   * Supports: {{variable}} and {{variable|default}}
   */
  extractVariables(content: string): string[] {
    const regex = /\{\{([^}|]+)(?:\|[^}]*)?\}\}/g;
    const variables: string[] = [];
    let match;

    while ((match = regex.exec(content)) !== null) {
      const varName = match[1].trim();
      if (varName && !variables.includes(varName)) {
        variables.push(varName);
      }
    }

    return variables;
  }

  /**
   * Extract variable info including defaults
   */
  extractVariableInfo(content: string): Array<{ name: string; defaultValue: string }> {
    const regex = /\{\{([^}|]+)(?:\|([^}]*))?\}\}/g;
    const variables: Array<{ name: string; defaultValue: string }> = [];
    const seen = new Set<string>();
    let match;

    while ((match = regex.exec(content)) !== null) {
      const varName = match[1].trim();
      const defaultValue = match[2] ? match[2].trim() : '';

      if (varName && !seen.has(varName)) {
        seen.add(varName);
        variables.push({ name: varName, defaultValue });
      }
    }

    return variables;
  }

  /**
   * Process template by replacing variables with values
   */
  processTemplate(template: Template, values: TemplateVariable[]): string {
    let result = template.content;

    for (const { name, value } of values) {
      // Escape special regex characters in the variable name
      const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // Match {{name}} or {{name|default}}
      const regex = new RegExp(`\\{\\{${escapedName}(?:\\|[^}]*)?\\}\\}`, 'g');
      result = result.replace(regex, value);
    }

    // Handle any remaining variables with defaults (if value was empty)
    result = result.replace(/\{\{[^}|]+\|([^}]*)\}\}/g, '$1');

    // Remove any remaining variables without defaults (if value was empty)
    result = result.replace(/\{\{[^}]+\}\}/g, '');

    return result;
  }

  /**
   * Check if templates are loaded
   */
  isReady(): boolean {
    return this.isLoaded;
  }

  /**
   * Get template count
   */
  getCount(): number {
    return this.templates.length;
  }

  /**
   * Check if can add more templates
   */
  canAddMore(): boolean {
    return this.templates.length < TEMPLATE_CONFIG.MAX_TEMPLATES;
  }
}
