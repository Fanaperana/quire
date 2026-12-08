import { Command } from 'cmdk';
import { CalendarDays, Hash, History, Tag, Database, FilePlus2, Home, ListTodo, Lock, NotebookPen, Plus, Settings, Sparkles, Star, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from '@/components/error-boundary';
import { PageTree } from '@/components/page-tree';
import { PeekDrawer } from '@/components/peek-drawer';
import { CommandPalette, NavItem, NavSection, Sidebar, WorkspaceHeader, paletteGroupClass, paletteItemClass, type PaletteCommand } from '@/components/shell';
import { Tip, tagTone, toneText } from '@/components/ui';
import { useAllTags } from '@/components/tag-editor';
import { api, type Hit, type VaultInfo } from '@/lib/api';
import { PageIcon } from '@/lib/icons';
import { AppProvider, useApp } from '@/lib/store';
import { modKey, plural } from '@/lib/utils';
import { CalendarScreen } from '@/pages/calendar';
import { HomeScreen } from '@/pages/home';
import { LockScreen } from '@/pages/lock';
import { PageScreen } from '@/pages/page';
import { SettingsScreen } from '@/pages/settings';
import { TasksScreen, useTasks } from '@/pages/tasks';
import { TagsScreen } from '@/pages/tags';
import { TrashScreen } from '@/pages/trash';

export function App() {
  const [info, setInfo] = useState<VaultInfo | null | undefined>(undefined);
  useEffect(() => {
    void api.lockState().then(
      (s) => setInfo(s.unlocked ? s.info : null),
      () => setInfo(null),
    );
  }, []);
  const onLocked = useCallback(() => setInfo(null), []);
  if (info === undefined) return null;
  if (!info) return <LockScreen onOpen={setInfo} />;
  return (
    <AppProvider key={info.id} info={info} onLocked={onLocked}>
      <Shell />
    </AppProvider>
  );
}

function Main() {
  const { route, go } = useApp();
  const key = JSON.stringify(route);
  return (
    <ErrorBoundary resetKey={key} onHome={() => go({ name: 'home' })}>
      {route.name === 'home' && <HomeScreen />}
      {route.name === 'page' && <PageScreen id={route.id} />}
      {route.name === 'tasks' && <TasksScreen />}
      {route.name === 'calendar' && <CalendarScreen />}
      {route.name === 'trash' && <TrashScreen />}
      {route.name === 'settings' && <SettingsScreen tab={route.tab} />}
      {route.name === 'activity' && <SettingsScreen tab="activity" />}
      {route.name === 'tags' && <TagsScreen selected={route.tags} />}
    </ErrorBoundary>
  );
}

function Shell() {
  const { info, tree, route, go, back, newPage, lock, refresh } = useApp();
  const [palette, setPalette] = useState(false);
  const tasks = useTasks();
  const tags = useAllTags();
  const open = (tasks ?? []).filter((t) => !t.done).length;
  const favorites = tree.filter((p) => p.favorite);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void newPage(null);
      } else if (mod && e.key.toLowerCase() === 'l' && e.shiftKey) {
        e.preventDefault();
        lock();
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        back();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newPage, lock, back]);

  const commands: PaletteCommand[] = [
    { id: 'new-page', keywords: 'new page create note document', label: 'New page', icon: FilePlus2, run: () => void newPage(null) },
    { id: 'new-db', keywords: 'new database project table board kanban', label: 'New database', icon: Database, run: () => void newPage(null, 'database', 'Projects') },
    { id: 'home', keywords: 'home dashboard', label: 'Go to Home', icon: Home, run: () => go({ name: 'home' }) },
    { id: 'tasks', keywords: 'tasks todo checklist due', label: 'Go to Tasks', icon: ListTodo, run: () => go({ name: 'tasks' }) },
    { id: 'calendar', keywords: 'calendar month schedule dates', label: 'Go to Calendar', icon: CalendarDays, run: () => go({ name: 'calendar' }) },
    {
      id: 'example',
      keywords: 'example sample template demo workflow',
      label: 'Add the example workspace',
      icon: Sparkles,
      run: () =>
        void api.seedExample().then(
          (id) => (refresh(), go({ name: 'page', id })),
          () => {},
        ),
    },
    { id: 'trash', keywords: 'trash deleted restore', label: 'Go to Trash', icon: Trash2, run: () => go({ name: 'trash' }) },
    { id: 'settings', keywords: 'settings passphrase theme preferences', label: 'Settings', icon: Settings, run: () => go({ name: 'settings' }) },
    { id: 'tags', keywords: 'tags labels filter group #', label: 'Go to Tags', icon: Tag, run: () => go({ name: 'tags', tags: [] }) },
    { id: 'activity', keywords: 'activity log history audit changes', label: 'Go to Activity', icon: History, run: () => go({ name: 'activity' }) },
    { id: 'lock', keywords: 'lock close vault', label: 'Lock the vault', icon: Lock, run: lock },
  ];

  return (
    <div className="flex h-full">
      <Sidebar
        header={
          <WorkspaceHeader
            name={info.name}
            detail={`${plural(info.pages, 'page')} · encrypted`}
            icon={NotebookPen}
            menu={[
              { label: 'Settings', icon: Settings, onSelect: () => go({ name: 'settings' }) },
              { label: `Lock (${modKey}+Shift+L)`, icon: Lock, onSelect: lock },
            ]}
          />
        }
        onSearch={() => setPalette(true)}
        nav={
          <div className="mt-px space-y-px">
            <NavItem icon={<Home />} label="Home" active={route.name === 'home'} onClick={() => go({ name: 'home' })} />
            <NavItem icon={<ListTodo />} label="Tasks" count={open} active={route.name === 'tasks'} onClick={() => go({ name: 'tasks' })} />
            <NavItem icon={<CalendarDays />} label="Calendar" active={route.name === 'calendar'} onClick={() => go({ name: 'calendar' })} />
            <NavItem icon={<Settings />} label="Settings" active={route.name === 'settings' || route.name === 'activity'} onClick={() => go({ name: 'settings' })} />
          </div>
        }
        sections={
          <>
            {favorites.length > 0 && (
              <div className="mt-4">
                <div className="flex h-6 items-center gap-1 px-2 text-[11.5px] font-medium text-faint">Favorites</div>
                <div className="mt-0.5 space-y-px">
                  {favorites.map((p) => (
                    <NavItem key={p.id} icon={<PageIcon icon={p.icon} kind={p.kind} />} label={p.title || 'Untitled'} active={route.name === 'page' && route.id === p.id} onClick={() => go({ name: 'page', id: p.id })} trailing={<Star className="size-3 fill-amber text-amber" />} />
                  ))}
                </div>
              </div>
            )}
            <div className="mt-4">
              <div className="group flex h-6 items-center gap-1 pl-2 pr-1 text-[11.5px] font-medium text-faint">
                <span className="flex-1">Pages</span>
                <Tip label="New database">
                  <button aria-label="New database" onClick={() => void newPage(null, 'database', 'Projects')} className="flex size-5 items-center justify-center rounded opacity-0 hover:bg-hover hover:text-foreground group-hover:opacity-100 focus:opacity-100">
                    <Database className="size-3.5" />
                  </button>
                </Tip>
                <Tip label={`New page (${modKey}+N)`}>
                  <button aria-label="New page" onClick={() => void newPage(null)} className="flex size-5 items-center justify-center rounded hover:bg-hover hover:text-foreground">
                    <Plus className="size-3.5" />
                  </button>
                </Tip>
              </div>
              <div className="mt-0.5">
                <PageTree />
              </div>
            </div>
            {tags.length > 0 && (
              <NavSection title="Tags">
                {tags.slice(0, 8).map((t) => (
                  <NavItem
                    key={t.name}
                    icon={<Hash className={toneText[tagTone(t.name)]} />}
                    label={t.name}
                    count={t.pages}
                    active={route.name === 'tags' && route.tags.length === 1 && route.tags[0] === t.name}
                    onClick={() => go({ name: 'tags', tags: [t.name] })}
                  />
                ))}
                <NavItem icon={<Tag />} label={tags.length > 8 ? `All ${tags.length} tags` : 'All tags'} active={route.name === 'tags' && route.tags.length !== 1} onClick={() => go({ name: 'tags', tags: [] })} />
              </NavSection>
            )}
          </>
        }
        footer={
          <>
            <button onClick={() => void newPage(null)} className="flex h-7 flex-1 items-center gap-2 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-hover hover:text-foreground">
              <Plus className="size-4" /> New page
            </button>
            <Tip label="Trash">
              <button aria-label="Trash" onClick={() => go({ name: 'trash' })} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground">
                <Trash2 className="size-3.5" />
              </button>
            </Tip>
          </>
        }
      />
      <main className="min-w-0 flex-1 bg-background">
        <Main />
      </main>
      <PeekDrawer />
      <CommandPalette open={palette} setOpen={setPalette} commands={commands} results={(q) => <SearchResults q={q} close={() => setPalette(false)} />} />
    </div>
  );
}

function SearchResults({ q, close }: { q: string; close(): void }) {
  const { go } = useApp();
  const [hits, setHits] = useState<Hit[]>([]);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      if (!q.trim()) {
        void api.recent(6).then((r) => live && setHits(r.map((page) => ({ page, snippet: '', score: 0 }))), () => {});
        return;
      }
      void api.search(q, 12).then((h) => live && setHits(h), () => {});
    }, 80);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  if (!hits.length) return null;
  return (
    <Command.Group heading={q.trim() ? 'Pages' : 'Recent'} className={paletteGroupClass}>
      {hits.map((h) => (
        <Command.Item
          key={h.page.id}
          value={`page-${h.page.id}`}
          onSelect={() => {
            close();
            go({ name: 'page', id: h.page.id });
          }}
          className={`${paletteItemClass} !h-auto min-h-8 py-1`}
        >
          <PageIcon icon={h.page.icon} kind={h.page.kind} />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{h.page.title || 'Untitled'}</span>
            {h.snippet && <span className="block truncate text-[11.5px] text-faint">{h.snippet}</span>}
          </span>
        </Command.Item>
      ))}
    </Command.Group>
  );
}
