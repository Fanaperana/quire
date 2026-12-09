// A database: rows are pages with properties. Table (inline editing, totals), board (drag
// between groups), list and calendar layouts; filters, sorting and hidden columns. Columns can
// be added, renamed, retyped, moved and deleted. Shown on its own page or inline in another.
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Pin, PinOff, Upload, X, ArrowDown, ArrowUp, ArrowUpRight, Calendar, Kanban, List, Maximize2, Plus, Search, Table2, Trash2, Type } from 'lucide-react';
import { applyFilters, calc, calcsFor, FilterButton, PropertiesButton, type Calc } from '@/components/db-tools';
import { MonthCalendar } from '@/components/month-calendar';
import { ColumnHeader, ResizeHandle } from '@/components/db-column';
import { RowContextMenu, RowMenuButton } from '@/components/row-menu';
import { CsvImportDialog, pickCsv } from '@/components/csv-import';
import { frozenCell, frozenRow, useFreezeOffsets, type Freeze } from '@/components/db-freeze';
import { ContextMenu, DropdownMenu } from 'radix-ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PropEditor, PropValueView } from '@/components/props';
import { Button, Checkbox, Empty, Input, Pill, Select, Tip } from '@/components/ui';
import { api, type DbView, type Page, type PropDef, type PropValue, type SelectOption } from '@/lib/api';
import { PageIcon, hueBg, hueText } from '@/lib/icons';
import { useApp } from '@/lib/store';
import { useConfirm } from '@/lib/confirm';
import { useToast } from '@/lib/toast';
import { cn, message } from '@/lib/utils';
import { renderRows, useVirtualRows } from '@/components/virtual-rows';


function compare(a: PropValue | undefined, b: PropValue | undefined): number {
  const empty = (v: PropValue | undefined) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
  if (empty(a) && empty(b)) return 0;
  if (empty(a)) return 1;
  if (empty(b)) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
}

