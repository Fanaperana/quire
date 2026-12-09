// A database column's header: click for its menu (name, type, options, sort, insert, duplicate,
// move, hide, delete), drag its right edge to resize. Type changes convert the existing values.
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowLeftToLine, ArrowRightToLine, Columns3, Copy, EyeOff, ListChecks, Pin, PinOff, Plus, Trash2, X } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useRef, useState, type CSSProperties } from 'react';
import { KIND_ICON, KIND_LABEL } from '@/components/props';
import { Pill } from '@/components/ui';
import { api, type DbView, type Hue, type Page, type PropDef, type PropKind, type PropValue, type SelectOption } from '@/lib/api';
import { HUES, hueBg, hueText } from '@/lib/icons';
import { useApp } from '@/lib/store';
import { useConfirm } from '@/lib/confirm';
import { useToast } from '@/lib/toast';
import { cn, message } from '@/lib/utils';

const KINDS: PropKind[] = ['text', 'number', 'select', 'multi_select', 'status', 'date', 'checkbox', 'person', 'url'];
const CHOICE = (k: PropKind) => k === 'select' || k === 'status' || k === 'multi_select';
const item = 'flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-hover data-[disabled]:opacity-40 [&_svg]:size-4 [&_svg]:text-muted-foreground';
const panel = 'z-50 rounded-lg border border-border bg-popover p-1 text-[13px] shadow-lg animate-in fade-in';

const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

