// Activity: what happened in this vault on this device, from the encrypted audit log. Runs of the
// same action on the same page (typing saves often) fold into one line with a count. Grouped by
// day, filterable, newest first. It never holds page text.
import { Activity, Bot, FileText, KeyRound, ListTodo, Paperclip } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PageFrame } from '@/components/shell';
import { Button, Empty, SectionLabel } from '@/components/ui';
import { api, type AuditEntry, type PageSummary } from '@/lib/api';
import { PageIcon } from '@/lib/icons';
import { useApp } from '@/lib/store';
import { cn, day, relative } from '@/lib/utils';

export const OPS: Record<string, string> = {
  'page.create': 'Created',
  'page.update': 'Edited',
  'page.move': 'Moved',
  'page.duplicate': 'Duplicated',
  'page.trash': 'Moved to the trash',
  'page.restore': 'Restored',
  'page.purge': 'Deleted for good',
  'task.set': 'Ticked a task in',
  'task.due': 'Rescheduled a task in',
  'asset.add': 'Attached a file to',
  'asset.export': 'Saved a decrypted copy of a file',
  'passphrase.change': 'Changed the passphrase',
  'token.create': 'Created the agent token',
  'token.revoke': 'Revoked the agent token',
  'tag.rename': 'Renamed the tag',
  'tag.remove': 'Removed the tag',
  'sync.run': 'Synced',
  'sync.configure': 'Set up sync',
  'sync.disconnect': 'Turned off sync',
};

type Kind = 'all' | 'pages' | 'tasks' | 'files' | 'agents' | 'security';

const KINDS: { id: Kind; label: string; icon: typeof Activity }[] = [
  { id: 'all', label: 'All', icon: Activity },
  { id: 'pages', label: 'Pages', icon: FileText },
  { id: 'tasks', label: 'Tasks', icon: ListTodo },
  { id: 'files', label: 'Files', icon: Paperclip },
  { id: 'agents', label: 'By agents', icon: Bot },
  { id: 'security', label: 'Security', icon: KeyRound },
];

function kindOf(e: AuditEntry): Kind[] {
  const k: Kind[] = ['all'];
  if (e.op.startsWith('page.') || e.op.startsWith('tag.')) k.push('pages');
  if (e.op.startsWith('task.')) k.push('tasks');
  if (e.op.startsWith('asset.')) k.push('files');
  if (e.by) k.push('agents');
  if (e.op.startsWith('passphrase.') || e.op.startsWith('token.')) k.push('security');
  return k;
}

interface Run {
  first: AuditEntry;
  count: number;
  /** Time of the oldest entry in the run. */
  since: string;
}

/** Fold consecutive entries with the same action, page and author into one run. */
export function fold(entries: AuditEntry[]): Run[] {
  const out: Run[] = [];
  for (const e of entries) {
    const last = out[out.length - 1];
    if (last && last.first.op === e.op && last.first.target === e.target && last.first.by === e.by && last.since.slice(0, 10) === e.at.slice(0, 10)) {
      last.count += 1;
      last.since = e.at;
    } else out.push({ first: e, count: 1, since: e.at });
  }
  return out;
}

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Titles for the pages the log names (database rows and trashed pages too). */
export function usePageNames(entries: AuditEntry[] | null) {
  const { version } = useApp();
  const [names, setNames] = useState<Map<string, PageSummary>>(new Map());
  const key = useMemo(() => [...new Set((entries ?? []).filter((e) => e.target && !e.op.startsWith('token.') && !e.op.startsWith('tag.')).map((e) => e.target!))].sort().join(','), [entries]);
  useEffect(() => {
    if (!key) return;
    let live = true;
    const load = (retry: boolean) =>
      api.pagesBrief(key.split(',')).then(
        (l) => live && setNames(new Map(l.map((p) => [p.id, p]))),
        () => live && retry && window.setTimeout(() => void load(false), 600),
      );
    void load(true);
    return () => {
      live = false;
    };
  }, [key, version]);
  return names;
}

