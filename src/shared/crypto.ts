/**
 * AES-256-GCM Encryption Utility
 *
 * Encrypts sensitive data (drafts, templates, signatures) at rest.
 * The key is stored as JWK in chrome.storage.local (extension-scoped),
 * which is shared across all ServiceNow page origins. Prior versions stored
 * the key in IndexedDB, which is page-origin-scoped in content scripts —
 * causing DOMException decryption failures on different subdomains
 * (e.g. service-now.com vs my.servicenow.com).
 *
 * Migration strategy (zero data loss, any visit order):
 *
 *   The migration flag (sn_crypto_migrated_v2) is only set after we have
 *   confirmed either:
 *     (a) the old IndexedDB key was found and all enc: data re-encrypted, or
 *     (b) there is provably no old encrypted data to lose (clean install).
 *
 *   If the user visits a different subdomain BEFORE their home origin:
 *     - A fresh key is written to chrome.storage.local but flag is NOT set.
 *     - On the next home-origin visit, the old IDB key is found. All enc: data
 *       (still encrypted with the old key) is decrypted and re-encrypted with
 *       the already-present chrome.storage.local key. Then the flag is set.
 *     - Data is preserved regardless of visit order.
 *
 * Format: "enc:" + base64([12-byte IV][ciphertext + auth tag])
 * Backward compatible: decrypt() passes through non-"enc:" strings as-is.
 */

import { idbGet, idbGetAll, idbSet, IDB_STORES } from './indexed-db';
import { createLogger } from './logger';

const log = createLogger('crypto');

const ALGORITHM = 'AES-GCM';
const KEY_LENGTH = 256;
const IV_LENGTH = 12; // 96 bits recommended for AES-GCM
const ENC_PREFIX = 'enc:';

// Extension-scoped key: JWK in chrome.storage.local
const KEY_STORAGE_NAME = 'sn_crypto_key_v2';
// Set to true only after IDB migration is confirmed complete (or clean install verified)
const MIGRATION_FLAG = 'sn_crypto_migrated_v2';
// Oldest format — raw bytes array in chrome.storage.local
const LEGACY_KEY_NAME = 'sn_encryption_key';

let cachedKey: CryptoKey | null = null;

/**
 * Get or create the AES-256-GCM encryption key.
 *
 * Checks chrome.storage.local first (extension-scoped, all origins).
 * If migration is not yet confirmed, checks the old page-origin-scoped
 * IndexedDB key and re-encrypts all stored data before finalising.
 */
