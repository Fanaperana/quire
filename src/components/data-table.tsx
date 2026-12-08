import { ArrowDownWideNarrow, ArrowUpNarrowWide, ChevronRight, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { cn } from '@/lib/utils';
import { Button, Empty, Kbd, Tip } from './ui';

export interface Column<T> {
  id: string;
  label: string;
  icon: ReactNode;
  width: string;
  /** Hidden while the side preview is open. */
  wide?: boolean;
  align?: 'end';
  sortable?: boolean;
  render(row: T): ReactNode;
}

export interface Group<T> {
  key: string;
  label: ReactNode;
  rows: T[];
}

/** Notion-like table: CSS grid rows, sortable headers, optional groups, side preview, J/K keys. */
export function DataTable<T extends { id: string }>({
  label,
  rows,
  groups,
  columns,
  sort,
  dir,
  onSort,
  peek,
  onPeek,
  selected,
  onSelect,
  emptyIcon,
  emptyTitle,
  emptyText,
  searchRef,
  footer,
}: {
  label: string;
  rows: T[];
  groups?: Group<T>[] | undefined;
  columns: Column<T>[];
  sort?: string;
  dir?: 'asc' | 'desc';
  onSort?(id: string): void;
  peek: string | undefined;
  onPeek(id: string | undefined): void;
  selected?: Set<string>;
  onSelect?(next: Set<string>): void;
  emptyIcon: LucideIcon;
  emptyTitle: string;
  emptyText?: ReactNode;
  searchRef?: RefObject<HTMLInputElement | null>;
  footer?: ReactNode;
}) {
  const tableRef = useRef<HTMLDivElement>(null);
  const [closed, setClosed] = useState(new Set<string>());
  const cols = peek ? columns.filter((c) => !c.wide) : columns;
  const check = onSelect ? '28px ' : '';
  const grid = { gridTemplateColumns: check + cols.map((c) => c.width).join(' ') };
  const ordered = groups ? groups.flatMap((g) => (closed.has(g.key) ? [] : g.rows)) : rows;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === '/' && !typing && searchRef?.current) {
        e.preventDefault();
        searchRef.current.focus();
        return;
      }
      if (e.key === 'Escape') {
        if (typing) (t as HTMLInputElement).blur();
        else if (peek) onPeek(undefined);
        return;
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey || !ordered.length) return;
      const i = ordered.findIndex((r) => r.id === peek);
      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        onPeek(ordered[Math.min(ordered.length - 1, i + 1)]!.id);
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        onPeek(ordered[Math.max(0, i - 1)]!.id);
      } else if (e.key === 'x' && peek && onSelect && selected) {
        const next = new Set(selected);
        if (next.has(peek)) next.delete(peek);
        else next.add(peek);
        onSelect(next);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (peek) tableRef.current?.querySelector(`[data-id="${CSS.escape(peek)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [peek]);

  const toggle = (id: string) => {
    if (!onSelect || !selected) return;
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelect(next);
  };

  const row = (r: T) => (
    <div
      key={r.id}
      data-id={r.id}
      role="row"
      aria-selected={r.id === peek}
      onClick={() => onPeek(r.id)}
      style={grid}
      className={cn('group grid h-8 cursor-default items-center border-b border-border/70 text-[13px] hover:bg-hover', r.id === peek && 'bg-signal-soft hover:bg-signal-soft')}
    >
      {onSelect && (
        <div className="flex h-full items-center justify-center" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" aria-label="Select" checked={selected?.has(r.id) ?? false} onChange={() => toggle(r.id)} className="size-3.5 accent-[var(--signal)]" />
        </div>
      )}
      {cols.map((c, ci) => (
        <div key={c.id} role="gridcell" className={cn('flex h-full min-w-0 items-center gap-1 overflow-hidden px-2', ci === 0 && 'gap-2', c.align === 'end' && 'justify-end')}>
          {c.render(r)}
        </div>
      ))}
    </div>
  );

  const allSelected = !!selected && rows.length > 0 && rows.every((r) => selected.has(r.id));

  return (
    <div ref={tableRef} className="min-h-0 flex-1 overflow-auto px-6 pb-8" role="grid" aria-label={label}>
      <div className="sticky top-0 z-10 grid h-8 items-center border-b border-border bg-background text-[12px] text-muted-foreground" style={grid} role="row">
        {onSelect && (
          <div className="flex h-full items-center justify-center">
            <input
              type="checkbox"
              aria-label="Select all"
              checked={allSelected}
              onChange={() => onSelect(allSelected ? new Set() : new Set(rows.map((r) => r.id)))}
              className="size-3.5 accent-[var(--signal)]"
            />
          </div>
        )}
        {cols.map((c) => (
          <div key={c.id} className={cn('flex h-full min-w-0 items-center px-2', c.align === 'end' && 'justify-end')} role="columnheader">
            {onSort && c.sortable !== false ? (
              <button onClick={() => onSort(c.id)} className="-mx-1 flex min-w-0 items-center gap-1.5 truncate rounded px-1 py-0.5 hover:bg-hover hover:text-foreground [&_svg]:size-3.5 [&_svg]:shrink-0">
                {c.icon}
                <span className="truncate">{c.label}</span>
                {sort === c.id && (dir === 'asc' ? <ArrowUpNarrowWide /> : <ArrowDownWideNarrow />)}
              </button>
            ) : (
              <span className="flex min-w-0 items-center gap-1.5 truncate [&_svg]:size-3.5 [&_svg]:shrink-0">
                {c.icon}
                <span className="truncate">{c.label}</span>
              </span>
            )}
          </div>
        ))}
      </div>
      {rows.length === 0 ? (
        <Empty icon={emptyIcon} title={emptyTitle}>
          {emptyText}
        </Empty>
      ) : groups ? (
        groups.map((g) => (
          <div key={g.key}>
            <button
              onClick={() => setClosed((s) => (s.has(g.key) ? new Set([...s].filter((x) => x !== g.key)) : new Set([...s, g.key])))}
              className="mt-3 flex h-8 w-full items-center gap-2 px-1 text-[13px] font-medium hover:bg-hover"
            >
              <ChevronRight className={cn('size-3.5 text-faint transition', !closed.has(g.key) && 'rotate-90')} />
              {g.label}
              <span className="text-[12px] font-normal tabular-nums text-faint">{g.rows.length}</span>
            </button>
            {!closed.has(g.key) && g.rows.map(row)}
          </div>
        ))
      ) : (
        rows.map(row)
      )}
      <div className="mt-3 flex items-center gap-3 text-[11.5px] text-faint">
        <span className="flex items-center gap-1">
          <Kbd>J</Kbd>
          <Kbd>K</Kbd> move
        </span>
        {onSelect && (
          <span className="flex items-center gap-1">
            <Kbd>X</Kbd> select
          </span>
        )}
        <span className="flex items-center gap-1">
          <Kbd>/</Kbd> filter
        </span>
        <span className="flex items-center gap-1">
          <Kbd>Esc</Kbd> close preview
        </span>
        {footer}
      </div>
    </div>
  );
}

const PEEK_KEY = 'peek-width';

export function PeekPanel({ label, onClose, toolbar, children }: { label: string; onClose(): void; toolbar?: ReactNode; children: ReactNode }) {
  const [width, setWidth] = useState(() => Number(localStorage.getItem(PEEK_KEY)) || 560);
  const [, setViewport] = useState(window.innerWidth);
  useEffect(() => {
    const on = () => setViewport(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  // Always leave the list at least 440 px next to the 248 px sidebar.
  const shown = Math.max(340, Math.min(width, window.innerWidth - 248 - 440));
  const drag = (e: React.PointerEvent) => {
    const startX = e.clientX;
    const startW = shown;
    const max = Math.max(380, window.innerWidth - 560);
    const move = (ev: PointerEvent) => setWidth(Math.min(max, Math.max(380, startW + (startX - ev.clientX))));
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      localStorage.setItem(PEEK_KEY, String(Math.min(max, Math.max(380, startW + (startX - ev.clientX)))));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <aside style={{ width: shown }} className="relative flex shrink-0 flex-col border-l border-border bg-background animate-in slide-in-from-right-4 fade-in" aria-label={label}>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the preview"
        onPointerDown={drag}
        onDoubleClick={() => setWidth(560)}
        className="absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize hover:bg-signal/30"
      />
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border px-2">
        <Tip label="Close (Esc)">
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close preview">
            <X />
          </Button>
        </Tip>
        <span className="ml-1 truncate text-[12px] text-faint">{label}</span>
        <div className="ml-auto flex items-center gap-1">{toolbar}</div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </aside>
  );
}
