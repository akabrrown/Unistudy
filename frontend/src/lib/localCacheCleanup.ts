import { isLocalStudyStorageKey } from '../../../shared/lib/compliance';

export interface LocalPurgeSummary {
  clearedLocalStorageKeys: number;
  clearedIndexedDbs: string[];
  clearedCaches: number;
}

/**
 * Purges locally cached study data (localStorage study keys, Dexie IndexedDB vaults,
 * and Service Worker runtime caches) so sensitive notes/sessions are not left behind
 * on shared or campus library devices.
 */
export async function clearLocalStudyStorage(options?: {
  clearAuthCookies?: boolean;
}): Promise<LocalPurgeSummary> {
  let clearedLocalStorageKeys = 0;
  const clearedIndexedDbs: string[] = [];
  let clearedCaches = 0;

  if (typeof window === 'undefined') {
    return { clearedLocalStorageKeys, clearedIndexedDbs, clearedCaches };
  }

  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && isLocalStudyStorageKey(k)) {
        keysToRemove.push(k);
      }
    }
    for (const key of keysToRemove) {
      window.localStorage.removeItem(key);
      clearedLocalStorageKeys += 1;
    }
  } catch {
    // Ignore storage access errors in private browsing modes
  }

  if (typeof indexedDB !== 'undefined') {
    const dbNames = ['UniStudyDB', 'UniStudyChatDB'];
    await Promise.allSettled(
      dbNames.map(
        (name) =>
          new Promise<void>((resolve) => {
            try {
              const req = indexedDB.deleteDatabase(name);
              req.onsuccess = () => {
                clearedIndexedDbs.push(name);
                resolve();
              };
              req.onerror = () => resolve();
              req.onblocked = () => resolve();
            } catch {
              resolve();
            }
          })
      )
    );
  }

  if (typeof caches !== 'undefined') {
    try {
      const cacheNames = await caches.keys();
      await Promise.allSettled(cacheNames.map((name) => caches.delete(name)));
      clearedCaches = cacheNames.length;
    } catch {
      // Ignore cache storage errors
    }
  }

  if (options?.clearAuthCookies && typeof document !== 'undefined') {
    try {
      const cookies = document.cookie.split(';');
      for (const raw of cookies) {
        const eqIdx = raw.indexOf('=');
        const name = (eqIdx > -1 ? raw.slice(0, eqIdx) : raw).trim();
        if (name.startsWith('sb-')) {
          document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
        }
      }
    } catch {
      // Ignore cookie clearance errors
    }
  }

  return { clearedLocalStorageKeys, clearedIndexedDbs, clearedCaches };
}