function asList(v: PropValue | undefined): string[] {
  if (v === undefined || v === null || v === '') return [];
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  if (typeof v === 'boolean') return [];
  return String(v)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** A value of kind `from` as kind `to` (null when it has no meaning there). */
export function convertValue(v: PropValue | undefined, from: PropKind, to: PropKind): PropValue {
  if (v === undefined || v === null || v === '') return null;
  const text = Array.isArray(v) ? v.join(', ') : String(v);
  switch (to) {
    case 'text':
    case 'person':
    case 'url':
      return from === 'checkbox' ? (v ? 'Yes' : null) : text;
    case 'number': {
      const n = Number(Array.isArray(v) ? v[0] : v);
      return typeof v === 'boolean' || !Number.isFinite(n) ? null : n;
    }
    case 'checkbox':
      return typeof v === 'boolean' ? v : !['', '0', 'no', 'false'].includes(text.toLowerCase());
    case 'date':
      return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
    case 'multi_select':
      return asList(v).length ? asList(v) : null;
    case 'select':
    case 'status':
      return asList(v)[0] ?? (typeof v === 'boolean' ? (v ? 'Yes' : null) : null);
  }
}

export function ColumnHeader({ col, index, db, rows, sort, view, setView, setSchema, freeze, cell }: {
  col: PropDef;
  index: number;
  db: Page;
  rows: Page[];
  sort: { desc: boolean } | null;
  view: DbView;
  setView(p: Partial<DbView>): void;
  setSchema(s: PropDef[]): void;
  /** Freeze every column up to this one (or unfreeze when this is the frozen edge). */
  freeze: { frozen: boolean; toggle(): void };
  /** Sticky class and offset when this column is frozen. */
  cell: { className?: string; style?: CSSProperties };
}) {
  const [open, setOpen] = useState(false);
  const { refresh } = useApp();
  const toast = useToast();
  const [name, setName] = useState(col.name);
  const Icon = KIND_ICON[col.kind];

  /** Rewrite this column's values on many rows in one change (one save, one activity line). */
  const rewrite = async (colId: string, f: (v: PropValue | undefined, r: Page) => PropValue | undefined) => {
    const changes: Record<string, Record<string, PropValue>> = {};
    for (const r of rows) {
      const next = f(r.props[col.id], r);
      if (next === undefined || JSON.stringify(next) === JSON.stringify(r.props[colId] ?? null)) continue;
      changes[r.id] = { [colId]: next };
    }
    if (!Object.keys(changes).length) return;
    try {
      await api.apply({ op: 'update_rows', database: db.id, rows: changes });
    } catch (e) {
      toast(message(e), 'error');
    }
    refresh();
  };

  const update = (patch: Partial<PropDef>) => setSchema(db.schema.map((c) => (c.id === col.id ? { ...c, ...patch } : c)));

  const changeKind = async (to: PropKind) => {
    if (to === col.kind) return;
    let options = col.options;
    if (CHOICE(to)) {
      // Existing values become the options (status keeps its list if it already has one).
      const seen = new Map(options.map((o) => [o.name, o]));
      for (const r of rows) for (const n of asList(convertValue(r.props[col.id], col.kind, 'multi_select'))) if (!seen.has(n)) seen.set(n, { name: n, color: HUES[(seen.size + 1) % HUES.length]! });
      options = [...seen.values()];
    }
    setSchema(db.schema.map((c) => (c.id === col.id ? { ...c, kind: to, options } : c)));
    await rewrite(col.id, (v) => convertValue(v, col.kind, to));
  };

  const insert = (at: number) => {
    const s = [...db.schema];
    s.splice(at, 0, { id: newId(), name: `Column ${db.schema.length + 1}`, kind: 'text', options: [] });
    setSchema(s);
  };

  const duplicate = async () => {
    const id = newId();
    const s = [...db.schema];
    s.splice(index + 1, 0, { ...col, id, name: `${col.name} copy` });
    setSchema(s);
    await rewrite(id, (v) => (v === undefined ? undefined : v));
  };

  const move = (d: -1 | 1) => {
    const s = [...db.schema];
    const j = index + d;
    if (j < 0 || j >= s.length) return;
    [s[index], s[j]] = [s[j]!, s[index]!];
    setSchema(s);
  };

  const confirm = useConfirm();
  const remove = async () => {
    const ok = await confirm({ title: `Delete the column "${col.name}"?`, body: 'The column and its value in every row go away. You can get them back from the database history.', action: 'Delete column' });
    if (!ok) return;
    setSchema(db.schema.filter((c) => c.id !== col.id));
    if (view.hidden?.includes(col.id)) setView({ hidden: view.hidden.filter((h) => h !== col.id) });
  };

  return (
    <div style={cell.style} className={cn('relative flex h-8 min-w-0 border-l border-border', cell.className)}>
      <DropdownMenu.Root
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o && name.trim() && name !== col.name) update({ name: name.trim() });
        }}
      >
        <DropdownMenu.Trigger
          // Right-click opens the same menu as a click.
          onContextMenu={(e) => {
            e.preventDefault();
            setOpen(true);
          }}
          className="flex h-8 min-w-0 flex-1 items-center gap-1.5 px-3 text-left outline-none hover:bg-hover data-[state=open]:bg-hover"
          aria-label={`Column ${col.name}`}
        >
          <Icon className="size-3.5 shrink-0" />
          <span className="truncate">{col.name}</span>
          {freeze.frozen && <Pin className="size-3 shrink-0 text-faint" aria-label="Frozen up to here" />}
          {sort && (sort.desc ? <ArrowDown className="size-3 shrink-0" /> : <ArrowUp className="size-3 shrink-0" />)}
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="start" sideOffset={2} className={cn(panel, 'w-60')}>
            <input
              aria-label="Column name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' && name.trim()) update({ name: name.trim() });
              }}
              className="mb-1 h-8 w-full rounded-md border border-input bg-card px-2 outline-none focus:border-ring"
            />
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger className={item}>
                <Columns3 /> Type
                <span className="ml-auto text-[12px] text-faint">{KIND_LABEL[col.kind]}</span>
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent sideOffset={4} className={cn(panel, 'w-48')}>
                  {KINDS.map((k) => {
                    const KI = KIND_ICON[k];
                    return (
                      <DropdownMenu.Item key={k} className={cn(item, k === col.kind && 'font-medium text-signal')} onSelect={() => void changeKind(k)}>
                        <KI /> {KIND_LABEL[k]}
                      </DropdownMenu.Item>
                    );
                  })}
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
            {CHOICE(col.kind) && (
              <DropdownMenu.Sub>
                <DropdownMenu.SubTrigger className={item}>
                  <ListChecks /> Edit options
                  <span className="ml-auto text-[12px] tabular-nums text-faint">{col.options.length}</span>
                </DropdownMenu.SubTrigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.SubContent sideOffset={4} className={cn(panel, 'w-72')}>
                    <OptionsEditor
                      col={col}
                      onChange={(options) => update({ options })}
                      onRename={(from, to) => {
                        update({ options: col.options.map((o) => (o.name === from ? { ...o, name: to } : o)) });
                        void rewrite(col.id, (v) => (Array.isArray(v) ? (v.includes(from) ? v.map((x) => (x === from ? to : x)) : undefined) : v === from ? to : undefined));
                      }}
                      onRemove={async (n) => {
                        if (!(await confirm({ title: `Remove the option "${n}"?`, body: 'It is cleared from every row that has it. You can get it back from the database history.', action: 'Remove option' }))) return;
                        update({ options: col.options.filter((o) => o.name !== n) });
                        void rewrite(col.id, (v) => (Array.isArray(v) ? (v.includes(n) ? v.filter((x) => x !== n) : undefined) : v === n ? null : undefined));
                      }}
                    />
                  </DropdownMenu.SubContent>
                </DropdownMenu.Portal>
              </DropdownMenu.Sub>
            )}
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            <DropdownMenu.Item className={item} onSelect={() => setView({ sort: { prop: col.id, desc: false } })}>
              <ArrowUp /> Sort ascending
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={() => setView({ sort: { prop: col.id, desc: true } })}>
              <ArrowDown /> Sort descending
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            <DropdownMenu.Item className={item} onSelect={() => insert(index)}>
              <ArrowLeftToLine /> Insert column left
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={() => insert(index + 1)}>
              <ArrowRightToLine /> Insert column right
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={() => void duplicate()}>
              <Copy /> Duplicate column
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} disabled={index === 0} onSelect={() => move(-1)}>
              <ArrowLeft /> Move left
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} disabled={index === db.schema.length - 1} onSelect={() => move(1)}>
              <ArrowRight /> Move right
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={() => setView({ hidden: [...(view.hidden ?? []), col.id] })}>
              <EyeOff /> Hide column
            </DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={freeze.toggle}>
              {freeze.frozen ? <PinOff /> : <Pin />} {freeze.frozen ? 'Unfreeze columns' : 'Freeze up to this column'}
            </DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            <DropdownMenu.Item className={cn(item, 'text-red [&_svg]:text-red')} onSelect={() => void remove()}>
              <Trash2 /> Delete column
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <ResizeHandle id={col.id} view={view} setView={setView} />
    </div>
  );
}