export function DatabaseView({ db, rows, inline }: { db: Page; rows: Page[]; inline?: boolean }) {
  const { change, go, openPeek } = useApp();
  const view: DbView = db.view ?? {};
  const layout = view.layout ?? 'table';
  const [filter, setFilter] = useState('');
  const [csvPath, setCsvPath] = useState<string | null>(null);
  const [pageIdx, setPageIdx] = useState(0);
  const pageSize = view.page_size ?? DEFAULT_SIZE;

  const setView = (patch: Partial<DbView>) => void change({ op: 'update_page', id: db.id, patch: { view: { ...view, ...patch } } });
  const setSchema = (schema: PropDef[]) => void change({ op: 'update_page', id: db.id, patch: { schema } });
  const setOptions = (colId: string, options: SelectOption[]) => setSchema(db.schema.map((c) => (c.id === colId ? { ...c, options } : c)));
  const setProp = (row: Page, key: string, value: PropValue) => void change({ op: 'update_page', id: row.id, patch: { props: { [key]: value } } });
  const addRow = (props: Record<string, PropValue> = {}) => change({ op: 'create_page', parent: db.id, title: '', props });

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let r = applyFilters(db, rows, view.filters);
    if (q) r = r.filter((p) => `${p.title} ${Object.values(p.props).flat().join(' ')}`.toLowerCase().includes(q));
    if (view.sort) {
      const { prop, desc } = view.sort;
      r = [...r].sort((a, b) => {
        const c = prop === 'title' ? compare(a.title || null, b.title || null) : compare(a.props[prop], b.props[prop]);
        return desc ? -c : c;
      });
    }
    return r;
  }, [db, rows, filter, view.sort, view.filters]);

  // Table and list show one page of rows at a time; search, filters and sorting apply to all rows.
  const pages = pageSize > 0 ? Math.max(1, Math.ceil(shown.length / pageSize)) : 1;
  const current = Math.min(pageIdx, pages - 1);
  // Back to the first page when what is shown changes (not on every refresh after an edit).
  const shape = JSON.stringify([filter, view.filters ?? [], view.sort ?? null, pageSize]);
  useEffect(() => setPageIdx(0), [shape]);
  const paged = pageSize > 0 ? shown.slice(current * pageSize, (current + 1) * pageSize) : shown;
  const pager = (
    <Pager total={shown.length} all={rows.length} page={current} pages={pages} size={pageSize} onPage={setPageIdx} onSize={(n) => setView({ page_size: n })} />
  );

  return (
    <div className="min-w-0">
      {inline && (
        <div className="mb-1 flex h-8 items-center gap-2">
          <button onClick={() => go({ name: 'page', id: db.id })} className="flex min-w-0 items-center gap-1.5 rounded-md px-1 font-heading text-[15px] font-bold hover:bg-hover" title="Open as a page">
            <PageIcon icon={db.icon} kind="database" className="size-4" />
            <span className="truncate">{db.title || 'Untitled'}</span>
            <ArrowUpRight className="size-3.5 shrink-0 text-faint" />
          </button>
          <span className="text-[11.5px] tabular-nums text-faint">{shown.length === rows.length ? rows.length : `${shown.length} of ${rows.length}`}</span>
        </div>
      )}
      <div className="mb-2 flex h-8 items-center gap-1">
        {(
          [
            ['table', Table2, 'Table'],
            ['board', Kanban, 'Board'],
            ['list', List, 'List'],
            ['calendar', Calendar, 'Calendar'],
          ] as const
        ).map(([id, Icon, label]) => (
          <Button key={id} variant={layout === id ? 'subtle' : 'ghost'} size="sm" aria-pressed={layout === id} onClick={() => setView({ layout: id })}>
            <Icon /> {label}
          </Button>
        ))}
        <div className="ml-auto flex items-center gap-1">
          <Tip label="Import rows from a CSV file">
            <Button variant="ghost" size="sm" onClick={() => void pickCsv().then((p) => p && setCsvPath(p))}>
              <Upload /> Import
            </Button>
          </Tip>
          <FilterButton db={db} view={view} setView={setView} />
          {layout === 'table' && <PropertiesButton db={db} view={view} setView={setView} />}
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1.5 size-4 text-faint" />
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search…" className="h-7 w-36 pl-7" aria-label="Search rows" />
          </div>
        </div>
        <Button variant="primary" size="sm" onClick={() => void addRow().then((r) => r?.id && openPeek(r.id))}>
          <Plus /> New
        </Button>
      </div>
      {layout === 'table' && (
        <>
          <Table db={db} rows={paged} all={shown} inline={inline} view={view} setView={setView} setSchema={setSchema} setOptions={setOptions} setProp={setProp} addRow={() => void addRow()} />
          {pager}
        </>
      )}
      {layout === 'board' && <Board db={db} rows={shown} view={view} setView={setView} setProp={setProp} addRow={addRow} />}
      {csvPath && <CsvImportDialog path={csvPath} onClose={() => setCsvPath(null)} target={{ kind: 'into', db, onDone: () => setCsvPath(null) }} />}
      {layout === 'calendar' && <CalendarLayout db={db} rows={shown} view={view} setView={setView} setProp={setProp} addRow={addRow} />}
      {layout === 'list' && (
        <div className="divide-y divide-border rounded-lg border border-border">
          {shown.length === 0 && (
            <Empty icon={List} title="No rows">
              Press New to add one.
            </Empty>
          )}
          {paged.map((r) => (
            <RowContextMenu key={r.id} row={r}>
            <button onClick={() => openPeek(r.id)} className="flex h-9 w-full items-center gap-2 px-3 text-left text-[13px] hover:bg-hover">
              <PageIcon icon={r.icon} className="size-4" />
              <span className={cn('min-w-0 flex-1 truncate', !r.title && 'text-faint')}>{r.title || 'Untitled'}</span>
              {db.schema
                .filter((c) => c.kind !== 'text')
                .slice(0, 3)
                .map((c) => (
                  <span key={c.id} className="flex max-w-40 shrink-0 justify-end overflow-hidden text-[12.5px] text-muted-foreground">
                    <PropValueView def={c} value={r.props[c.id]} />
                  </span>
                ))}
            </button>
            </RowContextMenu>
          ))}
        </div>
      )}
      {layout === 'list' && pager}
    </div>
  );
}

/* Table ------------------------------------------------------------------ */

interface TableProps {
  db: Page;
  rows: Page[];
  /** Every row that passes search and filters (the table shows one page of them). */
  all: Page[];
  inline?: boolean;
  view: DbView;
  setView(p: Partial<DbView>): void;
  setSchema(s: PropDef[]): void;
  setOptions(colId: string, o: SelectOption[]): void;
  setProp(row: Page, key: string, v: PropValue): void;
  addRow(): void;
}

