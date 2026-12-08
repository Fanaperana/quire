// Every task in the vault: checklist items from any page and database rows with a status and a
// date. Grouped by when they are due.
import { CheckCircle2, ListTodo } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { plainText } from '@/components/editor/links';
import { PageFrame } from '@/components/shell';
import { Button, Empty, Input, Pill, SectionLabel, TagPill } from '@/components/ui';
import { api, type Task } from '@/lib/api';
import { useApp } from '@/lib/store';
import { useToast } from '@/lib/toast';
import { cn, day, message } from '@/lib/utils';

export const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const PRIO_TONE = { high: 'red', medium: 'amber', low: 'gray' } as const;

/** Task text without its `@date`, `!priority` and `#tags`. */
export function taskLabel(text: string) {
  if (!text.trim()) return '';
  return plainText(text.replace(/(^|\s)(@\d{4}-\d{2}-\d{2}|![a-z123]+|#[\p{L}\p{N}_/-]+)/gu, ' ')).replace(/\s+/g, ' ').trim() || text;
}

export function useTasks() {
  const { version } = useApp();
  const [tasks, setTasks] = useState<Task[] | null>(null);
  useEffect(() => {
    let live = true;
    void api.tasks().then((t) => live && setTasks(t), () => live && setTasks([]));
    return () => {
      live = false;
    };
  }, [version]);
  return tasks;
}

export function TaskRow({ t, showPage = true }: { t: Task; showPage?: boolean }) {
  const { change, openPeek } = useApp();
  const toast = useToast();
  const today = todayIso();
  const toggle = async () => {
    if (t.line === null) {
      // A database row: open it to change its status.
      openPeek(t.page);
      return;
    }
    try {
      await change({ op: 'set_task', page: t.page, line: t.line, done: !t.done });
    } catch (e) {
      toast(message(e), 'error');
    }
  };
  return (
    <div className="group flex h-8 items-center gap-2 rounded-md px-2 text-[13px] hover:bg-hover">
      <button
        role="checkbox"
        aria-checked={t.done}
        aria-label={t.done ? 'Mark as not done' : 'Mark as done'}
        title={t.line === null ? 'Open the row to change its status' : undefined}
        onClick={() => void toggle()}
        className={cn('flex size-4 shrink-0 items-center justify-center rounded-[3px] border-[1.5px]', t.done ? 'border-signal bg-signal text-white' : 'border-muted-foreground hover:border-signal', t.line === null && 'rounded-full')}
      >
        {t.done && <span className="text-[10px] leading-none">✓</span>}
      </button>
      <button onClick={() => openPeek(t.page)} className={cn('min-w-0 flex-1 truncate text-left', t.done && 'text-faint line-through')} title={t.text}>
        {taskLabel(t.text) || 'Untitled'}
      </button>
      {t.tags.slice(0, 2).map((x) => (
        <TagPill key={x} tag={x} />
      ))}
      {t.priority && <Pill tone={PRIO_TONE[t.priority]}>{t.priority}</Pill>}
      {t.due && <span className={cn('w-24 shrink-0 text-right text-[12px] tabular-nums', !t.done && t.due < today ? 'text-red' : t.due === today ? 'text-amber' : 'text-muted-foreground')}>{t.due === today ? 'Today' : day(t.due)}</span>}
      {showPage && <span className="w-40 shrink-0 truncate text-right text-[12px] text-faint">{t.page_title || 'Untitled'}</span>}
    </div>
  );
}

type Filter = 'open' | 'all' | 'done';

export function TasksScreen() {
  const tasks = useTasks();
  const [filter, setFilter] = useState<Filter>('open');
  const [q, setQ] = useState('');
  const today = todayIso();
  const week = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toISOString().slice(0, 10);
  }, []);

  const groups = useMemo(() => {
    const words = q.trim().toLowerCase();
    const list = (tasks ?? []).filter((t) => (filter === 'all' ? true : filter === 'done' ? t.done : !t.done) && (!words || `${t.text} ${t.page_title}`.toLowerCase().includes(words)));
    if (filter === 'done') return [{ label: 'Done', items: list }];
    return [
      { label: 'Overdue', items: list.filter((t) => !t.done && t.due && t.due < today) },
      { label: 'Today', items: list.filter((t) => t.due === today) },
      { label: 'Next 7 days', items: list.filter((t) => t.due && t.due > today && t.due <= week) },
      { label: 'Later', items: list.filter((t) => t.due && t.due > week) },
      { label: 'No date', items: list.filter((t) => !t.due) },
      { label: 'Done earlier', items: list.filter((t) => t.done && t.due && t.due < today) },
    ].filter((g) => g.items.length);
  }, [tasks, filter, q, today, week]);

  const open = (tasks ?? []).filter((t) => !t.done).length;

  return (
    <PageFrame
      title="Tasks"
      actions={
        <>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter tasks…" className="h-7 w-52" aria-label="Filter tasks" />
          {(['open', 'all', 'done'] as Filter[]).map((f) => (
            <Button key={f} size="sm" variant={filter === f ? 'subtle' : 'ghost'} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === 'open' ? `Open ${open}` : f === 'all' ? 'All' : 'Done'}
            </Button>
          ))}
        </>
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {tasks === null ? (
          <div className="text-[13px] text-faint">Loading…</div>
        ) : groups.length === 0 ? (
          filter === 'open' && !q ? (
            <Empty icon={CheckCircle2} title="Nothing open">
              Write <code className="rounded bg-code px-1 font-mono text-[12px]">- [ ] something @2026-12-31</code> on any page and it shows up here.
            </Empty>
          ) : (
            <Empty icon={ListTodo} title="No tasks match">
              Try another filter.
            </Empty>
          )
        ) : (
          <div className="mx-auto max-w-[900px] space-y-4">
            {groups.map((g) => (
              <section key={g.label}>
                <SectionLabel right={<span className="tabular-nums">{g.items.length}</span>}>
                  <span className={cn(g.label === 'Overdue' && 'text-red', g.label === 'Today' && 'text-amber')}>{g.label}</span>
                </SectionLabel>
                <div className="space-y-px">
                  {g.items.map((t) => (
                    <TaskRow key={`${t.page}:${t.line ?? 'row'}`} t={t} />
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </PageFrame>
  );
}
