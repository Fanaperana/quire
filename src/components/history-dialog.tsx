// Version history of one page: the versions as a graph (a restore starts a branch, so nothing is
// lost), a diff of the chosen version against the page now or against its parent, and Restore.
// A database page can also put its table and rows back as they were at a version's time.

import { Bot, GitBranch, History, RotateCcw, Table2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, type Compare, type HistoryView, type Page, type VersionMeta } from '@/lib/api';
import { useApp } from '@/lib/store';
import { cn, message } from '@/lib/utils';
import { useToast } from '@/lib/toast';
import { Button, Dialog, Empty, Pill } from './ui';

const CURRENT = -1;
const ROW = 40;
const LANE = 14;

interface Node {
  id: number;
  parent: number | null;
  at: string;
  meta?: VersionMeta;
}

interface Row {
  node: Node;
  lane: number;
  /** Per lane, the node id the lane leads to, above and below this row (null = no line). */
  before: (number | null)[];
  after: (number | null)[];
}

/** Lanes like a commit graph, newest first: a node takes the lane that leads to it. */
function layout(nodes: Node[]): Row[] {
  let lanes: (number | null)[] = [];
  return nodes.map((n) => {
    const before = lanes.slice();
    let lane = lanes.indexOf(n.id);
    if (lane < 0) {
      lane = lanes.indexOf(null);
      if (lane < 0) lane = lanes.push(null) - 1;
    }
    // Other lanes that also lead here (branches from this version) end at this node.
    lanes = lanes.map((x, j) => (x === n.id && j !== lane ? null : x));
    lanes[lane] = n.parent;
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    return { node: n, lane, before, after: lanes.slice() };
  });
}

const x = (lane: number) => 9 + lane * LANE;

function GraphCell({ row, width, selected, current }: { row: Row; width: number; selected: boolean; current: boolean }) {
  const nx = x(row.lane);
  const mid = ROW / 2;
  return (
    <svg width={width} height={ROW} className="shrink-0 overflow-visible text-faint" aria-hidden>
      {row.before.map((to, j) =>
        to === null ? null : to === row.node.id ? (
          <path key={`b${j}`} d={`M${x(j)} 0 C${x(j)} ${mid / 2} ${nx} ${mid / 2} ${nx} ${mid}`} stroke="currentColor" strokeWidth={1.5} fill="none" />
        ) : row.after[j] === to ? (
          <line key={`p${j}`} x1={x(j)} y1={0} x2={x(j)} y2={ROW} stroke="currentColor" strokeWidth={1.5} />
        ) : null,
      )}
      {row.after[row.lane] != null && <line x1={nx} y1={mid} x2={nx} y2={ROW} stroke="currentColor" strokeWidth={1.5} />}
      <circle cx={nx} cy={mid} r={current ? 5 : 4} className={cn(current ? 'fill-signal stroke-signal' : 'fill-popover stroke-muted-foreground', selected && 'stroke-signal')} strokeWidth={selected ? 2.5 : 1.5} />
    </svg>
  );
}

const when = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday ${time}`;
  return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' })} ${time}`;
};

function ReasonPill({ m }: { m: VersionMeta }) {
  if (m.reason.kind === 'before_agent')
    return (
      <Pill tone="purple" icon={Bot} title="Saved just before an agent changed the page">
        Before {m.reason.agent.replace(/^agent:/, '')}
      </Pill>
    );
  if (m.reason.kind === 'before_restore')
    return (
      <Pill tone="amber" icon={RotateCcw} title="Saved just before a restore">
        Before restore
      </Pill>
    );
  return null;
}

