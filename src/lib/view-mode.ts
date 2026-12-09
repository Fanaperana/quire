// Pages the user put in View mode, remembered on this device. Every other page opens in Edit mode.
// Only page ids are stored (no titles or text), in localStorage.
import { useCallback, useSyncExternalStore } from 'react';

const KEY = 'quire.view-only';
const listeners = new Set<() => void>();

function read(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

let cache = read();

function write(ids: string[]) {
  cache = ids;
  localStorage.setItem(KEY, JSON.stringify(ids));
  listeners.forEach((l) => l());
}

/** `[viewOnly, set]` for one page. */
export function useViewOnly(pageId: string): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => cache.includes(pageId),
  );
  const set = useCallback(
    (next: boolean) => {
      const rest = cache.filter((id) => id !== pageId);
      write(next ? [...rest, pageId] : rest);
    },
    [pageId],
  );
  return [on, set];
}
