import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

const PREFIX = 'smartseat_state_v1:';

function readStored<T>(storageKey: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (raw === null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * React state backed by sessionStorage so unfinished forms, filters, and
 * parsed upload previews survive navigation between workspace modules AND
 * accidental page reloads. Cleared only on explicit submit/reset/discard.
 */
export function usePersistentState<T>(
  key: string,
  initialValue: T | (() => T)
): [T, Dispatch<SetStateAction<T>>, () => void] {
  const storageKey = `${PREFIX}${key}`;

  const [state, setState] = useState<T>(() => {
    const fallback =
      typeof initialValue === 'function' ? (initialValue as () => T)() : initialValue;
    return readStored(storageKey, fallback);
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // Ignore quota errors (e.g. very large files); in-memory state still works
    }
  }, [storageKey, state]);

  const reset = useCallback(() => {
    const fallback =
      typeof initialValue === 'function' ? (initialValue as () => T)() : initialValue;
    setState(fallback);
    try {
      sessionStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
  }, [storageKey, initialValue]);

  return [state, setState, reset];
}

export function clearPersistentKey(key: string): void {
  try {
    sessionStorage.removeItem(`${PREFIX}${key}`);
  } catch {
    // ignore
  }
}

const SCROLL_PREFIX = 'smartseat_scroll_v1:';

/**
 * Preserves and restores window scroll position per route without ever
 * resetting form state or triggering page reloads.
 */
export function useScrollRestoration(routeKey: string): void {
  useEffect(() => {
    const key = `${SCROLL_PREFIX}${routeKey}`;
    try {
      const saved = sessionStorage.getItem(key);
      if (saved !== null) {
        const y = Number(saved);
        if (Number.isFinite(y) && y >= 0) {
          requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'auto' }));
        }
      }
    } catch {
      // ignore
    }

    let timer: number | undefined;
    const onScroll = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        try {
          sessionStorage.setItem(key, String(window.scrollY));
        } catch {
          // ignore
        }
      }, 120);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (timer !== undefined) window.clearTimeout(timer);
      try {
        sessionStorage.setItem(key, String(window.scrollY));
      } catch {
        // ignore
      }
    };
  }, [routeKey]);
}