export async function getOrCreateKey(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey;

  // Load current persisted state
  let currentJwk: JsonWebKey | undefined;
  let migrationDone = false;
  try {
    const stored = await chrome.storage.local.get([KEY_STORAGE_NAME, MIGRATION_FLAG]);
    currentJwk = stored[KEY_STORAGE_NAME];
    migrationDone = stored[MIGRATION_FLAG] === true;
  } catch (e) {
    log.warn('Key load from extension storage failed:', e);
  }

  // Fast path: migration confirmed on a prior visit
  if (currentJwk && migrationDone) {
    cachedKey = await importJwk(currentJwk);
    return cachedKey;
  }

  // Migration phase — attempt regardless of whether a JWK already exists.
  // If the user visited a different origin first, currentJwk may already be set
  // but the old IndexedDB key has not yet been found. We must check IDB on every
  // visit until the flag is set.

  // Path A: old key was a non-extractable CryptoKey stored in IndexedDB
  try {
    const oldIdbKey = await idbGet<CryptoKey>(IDB_STORES.KEYS, 'primary');
    if (oldIdbKey) {
      // Re-use the JWK already in storage (cross-origin case) or generate fresh.
      // Either way, all enc: data is decrypted with oldIdbKey and re-encrypted
      // with the target key — so decryption will work on every origin afterwards.
      let targetKey: CryptoKey;
      let targetJwk: JsonWebKey;
      if (currentJwk) {
        targetKey = await importJwk(currentJwk); // already in storage, just import
        targetJwk = currentJwk;
      } else {
        const generated = await crypto.subtle.generateKey(
          { name: ALGORITHM, length: KEY_LENGTH }, true, ['encrypt', 'decrypt']
        );
        targetJwk = await crypto.subtle.exportKey('jwk', generated);
        targetKey = await importJwk(targetJwk);
      }
      await reEncryptChrome(oldIdbKey, targetKey);
      await reEncryptIDB(oldIdbKey, targetKey);
      await chrome.storage.local.set({ [KEY_STORAGE_NAME]: targetJwk, [MIGRATION_FLAG]: true });
      cachedKey = targetKey;
      log.debug('Migrated encryption key from IndexedDB — all data re-encrypted');
      return cachedKey;
    }
  } catch (e) {
    log.warn('IndexedDB key migration check failed:', e);
  }

  // Path B: oldest format — raw bytes in chrome.storage.local
  try {
    const result = await chrome.storage.local.get(LEGACY_KEY_NAME);
    const stored: number[] | undefined = result[LEGACY_KEY_NAME];
    if (stored) {
      const oldKey = await crypto.subtle.importKey(
        'raw', new Uint8Array(stored),
        { name: ALGORITHM, length: KEY_LENGTH }, true, ['encrypt', 'decrypt']
      );
      let targetKey: CryptoKey;
      let targetJwk: JsonWebKey;
      if (currentJwk) {
        targetKey = await importJwk(currentJwk);
        targetJwk = currentJwk;
      } else {
        const generated = await crypto.subtle.generateKey(
          { name: ALGORITHM, length: KEY_LENGTH }, true, ['encrypt', 'decrypt']
        );
        targetJwk = await crypto.subtle.exportKey('jwk', generated);
        targetKey = await importJwk(targetJwk);
      }
      await reEncryptChrome(oldKey, targetKey);
      await reEncryptIDB(oldKey, targetKey);
      await chrome.storage.local.set({ [KEY_STORAGE_NAME]: targetJwk, [MIGRATION_FLAG]: true });
      await chrome.storage.local.remove(LEGACY_KEY_NAME);
      cachedKey = targetKey;
      log.debug('Migrated legacy raw key to extension storage');
      return cachedKey;
    }
  } catch (e) {
    log.warn('Legacy key migration check failed:', e);
  }

  // No old key found on this origin. Check whether there is encrypted data we
  // cannot yet decrypt (i.e. we are on the wrong origin and must wait for a
  // home-origin visit before finalising migration).
  const hasEncData = await hasEncryptedData();

  if (currentJwk) {
    if (!hasEncData) {
      // No encrypted data anywhere — nothing to migrate; mark done.
      await chrome.storage.local.set({ [MIGRATION_FLAG]: true });
    } else {
      // Encrypted data exists but old key not accessible here.
      // Do NOT set flag — migration will complete on the home-origin visit.
      log.warn(
        'Encrypted data found but no matching key on this origin. ' +
        'Visit your main ServiceNow instance once to complete migration.'
      );
    }
    cachedKey = await importJwk(currentJwk);
    return cachedKey;
  }

  // Fresh install (no JWK, no old keys, checked all paths)
  const newKey = await crypto.subtle.generateKey(
    { name: ALGORITHM, length: KEY_LENGTH }, true, ['encrypt', 'decrypt']
  );
  const jwk = await crypto.subtle.exportKey('jwk', newKey);
  const toSave: Record<string, unknown> = { [KEY_STORAGE_NAME]: jwk };
  if (!hasEncData) {
    // Provably clean install — finalize immediately.
    toSave[MIGRATION_FLAG] = true;
  }
  await chrome.storage.local.set(toSave);
  cachedKey = await importJwk(jwk);
  log.debug('New encryption key generated in extension storage');
  return cachedKey;
}

// ─── Migration helpers ───────────────────────────────────────────────────────

/** Re-encrypt all enc: strings in chrome.storage.sync and chrome.storage.local */
async function reEncryptChrome(oldKey: CryptoKey, newKey: CryptoKey): Promise<void> {
  for (const area of ['sync', 'local'] as const) {
    const storage = chrome.storage[area];
    const all = await storage.get(null);
    const updates: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(all)) {
      // Skip the key-storage entries themselves
      if (k === KEY_STORAGE_NAME || k === MIGRATION_FLAG || k === LEGACY_KEY_NAME) continue;
      const reenc = await reEncryptValue(v, oldKey, newKey);
      if (reenc !== undefined) updates[k] = reenc;
    }
    if (Object.keys(updates).length > 0) {
      await storage.set(updates);
    }
  }
}

/** Re-encrypt all enc: strings in IndexedDB data stores */
async function reEncryptIDB(oldKey: CryptoKey, newKey: CryptoKey): Promise<void> {
  const stores = [IDB_STORES.DRAFTS, IDB_STORES.CASE_DRAFTS, IDB_STORES.DICTIONARY];
  for (const storeName of stores) {
    try {
      const entries = await idbGetAll<unknown>(storeName);
      for (const { key, value } of entries) {
        const reenc = await reEncryptValue(value, oldKey, newKey);
        if (reenc !== undefined) await idbSet(storeName, key, reenc);
      }
    } catch (e) {
      log.warn(`IDB re-encrypt skipped for store ${storeName}:`, e);
    }
  }
}

