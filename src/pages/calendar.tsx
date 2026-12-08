// Calendar: every dated task in the vault (checklist items and database rows) on a month grid.
// Drag one to another day to reschedule it; "+" on a day adds a task to the Inbox page.
import { CheckSquare, Database } from 'lucide-react';
import { useMemo, useState } from 'react';
import { MonthCalendar, type CalItem } from '@/components/month-calendar';
import { PageFrame } from '@/components/shell';
import { Button, Switch } from '@/components/ui';
import { api, type Task } from '@/lib/api';
import { useApp } from '@/lib/store';
import { useToast } from '@/lib/toast';
import { message } from '@/lib/utils';
import { TaskContextMenu, taskLabel, useTasks } from './tasks';

const key = (t: Task) => `${t.page}:${t.line ?? 'row'}`;

const PRIO: Record<string, string> = { high: 'bg-red-soft text-red', medium: 'bg-amber-soft text-amber', low: 'bg-gray-soft text-muted-foreground' };

export function CalendarScreen() {
  const { change, go, tree, refresh, openPeek } = useApp();
  const toast = useToast();
  const tasks = useTasks();
  const [showDone, setShowDone] = useState(false);

  const byKey = useMemo(() => new Map((tasks ?? []).map((t) => [key(t), t])), [tasks]);
  const items: CalItem[] = useMemo(
    () =>
      (tasks ?? [])
        .filter((t) => t.due && (showDone || !t.done))
        .map((t) => ({
          id: key(t),
          date: t.due!,
          title: taskLabel(t.text),
          done: t.done,
          tone: t.line === null ? 'bg-blue-soft text-blue' : PRIO[t.priority ?? ''] ?? 'bg-hover text-foreground',
          icon: t.line === null ? <Database className="size-3 shrink-0" /> : <CheckSquare className="size-3 shrink-0 opacity-70" />,
        })),
    [tasks, showDone],
  );

  const move = (it: CalItem, date: string) => {
    const t = byKey.get(it.id);
    if (!t) return;
    if (t.line !== null) void change({ op: 'set_task_due', page: t.page, line: t.line, due: date, text: t.text }, `Moved to ${date}`);
    else if (t.date_prop) void change({ op: 'update_page', id: t.page, patch: { props: { [t.date_prop]: date } } }, `Moved to ${date}`);
  };

  /** Add a task on a day to the Inbox page (made on first use). */
  const add = async (date: string) => {
    try {
      const inbox = tree.find((p) => !p.parent && p.title === 'Inbox');
      let id = inbox?.id;
      if (!id) {
        const r = await api.apply({ op: 'create_page', parent: null, title: 'Inbox', icon: 'inbox:blue', body: 'Tasks added from the Calendar land here.\n' });
        id = r?.id;
      }
      if (!id) return;
      const page = (await api.page(id)).page;
      const body = `${page.body.replace(/\n*$/, '')}\n- [ ] New task @${date}`;
      await api.apply({ op: 'update_page', id, patch: { body } });
      refresh();
      go({ name: 'page', id });
    } catch (e) {
      toast(message(e), 'error');
    }
  };

  return (
    <PageFrame
      title="Calendar"
      actions={
        <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          Show done
          <Switch label="Show done tasks" checked={showDone} onChange={setShowDone} />
        </label>
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {tasks === null ? (
          <div className="text-[13px] text-faint">Loading…</div>
        ) : (
          <MonthCalendar
            items={items}
            onOpen={(it) => {
              const t = byKey.get(it.id);
              if (t) openPeek(t.page);
            }}
            onMove={move}
            onAdd={(d) => void add(d)}
            wrapItem={(it, chip) => {
              const t = byKey.get(it.id);
              return t ? <TaskContextMenu t={t}>{chip}</TaskContextMenu> : chip;
            }}
            header={
              <span className="flex items-center gap-3 text-[11.5px] text-faint">
                <span className="flex items-center gap-1">
                  <CheckSquare className="size-3" /> checklist task
                </span>
                <span className="flex items-center gap-1">
                  <Database className="size-3" /> database row
                </span>
                <Button variant="ghost" size="sm" onClick={() => go({ name: 'tasks' })}>
                  Undated tasks
                </Button>
              </span>
            }
          />
        )}
      </div>
    </PageFrame>
  );
}
