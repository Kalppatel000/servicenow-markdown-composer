/**
 * Attachment Resolver
 *
 * Resolves attachment references to ServiceNow URLs for preview and insertion
 */

import { AttachmentMetadata } from '../shared/types';

export class AttachmentResolver {
  private attachments: Map<string, AttachmentMetadata> = new Map();
  private instanceUrl: string;

  constructor(instanceUrl: string) {
    this.instanceUrl = instanceUrl;
  }

  /**
   * Add attachment metadata to resolver
   */
  addAttachment(metadata: AttachmentMetadata): void {
    this.attachments.set(metadata.sysId, metadata);
  }

  /**
   * Resolve attachment sys_id to ServiceNow URL
   */
  resolve(sysId: string): string {
    const attachment = this.attachments.get(sysId);
    if (attachment) {
      return `${this.instanceUrl}/sys_attachment.do?sys_id=${sysId}`;
    }
    // Fallback if attachment metadata not found
    return `attachment:${sysId}`;
  }

  /**
   * Clear all attachments from resolver
   */
  clear(): void {
    this.attachments.clear();
  }

  /**
   * Get all stored attachments
   */
  getAllAttachments(): AttachmentMetadata[] {
    return Array.from(this.attachments.values());
  }
}
