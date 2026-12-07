import { createClient } from '@/lib/supabase/client';
import { db } from '@/lib/db';

export type WorkspaceScope =
  | 'math_solver'
  | 'math_graph'
  | 'math_evaluator'
  | 'past_papers_filters'
  | 'courses_filters'
  | 'exam_areas_filters'
  | 'exam_areas_mastery'
  | 'youtube_filters';

interface StoredRecord<T> {
  state: T;
  updatedAt: number;
}

const ramCache = new Map<string, StoredRecord<unknown>>();
const pendingSyncTimers = new Map<WorkspaceScope, number>();
const dirtyScopes = new Set<WorkspaceScope>();
let cachedUserId: string | null = null;
let onlineListenerBound = false;

function storageKey(userId: string, scope: WorkspaceScope): string {
  return `${userId}:${scope}`;
}

function lsKey(userId: string, scope: WorkspaceScope): string {
  return `unistudy_ws_v1_${userId}_${scope}`;
}

export async function resolveWorkspaceUserId(): Promise<string> {
  if (cachedUserId) return cachedUserId;
  if (typeof window === 'undefined') return 'local';

  try {
    const remembered = window.localStorage.getItem('unistudy_last_uid');
    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id || remembered || 'local';
    if (session?.user?.id) {
      cachedUserId = session.user.id;
      try {
        window.localStorage.setItem('unistudy_last_uid', session.user.id);
      } catch {}
    }
    return uid;
  } catch {
    return 'local';
  }
}

export function getSyncLocalWorkspaceState<T>(scope: WorkspaceScope, userIdHint?: string): StoredRecord<T> | null {
  if (typeof window === 'undefined') return null;
  const uid = userIdHint || cachedUserId || window.localStorage.getItem('unistudy_last_uid') || 'local';
  const key = storageKey(uid, scope);

  const inRam = ramCache.get(key) as StoredRecord<T> | undefined;
  if (inRam) return inRam;

  try {
    const raw = window.localStorage.getItem(lsKey(uid, scope));
    if (raw) {
      const parsed = JSON.parse(raw) as StoredRecord<T>;
      if (parsed && typeof parsed === 'object' && 'state' in parsed) {
        ramCache.set(key, parsed);
        return parsed;
      }
    }
  } catch {}
  return null;
}

async function readLocalRecord<T>(userId: string, scope: WorkspaceScope): Promise<StoredRecord<T> | null> {
  const syncHit = getSyncLocalWorkspaceState<T>(scope, userId);
  if (syncHit) return syncHit;

  if (typeof window === 'undefined') return null;
  const key = storageKey(userId, scope);

  try {
    const row = await db.workspace_states.get(key);
    if (row && row.state !== undefined) {
      const rec: StoredRecord<T> = {
        state: row.state as T,
        updatedAt: row.updatedAt || Date.now(),
      };
      ramCache.set(key, rec);
      return rec;
    }
  } catch {}

  return null;
}

async function writeLocalRecord<T>(userId: string, scope: WorkspaceScope, record: StoredRecord<T>, dirty = false): Promise<void> {
  if (typeof window === 'undefined') return;
  const key = storageKey(userId, scope);
  ramCache.set(key, record);

  try {
    window.localStorage.setItem(lsKey(userId, scope), JSON.stringify(record));
  } catch {}

  try {
    await db.workspace_states.put({
      storageKey: key,
      userId,
      scope,
      state: record.state,
      updatedAt: record.updatedAt,
      dirty,
    });
  } catch {}
}

async function pushCloudState<T>(scope: WorkspaceScope, record: StoredRecord<T>): Promise<void> {
  if (typeof window === 'undefined' || !window.navigator.onLine) {
    dirtyScopes.add(scope);
    return;
  }

  try {
    const res = await fetch('/api/workspace-state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scope,
        state: record.state,
        updatedAt: record.updatedAt,
      }),
    });
    if (res.ok) {
      dirtyScopes.delete(scope);
    } else if (res.status >= 500) {
      dirtyScopes.add(scope);
    }
  } catch {
    dirtyScopes.add(scope);
  }
}

function ensureOnlineFlushBound(): void {
  if (typeof window === 'undefined' || onlineListenerBound) return;
  onlineListenerBound = true;
  window.addEventListener('online', () => {
    const pending = Array.from(dirtyScopes);
    for (const scope of pending) {
      void (async () => {
        const uid = await resolveWorkspaceUserId();
        const local = await readLocalRecord<Record<string, unknown>>(uid, scope);
        if (local) {
          await pushCloudState(scope, local);
        }
      })();
    }
  });
}

export async function hydrateWorkspaceState<T extends Record<string, unknown>>(options: {
  scope: WorkspaceScope;
  merge?: (local: T | null, remote: T | null, localUpdatedAt: number, remoteUpdatedAt: number) => T;
}): Promise<{ state: T | null; userId: string }> {
  const { scope, merge } = options;
  ensureOnlineFlushBound();

  const userId = await resolveWorkspaceUserId();
  let localRec = await readLocalRecord<T>(userId, scope);

  if (typeof window !== 'undefined' && window.navigator.onLine) {
    try {
      const res = await fetch(`/api/workspace-state?scope=${encodeURIComponent(scope)}`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const json = await res.json();
        const remoteState = (json?.state && typeof json.state === 'object' ? json.state : null) as T | null;
        const remoteUpdatedAt = typeof json?.updatedAt === 'number' ? json.updatedAt : 0;

        if (remoteState) {
          const localUpdatedAt = localRec?.updatedAt || 0;
          const merged = merge
            ? merge(localRec?.state ?? null, remoteState, localUpdatedAt, remoteUpdatedAt)
            : remoteUpdatedAt >= localUpdatedAt
              ? remoteState
              : (localRec?.state ?? remoteState);

          const nextRec: StoredRecord<T> = {
            state: merged,
            updatedAt: Math.max(localUpdatedAt, remoteUpdatedAt, Date.now()),
          };
          await writeLocalRecord(userId, scope, nextRec, false);
          return { state: merged, userId };
        }
      }
    } catch {
      // Offline or transient API error — local cache stands
    }
  }

  // If no user-scoped record existed yet, check 'local' bucket (saved before userId resolved)
  if (!localRec && userId !== 'local') {
    localRec = await readLocalRecord<T>('local', scope);
    if (localRec) {
      await writeLocalRecord(userId, scope, localRec, true);
      void pushCloudState(scope, localRec);
    }
  }

  return { state: localRec?.state ?? null, userId };
}

export async function saveWorkspaceState<T extends Record<string, unknown>>(
  scope: WorkspaceScope,
  state: T,
  options?: { immediate?: boolean; debounceMs?: number }
): Promise<void> {
  ensureOnlineFlushBound();
  const userId = await resolveWorkspaceUserId();
  const record: StoredRecord<T> = {
    state,
    updatedAt: Date.now(),
  };

  await writeLocalRecord(userId, scope, record, true);

  if (typeof window === 'undefined') return;
  const existingTimer = pendingSyncTimers.get(scope);
  if (existingTimer) {
    window.clearTimeout(existingTimer);
    pendingSyncTimers.delete(scope);
  }

  if (options?.immediate) {
    await pushCloudState(scope, record);
    return;
  }

  const delay = options?.debounceMs ?? 700;
  const timerId = window.setTimeout(() => {
    pendingSyncTimers.delete(scope);
    void pushCloudState(scope, record);
  }, delay);
  pendingSyncTimers.set(scope, timerId);
}
