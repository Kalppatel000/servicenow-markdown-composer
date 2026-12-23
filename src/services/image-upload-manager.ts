/**
 * Image Upload Manager
 *
 * Orchestrates image upload to ServiceNow via background script
 */

import { AttachmentMetadata, SerializedFile, MessageType } from '../shared/types';
import { ServiceNowContextDetector } from '../content/servicenow-context';
import { createLogger } from '../shared/logger';
import { UPLOAD_CONFIG } from '../shared/config';

const log = createLogger('image-upload-manager');

export class ImageUploadManager {
  /**
   * Upload file to ServiceNow and return attachment metadata
   */
  async upload(
    file: File,
    tableName: string,
    tableSysId: string
  ): Promise<AttachmentMetadata> {
    // Store as an inline image (see UPLOAD_CONFIG.INLINE_IMAGE_TABLE_PREFIX), not a listed attachment.
    const prefix = UPLOAD_CONFIG.INLINE_IMAGE_TABLE_PREFIX;
    const uploadTable = prefix && !tableName.startsWith(prefix) ? prefix + tableName : tableName;
    log.debug('Uploading file:', file.name, 'to table:', uploadTable);

    // Get CSRF token (optional - some instances work without it)
    const csrfToken = ServiceNowContextDetector.getCsrfToken();
    if (csrfToken) {
      log.debug('Using CSRF token for upload');
    } else {
      log.warn('CSRF token not found, attempting upload with session cookies only');
    }

    // Serialize file for message passing
    const serializedFile = await this.serializeFile(file);

    // Send to background script for upload
    const response = await chrome.runtime.sendMessage({
      type: MessageType.UPLOAD_ATTACHMENT,
      payload: {
        file: serializedFile,
        tableName: uploadTable,
        tableSysId,
        csrfToken
      }
    });

    if (response.error) {
      log.error('Upload error:', response.error);
      throw new Error(response.error);
    }

    // Extract metadata from response
    const result = response.data.result;
    const metadata: AttachmentMetadata = {
      sysId: result.sys_id,
      fileName: result.file_name,
      contentType: result.content_type,
      size: result.size_bytes,
      tableName: result.table_name,
      tableSysId: result.table_sys_id,
      uploadedAt: Date.now()
    };

    log.debug('Upload successful, metadata:', metadata);

    return metadata;
  }

  /**
   * Serialize file to transfer via message passing
   */
  private async serializeFile(file: File): Promise<SerializedFile> {
    const buffer = await file.arrayBuffer();
    return {
      name: file.name,
      type: file.type,
      size: file.size,
      data: Array.from(new Uint8Array(buffer))
    };
  }
}
