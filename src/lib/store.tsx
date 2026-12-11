// App state: the open vault, the page tree, the route, and a `version` that bumps after every
// change so screens refetch. Events from Rust (lock, sync) update it live.
import { listen } from '@tauri-apps/api/event';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, type Change, type PageKind, type PageSummary, type VaultInfo } from './api';
import { message } from './utils';
import { useToast } from './toast';

export type Route = { name: 'home' } | { name: 'page'; id: string; /** An attachment to open, and words to find in it. */ file?: string; find?: string } | { name: 'tasks' } | { name: 'calendar' } | { name: 'files' } | { name: 'trash' } | { name: 'settings'; tab?: 'vault' | 'backup' | 'security' | 'appearance' | 'agents' | 'activity' | 'about' } | { name: 'activity' } | { name: 'tags'; tags: string[] };

interface AppCtx {
  info: VaultInfo;
  tree: PageSummary[];
  byId: Map<string, PageSummary>;
  route: Route;
  go(r: Route): void;
  back(): void;
  /** The page shown in the side peek (Notion-style drawer), if any. */
  peek: string | null;
  openPeek(id: string): void;
  /** The file shown in the same drawer (one at a time: a page or a file). */
  peekFile: string | null;
  openFilePeek(id: string): void;
  closePeek(): void;
  canBack: boolean;
  version: number;
  refresh(): void;
  /** Apply a change, refresh, and toast an error. Returns the result or undefined on error. */
  change(c: Change, ok?: string): Promise<{ id?: string; purged?: number } | null | undefined>;
  newPage(parent: string | null, kind?: PageKind, title?: string): Promise<string | undefined>;
  syncing: boolean;
  lock(): void;
}

const Ctx = createContext<AppCtx | null>(null);

export function useApp() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useApp outside AppProvider');
  return c;
}

export function AppProvider({ info: initial, onLocked, children }: { info: VaultInfo; onLocked(): void; children: ReactNode }) {
  const toast = useToast();
  const [info, setInfo] = useState(initial);
  const [tree, setTree] = useState<PageSummary[]>([]);
  const [route, setRoute] = useState<Route>({ name: 'home' });
  const [peek, setPeek] = useState<string | null>(null);
  const [peekFile, setPeekFile] = useState<string | null>(null);
  const routeRef = useRef(route);
  routeRef.current = route;
  // The page already open full-page is not peeked too (two editors on one page).
  const openPeek = useCallback((id: string) => {
    const r = routeRef.current;
    setPeekFile(null);
    setPeek(r.name === 'page' && r.id === id ? null : id);
  }, []);
  const openFilePeek = useCallback((id: string) => {
    setPeek(null);
    setPeekFile(id);
  }, []);
  const closePeek = useCallback(() => {
    setPeek(null);
    setPeekFile(null);
  }, []);
  const history = useRef<Route[]>([]);
  const [canBack, setCanBack] = useState(false);
  const [version, setVersion] = useState(0);
  const [syncing, setSyncing] = useState(false);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let live = true;
    void api.tree().then((t) => live && setTree(t), () => {});
    void api.info().then((i) => live && setInfo(i), () => {});
    return () => {
      live = false;
    };
  }, [version]);

  useEffect(() => {
    const offs = [
      listen('locked', () => onLocked()),
      listen('vault-changed', () => refresh()),
      listen<boolean>('sync-state', (e) => setSyncing(e.payload)),
      listen<string>('backup-failed', (e) => toast(`The automatic backup failed: ${e.payload}`, 'error')),
    ];
    return () => offs.forEach((p) => void p.then((f) => f()));
  }, [onLocked, refresh, toast]);

  // Input keeps auto-lock away; at most one call every 20 s.
  useEffect(() => {
    let last = 0;
    const onInput = () => {
      const now = Date.now();
      if (now - last > 20_000) {
        last = now;
        void api.touch();
      }
    };
    window.addEventListener('keydown', onInput);
    window.addEventListener('pointerdown', onInput);
    return () => {
      window.removeEventListener('keydown', onInput);
      window.removeEventListener('pointerdown', onInput);
    };
  }, []);

  const go = useCallback((r: Route) => {
    // A full-page move closes the peek, unless it opens the very page that was peeked.
    setPeek(null);
    setPeekFile(null);
    setRoute((cur) => {
      if (JSON.stringify(cur) !== JSON.stringify(r)) {
        history.current.push(cur);
        if (history.current.length > 50) history.current.shift();
        setCanBack(true);
      }
      return r;
    });
  }, []);

  const back = useCallback(() => {
    const prev = history.current.pop();
    setCanBack(history.current.length > 0);
    if (prev) setRoute(prev);
  }, []);

  const change = useCallback(
    async (c: Change, ok?: string) => {
      try {
        const r = await api.apply(c);
        refresh();
        if (ok) toast(ok);
        return r;
      } catch (e) {
        toast(message(e), 'error');
        return undefined;
      }
    },
    [refresh, toast],
  );

  const newPage = useCallback(
    async (parent: string | null, kind: PageKind = 'page', title = '') => {
      const r = await change({ op: 'create_page', parent, kind, title });
      if (r?.id) go({ name: 'page', id: r.id });
      return r?.id;
    },
    [change, go],
  );

  const lock = useCallback(() => {
    void api.lock().then(onLocked);
  }, [onLocked]);

  const byId = useMemo(() => new Map(tree.map((p) => [p.id, p])), [tree]);

  const value = useMemo<AppCtx>(
    () => ({ info, tree, byId, route, go, back, canBack, peek, openPeek, peekFile, openFilePeek, closePeek, version, refresh, change, newPage, syncing, lock }),
    [info, tree, byId, route, go, back, canBack, peek, openPeek, peekFile, openFilePeek, closePeek, version, refresh, change, newPage, syncing, lock],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
