import type { StorageLike } from "./storage";

const IDB_NAME = "zsb_offline_store_v1";
const IDB_STORE = "kv";
const IDB_VERSION = 1;
const TRACKED_KEYS = [
  "zsb.standalone.db.v1",
  "zsb_import_reports_v1",
  "zsb_import_inbox_v1",
] as const;

// Keep localStorage clean once the payload exceeds ~2.4 MB UTF-16 so small configs
// (cloud sync settings, theme, OTA metadata) never hit WKWebView's 5 MB quota.
const LOCAL_STORAGE_MIRROR_CHAR_LIMIT = 1_200_000;

const cache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase | null> | null = null;
let hydrated = false;
let pendingWrite: Promise<void> = Promise.resolve();
let lastPersistError: Error | null = null;

function hasIndexedDb(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

function openDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function readIdb(key: string): Promise<string | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise<string | null>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdb(key: string, value: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function safeLocalStorageGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeLocalStorageSync(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    if (value.length <= LOCAL_STORAGE_MIRROR_CHAR_LIMIT) {
      window.localStorage.setItem(key, value);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // QuotaExceededError on localStorage is expected for large DBs; IndexedDB is the primary store.
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
}

export async function hydrateOfflineStorage(timeoutMs = 2500): Promise<void> {
  if (hydrated || typeof window === "undefined") {
    hydrated = true;
    return;
  }

  const task = (async () => {
    for (const key of TRACKED_KEYS) {
      const fromIdb = await readIdb(key);
      if (fromIdb !== null) {
        cache.set(key, fromIdb);
        continue;
      }
      const fromLs = safeLocalStorageGet(key);
      if (fromLs !== null) {
        cache.set(key, fromLs);
        // Migrate existing localStorage database into IndexedDB seamlessly.
        void writeIdb(key, fromLs).catch(() => {});
      }
    }
  })();

  await Promise.race([
    task.catch(() => {}),
    new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
  ]);
  hydrated = true;
}

export async function flushOfflineStorage(): Promise<void> {
  await pendingWrite;
  if (lastPersistError) {
    const err = lastPersistError;
    lastPersistError = null;
    throw err;
  }
}

export const idbBackedStorage: StorageLike = {
  getItem(key: string): string | null {
    if (cache.has(key)) {
      return cache.get(key) ?? null;
    }
    const fromLs = safeLocalStorageGet(key);
    if (fromLs !== null) {
      cache.set(key, fromLs);
    }
    return fromLs;
  },
  setItem(key: string, value: string): void {
    cache.set(key, value);
    if (hasIndexedDb()) {
      safeLocalStorageSync(key, value);
      pendingWrite = pendingWrite
        .catch(() => {})
        .then(() => writeIdb(key, value))
        .then(() => {
          lastPersistError = null;
        })
        .catch((err) => {
          lastPersistError = err instanceof Error ? err : new Error(String(err));
        });
      return;
    }
    // Fallback when IndexedDB is unavailable (e.g., restricted environments)
    if (typeof window !== "undefined") {
      window.localStorage.setItem(key, value);
    }
  },
};