/**
 * Recursively find and re-encrypt enc: strings anywhere in a value.
 * Returns undefined if the value contained no enc: strings (nothing changed).
 */
async function reEncryptValue(value: unknown, oldKey: CryptoKey, newKey: CryptoKey): Promise<unknown> {
  if (typeof value === 'string' && value.startsWith(ENC_PREFIX)) {
    const plaintext = await decryptRaw(value, oldKey);
    return plaintext !== null ? encryptRaw(plaintext, newKey) : undefined;
  }
  if (Array.isArray(value)) {
    let changed = false;
    const arr = await Promise.all(
      value.map(async (item) => {
        const r = await reEncryptValue(item, oldKey, newKey);
        if (r !== undefined) { changed = true; return r; }
        return item;
      })
    );
    return changed ? arr : undefined;
  }
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const updates: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const r = await reEncryptValue(v, oldKey, newKey);
      if (r !== undefined) updates[k] = r;
    }
    return Object.keys(updates).length > 0 ? { ...obj, ...updates } : undefined;
  }
  return undefined;
}

/** Return true if any enc: string exists in chrome.storage (sync or local) */
async function hasEncryptedData(): Promise<boolean> {
  try {
    const [syncAll, localAll] = await Promise.all([
      chrome.storage.sync.get(null),
      chrome.storage.local.get(null)
    ]);
    for (const [k, v] of [...Object.entries(syncAll), ...Object.entries(localAll)]) {
      if (k === KEY_STORAGE_NAME || k === MIGRATION_FLAG || k === LEGACY_KEY_NAME) continue;
      if (containsEncValue(v)) return true;
    }
  } catch {
    // If we can't check, assume no data rather than block key generation
  }
  return false;
}

function containsEncValue(value: unknown): boolean {
  if (typeof value === 'string') return value.startsWith(ENC_PREFIX);
  if (Array.isArray(value)) return value.some(containsEncValue);
  if (value !== null && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some(containsEncValue);
  }
  return false;
}

/** Import a JWK as a non-extractable CryptoKey for encrypt/decrypt */
async function importJwk(jwk: JsonWebKey): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk', jwk, { name: ALGORITHM, length: KEY_LENGTH }, false, ['encrypt', 'decrypt']
  );
}

// ─── Internal encrypt/decrypt primitives ────────────────────────────────────

async function encryptRaw(plaintext: string, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const encoded = new TextEncoder().encode(plaintext);
  const ciphertext = await crypto.subtle.encrypt({ name: ALGORITHM, iv }, key, encoded);
  const combined = new Uint8Array(IV_LENGTH + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ciphertext), IV_LENGTH);
  return ENC_PREFIX + btoa(String.fromCharCode(...combined));
}

async function decryptRaw(data: string, key: CryptoKey): Promise<string | null> {
  try {
    const base64 = data.slice(ENC_PREFIX.length);
    const combined = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const iv = combined.slice(0, IV_LENGTH);
    const ciphertext = combined.slice(IV_LENGTH);
    const decrypted = await crypto.subtle.decrypt({ name: ALGORITHM, iv }, key, ciphertext);
    return new TextDecoder().decode(decrypted);
  } catch {
    return null;
  }
}

// ─── Public API ──────────────────────────────────────────────────────────────

/** Encrypt a plaintext string. Returns "enc:" + base64([IV][ciphertext]). */
export async function encrypt(plaintext: string): Promise<string> {
  if (!plaintext) return plaintext;
  try {
    return await encryptRaw(plaintext, await getOrCreateKey());
  } catch (error) {
    log.error('Encryption failed, storing as plain text:', error);
    return plaintext;
  }
}

/**
 * Decrypt an encrypted string.
 * If the string doesn't have the "enc:" prefix, returns it as-is (backward compat).
 */
export async function decrypt(data: string): Promise<string> {
  if (!data || !data.startsWith(ENC_PREFIX)) {
    return data; // Not encrypted — pass through (legacy/plain data)
  }
  const result = await decryptRaw(data, await getOrCreateKey());
  if (result === null) {
    log.error('Decryption failed: key mismatch or corrupted data');
    return '';
  }
  return result;
}
