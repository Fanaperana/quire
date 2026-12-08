// Home: what needs doing, what changed, and quick ways to start.
import { AlarmClock, CalendarCheck, Database, FilePlus2, FileText, ListTodo, Sparkles, Star } from 'lucide-react';
import { PageContextMenu } from '@/components/page-menu';
import { useEffect, useState } from 'react';
import { PageFrame, Stat } from '@/components/shell';
import { Button, Empty, SectionLabel } from '@/components/ui';
import { api, type PageSummary } from '@/lib/api';
import { PageIcon } from '@/lib/icons';
import { useApp } from '@/lib/store';
import { relative } from '@/lib/utils';
import { TaskRow, todayIso, useTasks } from './tasks';

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

export function HomeScreen() {
  const { info, tree, version, go, newPage, refresh } = useApp();
  const tasks = useTasks();
  const [recent, setRecent] = useState<PageSummary[]>([]);
  useEffect(() => {
    void api.recent(10).then(setRecent, () => {});
  }, [version]);

  const today = todayIso();
  const open = (tasks ?? []).filter((t) => !t.done);
  const overdue = open.filter((t) => t.due && t.due < today);
  const dueToday = open.filter((t) => t.due === today);
  const focus = [...overdue, ...dueToday, ...open.filter((t) => t.due && t.due > today)].slice(0, 8);
  const favorites = tree.filter((p) => p.favorite);

  return (
    <PageFrame
      title={info.name}
      actions={
        <>
          {!tree.some((p) => p.title.startsWith('Example:')) && (
            <Button variant="ghost" size="sm" onClick={() => void api.seedExample().then((id) => (refresh(), go({ name: 'page', id })))}>
              <Sparkles /> Add example
            </Button>
          )}
          <Button size="sm" onClick={() => void newPage(null, 'database', 'Projects')}>
            <Database /> New database
          </Button>
          <Button variant="primary" size="sm" onClick={() => void newPage(null)}>
            <FilePlus2 /> New page
          </Button>
        </>
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[980px] space-y-6 px-6 py-6">
          <h2 className="font-heading text-[22px] font-bold">{greeting()}</h2>
          <div className="grid grid-cols-4 gap-2">
            <Stat icon={AlarmClock} label="Overdue" value={overdue.length} tone="text-red" onClick={() => go({ name: 'tasks' })} />
            <Stat icon={CalendarCheck} label="Due today" value={dueToday.length} tone="text-amber" onClick={() => go({ name: 'tasks' })} />
            <Stat icon={ListTodo} label="Open tasks" value={open.length} tone="text-blue" onClick={() => go({ name: 'tasks' })} />
            <Stat icon={FileText} label="Pages" value={info.pages} tone="text-signal" onClick={() => go({ name: 'home' })} />
          </div>
          <div className="grid grid-cols-[1.3fr_1fr] gap-6">
            <section>
              <SectionLabel right={<button className="hover:text-foreground" onClick={() => go({ name: 'tasks' })}>All tasks</button>}>Up next</SectionLabel>
              {tasks === null ? (
                <div className="h-20 text-[13px] text-faint">Loading…</div>
              ) : focus.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-[13px] text-muted-foreground">No dated tasks. Add <code className="font-mono text-[12px]">@2026-12-31</code> to a checklist item.</div>
              ) : (
                <div className="space-y-px">
                  {focus.map((t) => (
                    <TaskRow key={`${t.page}:${t.line ?? 'row'}`} t={t} showPage={false} />
                  ))}
                </div>
              )}
            </section>
            <section>
              <SectionLabel>Recently edited</SectionLabel>
              {recent.length === 0 ? (
                <Empty icon={FileText} title="No pages yet">
                  Create a page to start.
                </Empty>
              ) : (
                <div className="space-y-px">
                  {recent.map((p) => (
                    <PageContextMenu key={p.id} page={p}>
                    <button onClick={() => go({ name: 'page', id: p.id })} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-hover">
                      <PageIcon icon={p.icon} kind={p.kind} className="size-4" />
                      <span className="min-w-0 flex-1 truncate">{p.title || 'Untitled'}</span>
                      <span className="shrink-0 text-[11.5px] text-faint">{relative(p.updated_at)}</span>
                    </button>
                    </PageContextMenu>
                  ))}
                </div>
              )}
            </section>
          </div>
          {favorites.length > 0 && (
            <section>
              <SectionLabel>Favorites</SectionLabel>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2">
                {favorites.map((p) => (
                  <PageContextMenu key={p.id} page={p}>
                  <button onClick={() => go({ name: 'page', id: p.id })} className="flex h-16 flex-col justify-between rounded-lg border border-border bg-card p-2.5 text-left hover:bg-hover">
                    <PageIcon icon={p.icon} kind={p.kind} className="size-4" />
                    <span className="flex items-center gap-1 truncate text-[13px] font-medium">
                      {p.title || 'Untitled'}
                      <Star className="size-3 shrink-0 fill-amber text-amber" />
                    </span>
                  </button>
                  </PageContextMenu>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </PageFrame>
  );
}