function Table({ db, rows, all, inline, view, setView, setSchema, setOptions, setProp, addRow }: TableProps) {
  const { change, openPeek, refresh } = useApp();
  const toast = useToast();
  const hidden = new Set(view.hidden ?? []);
  const visible = db.schema.filter((c) => !hidden.has(c.id));
  // Saved widths win; while a column is dragged its CSS variable gives live feedback.
  const width = (id: string, fallback: string) => `var(--col-${id}, ${view.widths?.[id] ? `${view.widths[id]}px` : fallback})`;
  const cols = `32px ${width('title', 'minmax(240px,1.6fr)')} ${visible.map((c) => width(c.id, c.kind === 'checkbox' ? '90px' : c.kind === 'date' ? '150px' : 'minmax(150px,1fr)')).join(' ')} 40px`;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const freeze: Freeze = { cols: Math.min(view.freeze_cols ?? 0, visible.length + 1), rows: Math.min(view.freeze_rows ?? 0, rows.length) };
  const box = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const offsets = useFreezeOffsets(box, freeze, [rows.length, cols]);
  // Rows are 32 px plus a 1 px border; the header (32 px) sits above them in the scroll box.
  const virtual = useVirtualRows({ count: rows.length, scroll: scroller, estimate: () => 33, margin: 32, pinned: freeze.rows });
  const fc = (i: number) => frozenCell(i, freeze, offsets);
  /** "Freeze up to here" for grid track `track` (1 = Name), or "Unfreeze" when it is the edge. */
  const colFreeze = (track: number) => ({ frozen: freeze.cols === track, toggle: () => setView({ freeze_cols: freeze.cols === track ? 0 : track }) });
  const rowActions = (i: number) => [
    freeze.rows === i + 1
      ? { label: 'Unfreeze rows', icon: PinOff, run: () => setView({ freeze_rows: 0 }) }
      : { label: i === 0 ? 'Freeze this row' : `Freeze rows 1–${i + 1}`, icon: Pin, run: () => setView({ freeze_rows: i + 1 }) },
  ];
  // Rows that left the view (filtered, deleted) leave the selection too.
  const chosen = rows.filter((r) => selected.has(r.id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allOn = rows.length > 0 && chosen.length === rows.length;
  const confirm = useConfirm();
  const deleteChosen = async () => {
    const list = chosen;
    const what = list.length === 1 ? `"${list[0]?.title || 'Untitled'}"` : `${list.length} rows`;
    if (!(await confirm({ title: `Delete ${what}?`, body: `${list.length === 1 ? 'The row goes' : 'The rows go'} to the trash. You can restore ${list.length === 1 ? 'it' : 'them'} from there.`, action: 'Move to trash' }))) return;
    setSelected(new Set());
    try {
      for (const r of list) await api.apply({ op: 'trash_page', id: r.id });
      toast(list.length === 1 ? 'Row moved to the trash' : `${list.length} rows moved to the trash`);
    } catch (e) {
      toast(message(e), 'error');
    }
    refresh();
  };
  const addColumn = () => {
    const id = `c${Date.now().toString(36)}`;
    setSchema([...db.schema, { id, name: `Column ${db.schema.length + 1}`, kind: 'text', options: [] }]);
  };
  return (
    <div className="relative">
      {chosen.length > 0 && (
        // Laid over the column headers (after the select-all box), so the table does not move.
        <div className="absolute left-[33px] right-px top-px z-10 h-[31px] overflow-hidden rounded-tr-lg bg-card" role="toolbar" aria-label="Selected rows">
          <div className="flex h-full items-center gap-2 bg-signal-soft px-2 text-[13px]">
            <span className="font-medium tabular-nums">{chosen.length === 1 ? '1 row selected' : `${chosen.length} rows selected`}</span>
            <Button variant="danger" size="sm" className="h-6" onClick={() => void deleteChosen()}>
              <Trash2 /> Delete
            </Button>
            <Button variant="ghost" size="sm" className="ml-auto h-6" onClick={() => setSelected(new Set())}>
              Clear selection
            </Button>
          </div>
        </div>
      )}
    {/* One scroll box for both directions, so the header and frozen rows and columns can stick. */}
    <div ref={scroller} className={cn('overflow-auto overscroll-contain rounded-lg border border-border', inline ? 'max-h-[70vh]' : 'max-h-[calc(100vh-13rem)]')}>
      <div ref={box} className="relative min-w-fit" data-db-table>
        <div data-db-head className="db-fz sticky top-0 z-30 grid h-8 items-center border-b border-border text-[12px] text-muted-foreground [--tint:color-mix(in_oklab,var(--muted)_75%,transparent)]" style={{ gridTemplateColumns: cols }}>
          <div {...fc(0)} className={cn('flex h-8 items-center justify-center', fc(0).className)} title={allOn ? 'Select none' : 'Select all rows'}>
            <Checkbox aria-label="Select all rows" checked={allOn ? true : chosen.length ? 'indeterminate' : false} onCheckedChange={() => setSelected(allOn || chosen.length ? new Set() : new Set(rows.map((r) => r.id)))} />
          </div>
          <div {...fc(1)} className={cn('relative flex h-8 min-w-0', fc(1).className)}>
            <HeaderCell label="Name" icon={Type} sort={view.sort?.prop === 'title' ? view.sort : null} onSort={(desc) => setView({ sort: desc === null ? null : { prop: 'title', desc } })} freeze={colFreeze(1)} />
            <ResizeHandle id="title" view={view} setView={setView} />
          </div>
          {visible.map((c, j) => (
            <ColumnHeader key={c.id} col={c} index={db.schema.indexOf(c)} db={db} rows={rows} sort={view.sort?.prop === c.id ? view.sort : null} view={view} setView={setView} setSchema={setSchema} freeze={colFreeze(j + 2)} cell={fc(j + 2)} />
          ))}
          <button aria-label="Add a column" title="Add a column" onClick={addColumn} className="flex h-8 items-center justify-center border-l border-border hover:bg-hover">
            <Plus className="size-3.5" />
          </button>
        </div>
        {renderRows(virtual, (i) => {
          const r = rows[i]!;
          const fr = frozenRow(i, freeze, offsets);
          return (
          <RowContextMenu key={r.id} row={r} extra={rowActions(i)}>
            <div
              ref={virtual.measure}
              data-index={i}
              data-db-row
              className={cn(
                'group grid min-h-8 items-center border-b border-border bg-[var(--tint)] text-[13px] last:border-b-0 [--tint:transparent] hover:[--tint:color-mix(in_oklab,var(--hover)_50%,transparent)]',
                selected.has(r.id) && '[--tint:var(--signal-soft)] hover:[--tint:var(--signal-soft)]',
                fr.className,
              )}
              style={{ gridTemplateColumns: cols, ...fr.style }}
            >
              <div {...fc(0)} className={cn('flex h-8 items-center justify-center', fc(0).className)}>
                <Checkbox
                  aria-label={`Select ${r.title || 'Untitled'}`}
                  className={cn(!selected.has(r.id) && !chosen.length && 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100')}
                  checked={selected.has(r.id)}
                  onCheckedChange={() => toggle(r.id)}
                />
              </div>
              <div {...fc(1)} className={cn('flex h-8 min-w-0 items-center gap-1 pr-1', fc(1).className)}>
                <PageIcon icon={r.icon} className="size-4" />
                <TitleCell row={r} onCommit={(title) => void change({ op: 'update_page', id: r.id, patch: { title } })} />
                <Button variant="subtle" size="sm" className="h-6 px-1.5 text-[12px] opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => openPeek(r.id)} aria-label={`Open ${r.title || 'Untitled'}`}>
                  <Maximize2 className="!size-3" /> Open
                </Button>
                <RowMenuButton row={r} extra={rowActions(i)} className="opacity-0 group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100" />
              </div>
              {visible.map((c, j) => (
                <div key={c.id} {...fc(j + 2)} className={cn('min-w-0 border-l border-border', fc(j + 2).className)}>
                  <PropEditor def={c} value={r.props[c.id]} onChange={(v) => setProp(r, c.id, v)} onOptions={(o) => setOptions(c.id, o)} className="rounded-none" />
                </div>
              ))}
              <div className="h-8 border-l border-border" />
            </div>
          </RowContextMenu>
          );
        })}
        <button onClick={addRow} className="flex h-8 w-full items-center gap-1.5 border-t border-border px-3 text-[13px] text-faint hover:bg-hover hover:text-muted-foreground">
          <Plus className="size-3.5" /> New row
        </button>
        <div className="grid h-8 items-center border-t border-border text-[12px] text-faint" style={{ gridTemplateColumns: cols }}>
          <span />
          <span className="px-1 tabular-nums">{all.length === 1 ? '1 row' : `${all.length.toLocaleString()} rows`}</span>
          {visible.map((c) => (
            <TotalCell key={c.id} col={c} what={(view.calcs?.[c.id] ?? 'none') as Calc} values={all.map((r) => r.props[c.id])} onPick={(w) => setView({ calcs: { ...view.calcs, [c.id]: w } })} />
          ))}
          <span />
        </div>
      </div>
    </div>
    </div>
  );
}

function TotalCell({ col, what, values, onPick }: { col: PropDef; what: Calc; values: (PropValue | undefined)[]; onPick(w: Calc): void }) {
  const item = 'flex h-8 cursor-default items-center rounded-md px-2 outline-none data-[highlighted]:bg-hover';
  const options = calcsFor(col.kind);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="group/calc flex h-full min-w-0 items-center justify-end gap-1 border-l border-border px-3 outline-none hover:bg-hover" aria-label={`Total for ${col.name}`}>
        {what === 'none' ? (
          <span className="opacity-0 group-hover/calc:opacity-100">Calculate</span>
        ) : (
          <>
            <span className="truncate">{options.find((o) => o[0] === what)?.[1]}</span>
            <span className="font-medium tabular-nums text-foreground">{calc(col.kind, what, values)}</span>
          </>
        )}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={2} className="z-50 w-44 rounded-lg border border-border bg-popover p-1 text-[13px] shadow-lg animate-in fade-in">
          {options.map(([w, label]) => (
            <DropdownMenu.Item key={w} className={cn(item, w === what && 'font-medium text-signal')} onSelect={() => onPick(w)}>
              {label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/* Pagination -------------------------------------------------------------- */

/** Preset rows per page; 0 is All. Any other count can be typed in (Custom). */
const SIZES = [5, 10, 20, 0];
const DEFAULT_SIZE = 20;
const MIN_SIZE = 5;
const MAX_SIZE = 10_000;

function Pager({ total, all, page, pages, size, onPage, onSize }: { total: number; all: number; page: number; pages: number; size: number; onPage(p: number): void; onSize(n: number): void }) {
  const preset = SIZES.includes(size);
  const [custom, setCustom] = useState(!preset);
  const [draft, setDraft] = useState(String(size || ''));
  useEffect(() => {
    setDraft(String(size || ''));
    if (!SIZES.includes(size)) setCustom(true);
  }, [size]);
  // A table that fits in the smallest page needs no pager.
  if (all <= MIN_SIZE) return null;
  const commit = () => {
    const n = Math.round(Number(draft));
    if (Number.isFinite(n) && n >= 1) onSize(Math.min(n, MAX_SIZE));
    else setDraft(String(size || ''));
  };
  const from = total ? page * (size || total) + 1 : 0;
  const to = size ? Math.min(total, (page + 1) * size) : total;
  return (
    <div className="mt-1.5 flex h-8 items-center gap-2 text-[12px] text-muted-foreground">
      <span className="tabular-nums">
        {from.toLocaleString()}–{to.toLocaleString()} of {total.toLocaleString()}
        {total !== all && <span className="text-faint"> (filtered from {all.toLocaleString()})</span>}
      </span>
      <div className="ml-auto flex items-center gap-1">
        <span className="text-faint">Rows per page</span>
        <Select
          aria-label="Rows per page"
          className="h-7 w-24"
          value={custom ? 'custom' : String(size)}
          onChange={(e) => {
            if (e.target.value === 'custom') return setCustom(true);
            setCustom(false);
            onSize(Number(e.target.value));
          }}
        >
          {SIZES.map((n) => (
            <option key={n} value={String(n)}>
              {n || 'All'}
            </option>
          ))}
          <option value="custom">Custom</option>
        </Select>
        {custom && (
          <Input
            aria-label="Custom rows per page"
            type="number"
            min={1}
            max={MAX_SIZE}
            className="h-7 w-16 px-2 tabular-nums"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') commit();
            }}
          />
        )}
        <Button variant="ghost" size="icon" aria-label="First page" disabled={page === 0} onClick={() => onPage(0)}>
          <ChevronsLeft />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Previous page" disabled={page === 0} onClick={() => onPage(page - 1)}>
          <ChevronLeft />
        </Button>
        <span className="w-16 text-center tabular-nums">
          {page + 1} / {pages}
        </span>
        <Button variant="ghost" size="icon" aria-label="Next page" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>
          <ChevronRight />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Last page" disabled={page >= pages - 1} onClick={() => onPage(pages - 1)}>
          <ChevronsRight />
        </Button>
      </div>
    </div>
  );
}

/* Calendar ----------------------------------------------------------------- */

function CalendarLayout({ db, rows, view, setView, setProp, addRow }: { db: Page; rows: Page[]; view: DbView; setView(p: Partial<DbView>): void; setProp(r: Page, k: string, v: PropValue): void; addRow(p: Record<string, PropValue>): Promise<unknown> }) {
  const { openPeek } = useApp();
  const dates = db.schema.filter((c) => c.kind === 'date');
  const col = dates.find((c) => c.id === view.date_prop) ?? dates[0];
  if (!col)
    return (
      <Empty icon={Calendar} title="No date column">
        Add a Date column in the table to place rows on a calendar.
      </Empty>
    );
  const status = db.schema.find((c) => c.kind === 'status' || c.kind === 'select');
  const toneOf = (r: Page) => {
    const name = status ? r.props[status.id] : null;
    const color = status?.options.find((o) => o.name === name)?.color;
    return color ? `${hueBg[color]} ${hueText[color]}` : undefined;
  };
  const items = rows.filter((r) => typeof r.props[col.id] === 'string' && r.props[col.id]).map((r) => ({ id: r.id, date: String(r.props[col.id]).slice(0, 10), title: r.title, tone: toneOf(r) }));
  return (
    <MonthCalendar
      items={items}
      onOpen={(it) => openPeek(it.id)}
      wrapItem={(it, chip) => {
        const r = rows.find((x) => x.id === it.id);
        return r ? <RowContextMenu row={r}>{chip}</RowContextMenu> : chip;
      }}
      onMove={(it, date) => {
        const r = rows.find((x) => x.id === it.id);
        if (r) setProp(r, col.id, date);
      }}
      onAdd={(date) => void addRow({ [col.id]: date }).then((r) => (r as { id?: string } | undefined)?.id && openPeek((r as { id: string }).id))}
      header={
        dates.length > 1 && (
          <Select aria-label="Date column" className="h-7 w-40" value={col.id} onChange={(e) => setView({ date_prop: e.target.value })}>
            {dates.map((d) => (
              <option key={d.id} value={d.id}>
                By {d.name}
              </option>
            ))}
          </Select>
        )
      }
    />
  );
}

function TitleCell({ row, onCommit }: { row: Page; onCommit(t: string): void }) {
  const [t, setT] = useState(row.title);
  return (
    <input
      aria-label="Row name"
      value={t}
      placeholder="Untitled"
      onChange={(e) => setT(e.target.value)}
      onBlur={() => t !== row.title && onCommit(t)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className="h-7 min-w-0 flex-1 rounded bg-transparent px-1 font-medium outline-none placeholder:font-normal placeholder:text-faint focus:bg-card"
    />
  );
}

const menuItem = 'flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-hover [&_svg]:size-4 [&_svg]:text-muted-foreground';
const menuPanel = 'z-50 w-52 rounded-lg border border-border bg-popover p-1 text-[13px] shadow-lg animate-in fade-in';

/** The Name column header: click to cycle the sort, right-click for sort and freeze. */
function HeaderCell({ label, icon: Icon, sort, onSort, freeze }: { label: string; icon: typeof Type; sort: { desc: boolean } | null; onSort(desc: boolean | null): void; freeze: { frozen: boolean; toggle(): void } }) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <button onClick={() => onSort(sort === null ? false : sort.desc ? null : true)} className="flex h-8 min-w-0 flex-1 items-center gap-1.5 px-3 text-left hover:bg-hover" title="Sort (right-click for more)">
          <Icon className="size-3.5 shrink-0" />
          <span className="truncate">{label}</span>
          {freeze.frozen && <Pin className="size-3 shrink-0 text-faint" />}
          {sort && (sort.desc ? <ArrowDown className="size-3 shrink-0" /> : <ArrowUp className="size-3 shrink-0" />)}
        </button>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={menuPanel}>
          <ContextMenu.Item className={menuItem} onSelect={() => onSort(false)}>
            <ArrowUp /> Sort ascending
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItem} onSelect={() => onSort(true)}>
            <ArrowDown /> Sort descending
          </ContextMenu.Item>
          {sort && (
            <ContextMenu.Item className={menuItem} onSelect={() => onSort(null)}>
              <X /> Clear sort
            </ContextMenu.Item>
          )}
          <ContextMenu.Separator className="my-1 h-px bg-border" />
          <ContextMenu.Item className={menuItem} onSelect={freeze.toggle}>
            {freeze.frozen ? <PinOff /> : <Pin />} {freeze.frozen ? 'Unfreeze columns' : 'Freeze Name column'}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/* Board ------------------------------------------------------------------ */

function Board({ db, rows, view, setView, setProp, addRow }: { db: Page; rows: Page[]; view: DbView; setView(p: Partial<DbView>): void; setProp(r: Page, k: string, v: PropValue): void; addRow(p: Record<string, PropValue>): Promise<unknown> }) {
  const { openPeek } = useApp();
  const groupable = db.schema.filter((c) => c.kind === 'status' || c.kind === 'select');
  const group = groupable.find((c) => c.id === view.group_by) ?? groupable[0];
  const [over, setOver] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  if (!group)
    return (
      <Empty icon={Kanban} title="Nothing to group by">
        Add a Status or Select column in the table to see a board.
      </Empty>
    );
  const lanes = [{ key: '', option: null as SelectOption | null }, ...group.options.map((o) => ({ key: o.name, option: o as SelectOption | null }))];
  const cardProps = db.schema.filter((c) => c.id !== group.id && c.kind !== 'text').slice(0, 3);
  return (
    <div>
      {groupable.length > 1 && (
        <div className="mb-2 flex items-center gap-1 text-[12px] text-muted-foreground">
          Group by
          {groupable.map((c) => (
            <Button key={c.id} size="sm" variant={c.id === group.id ? 'subtle' : 'ghost'} className="h-6" onClick={() => setView({ group_by: c.id })}>
              {c.name}
            </Button>
          ))}
        </div>
      )}
      <div className="flex gap-3 overflow-x-auto pb-2">
        {lanes.map(({ key, option }) => {
          const items = rows.filter((r) => (r.props[group.id] ?? '') === key || (!key && !group.options.some((o) => o.name === r.props[group.id])));
          if (!key && !items.length) return null;
          return (
            <div
              key={key || 'none'}
              onDragOver={(e) => (e.preventDefault(), setOver(key))}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                const row = rows.find((r) => r.id === dragId);
                if (row && (row.props[group.id] ?? '') !== key) setProp(row, group.id, key || null);
                setDragId(null);
              }}
              className={cn('flex w-60 shrink-0 flex-col gap-1.5 rounded-lg p-1.5', over === key ? 'bg-signal-soft' : 'bg-muted/60')}
            >
              <div className="flex h-7 items-center gap-2 px-1">
                {option ? <Pill tone={option.color}>{option.name}</Pill> : <span className="text-[12px] text-muted-foreground">No {group.name.toLowerCase()}</span>}
                <span className="text-[11.5px] tabular-nums text-faint">{items.length}</span>
              </div>
              {items.map((r) => (
                <RowContextMenu key={r.id} row={r}>
                <button
                  draggable
                  onDragStart={(e) => (setDragId(r.id), (e.dataTransfer.effectAllowed = 'move'))}
                  onDragEnd={() => setDragId(null)}
                  onClick={() => openPeek(r.id)}
                  className={cn('flex flex-col gap-1.5 rounded-md border border-border bg-card p-2 text-left text-[13px] shadow-xs hover:bg-hover', dragId === r.id && 'opacity-50')}
                >
                  <span className={cn('flex items-center gap-1.5 font-medium', !r.title && 'text-faint')}>
                    {r.icon && <PageIcon icon={r.icon} className="size-3.5" />}
                    <span className="line-clamp-2">{r.title || 'Untitled'}</span>
                  </span>
                  {cardProps.some((c) => r.props[c.id] != null && r.props[c.id] !== '') && (
                    <span className="flex flex-wrap items-center gap-1 text-[12px] text-muted-foreground">
                      {cardProps.map((c) => (
                        <PropValueView key={c.id} def={c} value={r.props[c.id]} />
                      ))}
                    </span>
                  )}
                </button>
                </RowContextMenu>
              ))}
              <button onClick={() => void addRow(key ? { [group.id]: key } : {})} className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] text-faint hover:bg-hover hover:text-muted-foreground">
                <Plus className="size-3.5" /> New
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