export function ActivityLine({ run, compact, names }: { run: Run; compact?: boolean; names: Map<string, PageSummary> }) {
  const { openPeek } = useApp();
  const e = run.first;
  const page = e.target ? names.get(e.target) : undefined;
  const isToken = e.op.startsWith('token.');
  const isTag = e.op.startsWith('tag.');
  return (
    <div className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] hover:bg-hover">
      <span className="min-w-0 flex-1 truncate">
        <span className="text-muted-foreground">{OPS[e.op] ?? e.op}</span>
        {page ? (
          page.deleted_at ? (
            <span className="ml-1.5 inline-flex max-w-[60%] items-center gap-1 align-bottom font-medium text-faint" title="In the trash">
              <PageIcon icon={page.icon} kind={page.kind} className="size-3.5" />
              <span className="truncate line-through">{page.title || 'Untitled'}</span>
            </span>
          ) : (
            <button onClick={() => openPeek(page.id)} className="ml-1.5 inline-flex max-w-[60%] items-center gap-1 align-bottom font-medium hover:underline">
              <PageIcon icon={page.icon} kind={page.kind} className="size-3.5" />
              <span className="truncate">{page.title || 'Untitled'}</span>
            </button>
          )
        ) : (isToken || isTag) && e.target ? (
          <span className="ml-1.5 font-medium">{isTag ? `#${e.target}` : e.target}</span>
        ) : e.target && e.op.startsWith('page') ? (
          <span className="ml-1.5 text-faint">a deleted page</span>
        ) : null}
        {run.count > 1 && <span className="ml-1.5 text-[12px] tabular-nums text-faint">× {run.count}</span>}
        {e.by && <span className="ml-1.5 text-[12px] text-purple">by {e.by.replace(/^agent:/, '')}</span>}
      </span>
      <span className="shrink-0 text-[12px] tabular-nums text-faint" title={day(e.at)}>
        {compact ? relative(e.at) : run.count > 1 ? `${time(run.since)}–${time(e.at)}` : time(e.at)}
      </span>
    </div>
  );
}

export function ActivityScreen() {
  const { version } = useApp();
  const [limit, setLimit] = useState(500);
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [kind, setKind] = useState<Kind>('all');
  const names = usePageNames(entries);
  useEffect(() => {
    void api.audit(limit).then(setEntries, () => setEntries([]));
  }, [version, limit]);

  const days = useMemo(() => {
    const runs = fold((entries ?? []).filter((e) => kindOf(e).includes(kind)));
    const m = new Map<string, Run[]>();
    for (const r of runs) {
      const d = new Date(r.first.at);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      m.set(key, [...(m.get(key) ?? []), r]);
    }
    return [...m.entries()];
  }, [entries, kind]);

  const todayKey = new Date().toISOString().slice(0, 10);
  return (
    <PageFrame
      title="Activity"
      actions={KINDS.map((k) => (
        <Button key={k.id} size="sm" variant={kind === k.id ? 'subtle' : 'ghost'} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>
          <k.icon /> {k.label}
        </Button>
      ))}
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <div className="mx-auto max-w-[820px]">
          <p className="mb-4 text-[12.5px] text-muted-foreground">What happened in this vault on this device. Kept encrypted in the vault folder, never synced, and it never records page text.</p>
          {entries === null ? (
            <div className="text-[13px] text-faint">Loading…</div>
          ) : days.length === 0 ? (
            <Empty icon={Activity} title="Nothing here">
              {kind === 'all' ? 'Changes you make will be listed here.' : 'No activity of this kind yet.'}
            </Empty>
          ) : (
            <div className="space-y-4">
              {days.map(([d, runs]) => (
                <section key={d}>
                  <SectionLabel right={<span className="tabular-nums">{runs.reduce((n, r) => n + r.count, 0)}</span>}>{d === todayKey ? 'Today' : day(d)}</SectionLabel>
                  <div className="space-y-px">
                    {runs.map((r, i) => (
                      <ActivityLine key={`${r.first.at}-${i}`} run={r} names={names} />
                    ))}
                  </div>
                </section>
              ))}
              {entries.length >= limit && (
                <Button size="sm" className={cn('w-full')} onClick={() => setLimit((l) => l + 500)}>
                  Show older activity
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </PageFrame>
  );
}
