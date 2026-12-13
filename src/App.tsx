import { ArchiveRestore, Bot, CalendarDays, Download, Hash, History, Tag, Database, FilePlus2, Files, Home, ListTodo, Lock, NotebookPen, Plus, Settings, Sparkles, Star, Trash2 } from 'lucide-react';
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useState } from 'react';
import { AgentPanel } from '@/components/agent-panel';
import { ErrorBoundary } from '@/components/error-boundary';
import { PageTree } from '@/components/page-tree';
import { PeekDrawer } from '@/components/peek-drawer';
import { SearchResults } from '@/components/search-results';
import { CommandPalette, NavItem, NavSection, Sidebar, WorkspaceHeader, type PaletteCommand } from '@/components/shell';
import { Tip, tagTone, toneText } from '@/components/ui';
import { useAllTags } from '@/components/tag-editor';
import { api, indexPdfText, type VaultInfo } from '@/lib/api';
import { PageIcon } from '@/lib/icons';
import { AppProvider, useApp } from '@/lib/store';
import { useToast } from '@/lib/toast';
import { checkOnStart, useUpdates } from '@/lib/updates';
import { modKey, plural } from '@/lib/utils';
import { CalendarScreen } from '@/pages/calendar';
import { HomeScreen } from '@/pages/home';
import { LockScreen } from '@/pages/lock';
import { PageScreen } from '@/pages/page';
import { SettingsScreen } from '@/pages/settings';
import { TasksScreen, useOpenTaskCount } from '@/pages/tasks';
import { TagsScreen } from '@/pages/tags';
import { FilesScreen } from '@/pages/files';
import { TrashScreen } from '@/pages/trash';

/** A small button in the sidebar when an update is available or ready. */
function UpdateNotice() {
  const u = useUpdates();
  const { go } = useApp();
  if (u.phase !== 'available' && u.phase !== 'ready') return null;
  return (
    <Tip label={u.phase === 'ready' ? `Quire ${u.version} is ready: restart to update` : `Quire ${u.version} is available`}>
      <button aria-label="Update available" onClick={() => go({ name: 'settings', tab: 'about' })} className="flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] font-medium text-signal hover:bg-hover">
        <Download className="size-3.5" /> Update
      </button>
    </Tip>
  );
}

export function App() {
  const [info, setInfo] = useState<VaultInfo | null | undefined>(undefined);
  useEffect(() => {
    void api.lockState().then(
      (s) => setInfo(s.unlocked ? s.info : null),
      () => setInfo(null),
    );
  }, []);
  const onLocked = useCallback(() => setInfo(null), []);
  // Opened without the passphrase (Unlock with Windows: at start, after Windows unlocks, or
  // for an agent): show the vault.
  useEffect(() => {
    const off = listen<VaultInfo>('unlocked', (e) => setInfo(e.payload));
    return () => void off.then((f) => f());
  }, []);
  useEffect(() => void checkOnStart(), []);
  // The splash in index.html covers the start; fade it out once the first real screen is drawn.
  const ready = info !== undefined;
  useEffect(() => {
    if (!ready) return;
    const splash = document.getElementById('splash');
    if (!splash) return;
    splash.classList.add('done');
    const t = setTimeout(() => splash.remove(), 200);
    return () => clearTimeout(t);
  }, [ready]);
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
      {route.name === 'page' && <PageScreen id={route.id} file={route.file} find={route.find} />}
      {route.name === 'tasks' && <TasksScreen />}
      {route.name === 'calendar' && <CalendarScreen />}
      {route.name === 'files' && <FilesScreen />}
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
  const [agent, setAgent] = useState(false);
  const open = useOpenTaskCount();
  const tags = useAllTags();
  const favorites = tree.filter((p) => p.favorite);
  // Records that did not open (damaged, or written by a newer Quire) must not go unnoticed.
  const toast = useToast();
  const warned = info?.warnings.length ?? 0;
  useEffect(() => {
    if (warned > 0) toast(`${plural(warned, 'record')} in this vault could not be opened. Your other pages are fine. See Settings → Vault, and update Quire if it says a newer version made them.`, 'error');
  }, [warned, toast]);

  // PDFs added before text search existed, or by an agent, get their text after an unlock.
  useEffect(() => {
    const t = window.setTimeout(indexPdfText, 3000);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        void newPage(null);
      } else if (mod && e.key.toLowerCase() === 'l' && e.shiftKey) {
        e.preventDefault();
        lock();
      } else if (mod && !e.shiftKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setAgent((a) => !a);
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
    { id: 'agent', keywords: 'agent ask ai chat claude ollama assistant', label: 'Ask the agent', icon: Bot, run: () => setAgent(true) },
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
    { id: 'files', keywords: 'files attachments images pdf uploads', label: 'Go to Files', icon: Files, run: () => go({ name: 'files' }) },
    { id: 'trash', keywords: 'trash deleted restore', label: 'Go to Trash', icon: Trash2, run: () => go({ name: 'trash' }) },
    { id: 'settings', keywords: 'settings passphrase theme preferences', label: 'Settings', icon: Settings, run: () => go({ name: 'settings' }) },
    { id: 'tags', keywords: 'tags labels filter group #', label: 'Go to Tags', icon: Tag, run: () => go({ name: 'tags', tags: [] }) },
    { id: 'backup', keywords: 'backup export markdown csv restore copy', label: 'Go to Backup and export', icon: ArchiveRestore, run: () => go({ name: 'settings', tab: 'backup' }) },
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
            <NavItem icon={<Files />} label="Files" active={route.name === 'files'} onClick={() => go({ name: 'files' })} />
            <NavItem icon={<Bot />} label="Agent" active={agent} onClick={() => setAgent((a) => !a)} trailing={<span className="text-[11px] text-faint">{modKey}+J</span>} />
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
            <UpdateNotice />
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
      <AgentPanel open={agent} onClose={() => setAgent(false)} />
      <CommandPalette open={palette} setOpen={setPalette} commands={commands} results={(q, setQ) => <SearchResults q={q} setQ={setQ} close={() => setPalette(false)} />} />
    </div>
  );
}