/** Drag a column's right edge; the width is saved in the database view. */
export function ResizeHandle({ id, view, setView }: { id: string; view: DbView; setView(p: Partial<DbView>): void }) {
  const drag = useRef<{ x: number; w: number; el: HTMLElement } | null>(null);
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize column"
      title="Drag to resize, double-click to reset"
      onPointerDown={(e) => {
        const cell = (e.currentTarget.parentElement as HTMLElement);
        drag.current = { x: e.clientX, w: cell.getBoundingClientRect().width, el: cell };
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const w = Math.max(80, Math.round(d.w + e.clientX - d.x));
        // Live feedback without saving on every move: set the grid column on all rows.
        d.el.closest<HTMLElement>('[data-db-table]')?.style.setProperty(`--col-${id}`, `${w}px`);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (!d) return;
        const w = Math.max(80, Math.round(d.w + e.clientX - d.x));
        setView({ widths: { ...view.widths, [id]: w } });
      }}
      onDoubleClick={() => {
        const rest = { ...view.widths };
        delete rest[id];
        setView({ widths: rest });
      }}
      className="absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize hover:bg-signal/40"
    />
  );
}

function OptionsEditor({ col, onChange, onRename, onRemove }: { col: PropDef; onChange(o: SelectOption[]): void; onRename(from: string, to: string): void; onRemove(name: string): void }) {
  const [adding, setAdding] = useState('');
  const add = () => {
    const n = adding.trim();
    if (!n || col.options.some((o) => o.name === n)) return;
    onChange([...col.options, { name: n, color: HUES[(col.options.length + 1) % HUES.length]! }]);
    setAdding('');
  };
  return (
    <div onKeyDown={(e) => e.stopPropagation()}>
      <div className="max-h-72 space-y-0.5 overflow-auto">
        {col.options.map((o) => (
          <OptionRow key={o.name} option={o} onColor={(color) => onChange(col.options.map((x) => (x.name === o.name ? { ...x, color } : x)))} onRename={(to) => onRename(o.name, to)} onRemove={() => onRemove(o.name)} taken={(n) => col.options.some((x) => x.name === n && x.name !== o.name)} />
        ))}
        {!col.options.length && <div className="px-2 py-1.5 text-faint">No options yet.</div>}
      </div>
      <div className="mt-1 flex items-center gap-1 border-t border-border pt-1">
        <input
          aria-label="New option"
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
          placeholder="Add an option…"
          className="h-7 min-w-0 flex-1 rounded-md border border-input bg-card px-2 outline-none placeholder:text-faint focus:border-ring"
        />
        <button aria-label="Add option" onClick={add} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground">
          <Plus className="size-4" />
        </button>
      </div>
      {col.kind === 'status' && <p className="px-2 pt-1 text-[11px] text-faint">The last option means done (rows with it count as done tasks).</p>}
    </div>
  );
}