export function HistoryDialog({ page, open, onOpenChange }: { page: Page; open: boolean; onOpenChange(v: boolean): void }) {
  const { change } = useApp();
  const toast = useToast();
  const [hist, setHist] = useState<HistoryView | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [against, setAgainst] = useState<'now' | 'parent'>('now');
  const [cmp, setCmp] = useState<Compare | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void api.history(page.id).then(
      (h) => {
        setHist(h);
        setSel((s) => (s !== null && h.versions.some((v) => v.id === s) ? s : (h.head ?? h.versions.at(-1)?.id ?? null)));
      },
      (e) => toast(message(e), 'error'),
    );
  }, [page.id, toast]);
  useEffect(() => {
    if (open) load();
  }, [open, load, page.updated_at]);

  const rows = useMemo(() => {
    if (!hist) return [];
    const nodes: Node[] = [{ id: CURRENT, parent: hist.head, at: hist.current_at }, ...hist.versions.map((m) => ({ id: m.id, parent: m.parent, at: m.at, meta: m }))];
    // Newest first by time as a number (RFC 3339 text with fractions does not sort as text).
    nodes.sort((a, b) => (a.id === CURRENT ? -1 : b.id === CURRENT ? 1 : Date.parse(b.at) - Date.parse(a.at) || b.id - a.id));
    return layout(nodes);
  }, [hist]);
  const width = x(Math.max(0, ...rows.flatMap((r) => [r.lane, r.before.length - 1, r.after.length - 1]))) + 9;
  const meta = hist?.versions.find((v) => v.id === sel) ?? null;
  const parent = meta?.parent ?? null;
  // The first version has no previous one: it always compares with now.
  const mode = parent === null ? 'now' : against;

  useEffect(() => {
    setCmp(null);
    if (sel === null || !open) return;
    const req = mode === 'parent' && parent !== null ? api.historyDiff(page.id, parent, sel) : api.historyDiff(page.id, sel, null);
    let live = true;
    req.then((c) => live && setCmp(c), (e) => toast(message(e), 'error'));
    return () => {
      live = false;
    };
  }, [sel, mode, parent, page.id, page.updated_at, open, toast]);

  const restore = async () => {
    if (sel === null) return;
    setBusy(true);
    try {
      await change({ op: 'restore_version', page: page.id, version: sel }, 'Restored. The text before it is kept as a version.');
      load();
    } finally {
      setBusy(false);
    }
  };
  const restoreTable = async () => {
    if (!meta) return;
    setBusy(true);
    try {
      await change({ op: 'restore_database', database: page.id, at: meta.at }, `Table and rows restored to ${when(meta.at)}`);
      load();
    } finally {
      setBusy(false);
    }
  };

  const changes = cmp?.lines.filter((l) => l.op === '+' || l.op === '-').length ?? 0;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Version history" width={980}>
      {hist && hist.versions.length === 0 ? (
        <Empty icon={History} title="No versions yet">
          Quire saves a version when you come back to a page after 5 minutes, every 30 minutes while you write, before an agent changes it, and before a restore.
        </Empty>
      ) : (
        <div className="flex h-[62vh] min-h-[320px] gap-3">
          <div className="w-[330px] shrink-0 overflow-y-auto rounded-lg border border-border py-1" role="listbox" aria-label="Versions">
            {rows.map((r) => {
              const m = r.node.meta;
              const isCurrent = r.node.id === CURRENT;
              const active = sel === r.node.id;
              return (
                <button
                  key={r.node.id}
                  role="option"
                  aria-selected={active}
                  disabled={isCurrent}
                  onClick={() => setSel(r.node.id)}
                  className={cn('flex w-full items-center gap-1.5 pr-2 text-left text-[12.5px]', !isCurrent && 'hover:bg-hover', active && 'bg-signal-soft hover:bg-signal-soft')}
                  style={{ height: ROW }}
                >
                  <GraphCell row={r} width={width} selected={active} current={isCurrent} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-medium">{isCurrent ? 'Now' : when(r.node.at)}</span>
                      {m && <ReasonPill m={m} />}
                    </span>
                    <span className="block truncate text-[11.5px] text-faint">
                      {isCurrent ? 'The page as it is' : `${m!.title || 'Untitled'} · ${m!.chars.toLocaleString()} chars`}
                    </span>
                  </span>
                  {!isCurrent && hist?.head === r.node.id && <GitBranch className="size-3.5 shrink-0 text-signal" aria-label="The page grew from this version" />}
                </button>
              );
            })}
          </div>
          <div className="flex min-w-0 flex-1 flex-col rounded-lg border border-border">
            {meta ? (
              <>
                <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">{when(meta.at)}</div>
                    <div className="text-[11.5px] text-faint">
                      {changes === 0 ? 'Same content' : `${changes} changed line${changes === 1 ? '' : 's'}`} {mode === 'now' ? 'between this version and now' : 'since the version before it'}
                    </div>
                  </div>
                  <div className="flex rounded-md border border-border p-0.5 text-[12px]" role="group" aria-label="Compare with">
                    <button className={cn('rounded px-2 py-0.5', mode === 'now' && 'bg-hover')} aria-pressed={mode === 'now'} onClick={() => setAgainst('now')}>
                      With now
                    </button>
                    <button className={cn('rounded px-2 py-0.5 disabled:opacity-40', mode === 'parent' && 'bg-hover')} aria-pressed={mode === 'parent'} disabled={parent === null} onClick={() => setAgainst('parent')}>
                      With previous
                    </button>
                  </div>
                  {page.kind === 'database' && (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void restoreTable()} title="Columns and every row back to this time; rows added later go to the trash">
                      <Table2 /> Restore table to this time
                    </Button>
                  )}
                  <Button size="sm" disabled={busy || (mode === 'now' && changes === 0)} onClick={() => void restore()}>
                    <RotateCcw /> Restore this version
                  </Button>
                </div>
                <div className="min-h-0 flex-1 overflow-auto py-1 font-mono text-[12px] leading-[20px]" aria-label="Changes">
                  {!cmp ? (
                    <div className="px-3 text-faint">Loading…</div>
                  ) : changes === 0 ? (
                    <div className="px-3 text-faint">No differences.</div>
                  ) : (
                    cmp.lines.map((l, i) =>
                      l.op === '…' ? (
                        <div key={i} className="my-1 border-y border-dashed border-border px-3 text-center text-faint">⋯</div>
                      ) : (
                        <div key={i} className={cn('flex whitespace-pre-wrap break-words px-3', l.op === '-' && 'bg-red-soft text-red', l.op === '+' && 'bg-green-soft text-green', l.op === '=' && 'text-muted-foreground')}>
                          <span className="w-4 shrink-0 select-none opacity-70">{l.op === '=' ? ' ' : l.op}</span>
                          <span className="min-w-0 flex-1">{l.text || ' '}</span>
                        </div>
                      ),
                    )
                  )}
                </div>
              </>
            ) : (
              <div className="p-4 text-[13px] text-faint">Choose a version.</div>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}
