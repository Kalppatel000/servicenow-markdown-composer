/**
 * IndexedDB Wrapper
 *
 * Provides typed async helpers for IndexedDB operations. Used for storing
 * sensitive data (encryption keys, drafts, custom dictionary) instead of
 * chrome.storage.local so that CryptoKey objects can be stored as
 * non-extractable browser-managed keys.
 */

const DB_NAME = 'sncomposer';
const DB_VERSION = 2;

/** Object store names */
export const IDB_STORES = {
  KEYS: 'keys',
  DRAFTS: 'drafts',
  CASE_DRAFTS: 'caseDrafts',
  ATTACHMENTS: 'attachments',
  DICTIONARY: 'dictionary',
  TAB_GROUPS: 'tabGroups'
} as const;

let dbInstance: IDBDatabase | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbInstance) return Promise.resolve(dbInstance);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of Object.values(IDB_STORES)) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name);
        }
      }
    };

    request.onsuccess = () => {
      dbInstance = request.result;
      // Reset cached instance if the database is closed unexpectedly
      dbInstance.onclose = () => { dbInstance = null; };
      resolve(dbInstance);
    };

    request.onerror = () => reject(request.error);
  });
}

function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDB().then(db => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    const req = fn(store);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

/** Get a value by key from an object store */
export function idbGet<T>(storeName: string, key: string): Promise<T | undefined> {
  return withStore<T | undefined>(storeName, 'readonly', store => store.get(key));
}

/** Set a value by key in an object store */
export function idbSet(storeName: string, key: string, value: any): Promise<IDBValidKey> {
  return withStore<IDBValidKey>(storeName, 'readwrite', store => store.put(value, key));
}

/** Delete a key from an object store */
export function idbDelete(storeName: string, key: string): Promise<undefined> {
  return withStore<undefined>(storeName, 'readwrite', store => store.delete(key));
}

/** Clear all entries from an object store */
export function idbClear(storeName: string): Promise<undefined> {
  return withStore<undefined>(storeName, 'readwrite', store => store.clear());
}

/** Get all key-value pairs from an object store */
export function idbGetAll<T>(storeName: string): Promise<{ key: string; value: T }[]> {
  return openDB().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const entries: { key: string; value: T }[] = [];

    const cursorReq = store.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        entries.push({ key: String(cursor.key), value: cursor.value as T });
        cursor.continue();
      } else {
        resolve(entries);
      }
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  }));
}