function OptionRow({ option, onColor, onRename, onRemove, taken }: { option: SelectOption; onColor(c: Hue): void; onRename(to: string): void; onRemove(): void; taken(n: string): boolean }) {
  const [text, setText] = useState(option.name);
  const [picking, setPicking] = useState(false);
  const commit = () => {
    const t = text.trim();
    if (t && t !== option.name && !taken(t)) onRename(t);
    else setText(option.name);
  };
  return (
    <div className="rounded-md px-1 py-0.5 hover:bg-hover/60">
      <div className="flex items-center gap-1">
        <button aria-label={`Colour of ${option.name}`} title="Colour" onClick={() => setPicking(!picking)} className={cn('size-5 shrink-0 rounded', hueBg[option.color])}>
          <span className={cn('mx-auto block size-2 rounded-full bg-current', hueText[option.color])} />
        </button>
        <input
          aria-label={`Rename ${option.name}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          className="h-7 min-w-0 flex-1 rounded bg-transparent px-1.5 outline-none focus:bg-card focus:ring-1 focus:ring-ring"
        />
        <Pill tone={option.color} className="hidden max-w-20 sm:inline-flex">
          {option.name}
        </Pill>
        <button aria-label={`Remove ${option.name}`} title="Remove (clears it from rows)" onClick={onRemove} className="flex size-6 shrink-0 items-center justify-center rounded text-faint hover:bg-hover hover:text-red">
          <X className="size-3.5" />
        </button>
      </div>
      {picking && (
        <div className="flex gap-1 px-6 pb-1 pt-1">
          {HUES.map((h) => (
            <button key={h} aria-label={`Colour ${h}`} onClick={() => (onColor(h), setPicking(false))} className={cn('flex size-5 items-center justify-center rounded', hueBg[h], option.color === h && 'ring-2 ring-ring/60')}>
              <span className={cn('size-2 rounded-full bg-current', hueText[h])} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
