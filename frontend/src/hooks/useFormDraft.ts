'use client';

import { useCallback, useEffect, useRef } from 'react';

type DraftOptions<T extends Record<string, any>> = {
  key: string;
  data: T;
  setData: (next: T | ((prev: T) => T)) => void;
  enabled?: boolean;
  debounceMs?: number;
  ttlMs?: number;
  // fields to never persist (passwords, tokens, otp)
  exclude?: Array<keyof T>;
};

type StoredDraft<T> = { v: 1; savedAt: number; data: Partial<T> };

export function useFormDraft<T extends Record<string, any>>({
  key,
  data,
  setData,
  enabled = true,
  debounceMs = 300,
  ttlMs = 24 * 60 * 60 * 1000,
  exclude = [],
}: DraftOptions<T>) {
  const hydratedRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  const clearDraft = useCallback(() => {
    if (typeof window === 'undefined') return;
    try { localStorage.removeItem(key); } catch {}
  }, [key]);

  // Restore once on mount
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredDraft<T>;
        const expired = !parsed?.savedAt || Date.now() - parsed.savedAt > ttlMs;
        if (!expired && parsed?.data && typeof parsed.data === 'object') {
          setData((prev) => {
            const next = { ...prev };
            for (const [k, v] of Object.entries(parsed.data as Record<string, any>)) {
              if (exclude.includes(k as keyof T)) continue;
              if (v === undefined) continue;
              (next as any)[k] = v;
            }
            return next;
          });
        } else if (expired) {
          localStorage.removeItem(key);
        }
      }
    } catch {}
    finally {
      hydratedRef.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  // Persist on changes (debounced)
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    if (!hydratedRef.current) return;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      try {
        const safe: Partial<T> = {};
        for (const [k, v] of Object.entries(data || {})) {
          if (exclude.includes(k as keyof T)) continue;
          safe[k as keyof T] = v as any;
        }
        const payload: StoredDraft<T> = { v: 1, savedAt: Date.now(), data: safe };
        localStorage.setItem(key, JSON.stringify(payload));
      } catch {}
    }, debounceMs);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [data, enabled, key, debounceMs, exclude]);

  return { clearDraft, hydratedRef };
}

export function focusFirstInvalidFormField(form: HTMLFormElement | null | undefined) {
  if (!form) return;
  const firstInvalid = form.querySelector<HTMLElement>(
    '[aria-invalid="true"], :invalid, [data-invalid="true"]'
  );
  if (firstInvalid) {
    firstInvalid.focus?.();
    firstInvalid.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }
}
