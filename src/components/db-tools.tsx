// Database tools: filter rules, hidden columns and column totals. Settings live in the
// database's `view`, so every place that shows the database (its page, inline blocks) agrees.
import { Eye, EyeOff, Filter, Plus, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { DateField } from '@/components/calendar';
import { KIND_ICON } from '@/components/props';
import { Button, Select } from '@/components/ui';
import type { DbFilter, DbView, Page, PropDef, PropValue } from '@/lib/api';
import { cn, day } from '@/lib/utils';

type Op = DbFilter['op'];

const TEXT_OPS: [Op, string][] = [
  ['contains', 'contains'],
  ['is', 'is'],
  ['empty', 'is empty'],
  ['not_empty', 'is not empty'],
];
const OPS: Record<PropDef['kind'] | 'title', [Op, string][]> = {
  title: TEXT_OPS,
  text: TEXT_OPS,
  person: TEXT_OPS,
  url: TEXT_OPS,
  number: [
    ['eq', '='],
    ['neq', '≠'],
    ['gt', '>'],
    ['lt', '<'],
    ['empty', 'is empty'],
    ['not_empty', 'is not empty'],
  ],
  select: [
    ['is', 'is'],
    ['is_not', 'is not'],
    ['empty', 'is empty'],
    ['not_empty', 'is not empty'],
  ],
  status: [
    ['is', 'is'],
    ['is_not', 'is not'],
  ],
  multi_select: [
    ['contains', 'contains'],
    ['not_contains', 'does not contain'],
    ['empty', 'is empty'],
  ],
  date: [
    ['is', 'is'],
    ['before', 'is before'],
    ['after', 'is after'],
    ['empty', 'is empty'],
    ['not_empty', 'is not empty'],
  ],
  checkbox: [
    ['checked', 'is checked'],
    ['unchecked', 'is not checked'],
  ],
};

const NO_VALUE: Op[] = ['empty', 'not_empty', 'checked', 'unchecked'];

const isEmpty = (v: PropValue | undefined) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);

/** Rows that pass every filter (they are ANDed). */
export function applyFilters(db: Page, rows: Page[], filters: DbFilter[] | undefined): Page[] {
  if (!filters?.length) return rows;
  return rows.filter((r) =>
    filters.every((f) => {
      const col = db.schema.find((c) => c.id === f.prop);
      if (!col && f.prop !== 'title') return true;
      const v: PropValue | undefined = f.prop === 'title' ? r.title : r.props[f.prop];
      const want = (f.value ?? '').toLowerCase();
      const s = Array.isArray(v) ? v.join(' ') : v == null ? '' : String(v);
      switch (f.op) {
        case 'empty':
          return isEmpty(v);
        case 'not_empty':
          return !isEmpty(v);
        case 'checked':
          return v === true;
        case 'unchecked':
          return v !== true;
        case 'contains':
          return Array.isArray(v) ? v.some((x) => x.toLowerCase() === want) || !want : s.toLowerCase().includes(want);
        case 'not_contains':
          return Array.isArray(v) ? !v.some((x) => x.toLowerCase() === want) : !s.toLowerCase().includes(want);
        case 'is':
          return col?.kind === 'date' ? s.slice(0, 10) === f.value : s.toLowerCase() === want;
        case 'is_not':
          return s.toLowerCase() !== want;
        case 'eq':
          return Number(v) === Number(f.value) && !isEmpty(v);
        case 'neq':
          return Number(v) !== Number(f.value);
        case 'gt':
          return !isEmpty(v) && Number(v) > Number(f.value);
        case 'lt':
          return !isEmpty(v) && Number(v) < Number(f.value);
        case 'before':
          return !isEmpty(v) && s.slice(0, 10) < (f.value ?? '');
        case 'after':
          return !isEmpty(v) && s.slice(0, 10) > (f.value ?? '');
        default:
          return true;
      }
    }),
  );
}

export function FilterButton({ db, view, setView }: { db: Page; view: DbView; setView(p: Partial<DbView>): void }) {
  const filters = view.filters ?? [];
  const props: { id: string; name: string; kind: PropDef['kind'] | 'title' }[] = [{ id: 'title', name: 'Name', kind: 'title' }, ...db.schema.map((c) => ({ id: c.id, name: c.name, kind: c.kind }))];
  const set = (next: DbFilter[]) => setView({ filters: next });
  const update = (i: number, patch: Partial<DbFilter>) => set(filters.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button variant={filters.length ? 'subtle' : 'ghost'} size="sm" className={cn(filters.length > 0 && 'text-signal')}>
          <Filter /> Filter{filters.length ? ` ${filters.length}` : ''}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={4} className="z-50 w-[460px] rounded-lg border border-border bg-popover p-2 text-[13px] shadow-lg animate-in fade-in">
          {filters.length === 0 && <div className="px-1 py-2 text-muted-foreground">No filters. Rows that match every filter are shown.</div>}
          <div className="space-y-1.5">
            {filters.map((f, i) => {
              const p = props.find((x) => x.id === f.prop) ?? props[0]!;
              const col = db.schema.find((c) => c.id === f.prop);
              const ops = OPS[p.kind];
              return (
                <div key={i} className="flex items-center gap-1.5">
                  <span className="w-10 shrink-0 text-right text-[12px] text-faint">{i === 0 ? 'Where' : 'and'}</span>
                  <Select aria-label="Column" className="h-7 w-32" value={f.prop} onChange={(e) => {
                    const np = props.find((x) => x.id === e.target.value)!;
                    update(i, { prop: np.id, op: OPS[np.kind][0]![0], value: '' });
                  }}>
                    {props.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </Select>
                  <Select aria-label="Condition" className="h-7 w-32" value={f.op} onChange={(e) => update(i, { op: e.target.value as Op })}>
                    {ops.map(([o, l]) => (
                      <option key={o} value={o}>
                        {l}
                      </option>
                    ))}
                  </Select>
                  {!NO_VALUE.includes(f.op) &&
                    (col && (col.kind === 'select' || col.kind === 'status' || col.kind === 'multi_select') ? (
                      <Select aria-label="Value" className="h-7 min-w-0 flex-1" value={f.value ?? ''} onChange={(e) => update(i, { value: e.target.value })}>
                        <option value="">Choose…</option>
                        {col.options.map((o) => (
                          <option key={o.name} value={o.name}>
                            {o.name}
                          </option>
                        ))}
                      </Select>
                    ) : col?.kind === 'date' ? (
                      <DateField label="Value" value={f.value || null} onChange={(d) => update(i, { value: d ?? '' })} className="h-7 min-w-0 flex-1" />
                    ) : (
                      <input
                        aria-label="Value"
                        type={col?.kind === 'number' ? 'number' : 'text'}
                        value={f.value ?? ''}
                        onChange={(e) => update(i, { value: e.target.value })}
                        className="h-7 min-w-0 flex-1 rounded-md border border-input bg-card px-2 outline-none focus:border-ring [color-scheme:light] dark:[color-scheme:dark]"
                      />
                    ))}
                  {NO_VALUE.includes(f.op) && <span className="flex-1" />}
                  <Button variant="ghost" size="icon-sm" aria-label="Remove filter" onClick={() => set(filters.filter((_, j) => j !== i))}>
                    <X />
                  </Button>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex items-center gap-1 border-t border-border pt-2">
            <Button variant="ghost" size="sm" onClick={() => set([...filters, { prop: 'title', op: 'contains', value: '' }])}>
              <Plus /> Add a filter
            </Button>
            {filters.length > 0 && (
              <Button variant="ghost" size="sm" className="ml-auto" onClick={() => set([])}>
                Clear all
              </Button>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function PropertiesButton({ db, view, setView }: { db: Page; view: DbView; setView(p: Partial<DbView>): void }) {
  const hidden = new Set(view.hidden ?? []);
  const toggle = (id: string) => {
    const n = new Set(hidden);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setView({ hidden: [...n] });
  };
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button variant={hidden.size ? 'subtle' : 'ghost'} size="sm">
          <EyeOff /> Properties{hidden.size ? ` (${hidden.size} hidden)` : ''}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={4} className="z-50 w-60 rounded-lg border border-border bg-popover p-1 text-[13px] shadow-lg animate-in fade-in">
          {db.schema.map((c) => {
            const Icon = KIND_ICON[c.kind];
            const off = hidden.has(c.id);
            return (
              <button key={c.id} onClick={() => toggle(c.id)} className="flex h-8 w-full items-center gap-2 rounded-md px-2 hover:bg-hover" aria-pressed={!off}>
                <Icon className="size-3.5 text-muted-foreground" />
                <span className={cn('min-w-0 flex-1 truncate text-left', off && 'text-faint')}>{c.name}</span>
                {off ? <EyeOff className="size-3.5 text-faint" /> : <Eye className="size-3.5 text-muted-foreground" />}
              </button>
            );
          })}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/* Column totals ------------------------------------------------------------ */

export type Calc = 'none' | 'filled' | 'empty' | 'percent_filled' | 'sum' | 'avg' | 'min' | 'max' | 'checked' | 'percent_checked' | 'earliest' | 'latest';

export function calcsFor(kind: PropDef['kind']): [Calc, string][] {
  const base: [Calc, string][] = [
    ['none', 'None'],
    ['filled', 'Filled'],
    ['empty', 'Empty'],
    ['percent_filled', 'Percent filled'],
  ];
  if (kind === 'number')
    return [
      ...base,
      ['sum', 'Sum'],
      ['avg', 'Average'],
      ['min', 'Min'],
      ['max', 'Max'],
    ];
  if (kind === 'checkbox')
    return [
      ['none', 'None'],
      ['checked', 'Checked'],
      ['percent_checked', 'Percent checked'],
    ];
  if (kind === 'date')
    return [
      ...base,
      ['earliest', 'Earliest'],
      ['latest', 'Latest'],
    ];
  return base;
}

export function calc(kind: PropDef['kind'], what: Calc, values: (PropValue | undefined)[]): string {
  const filled = values.filter((v) => !isEmpty(v));
  const nums = filled.map(Number).filter((n) => Number.isFinite(n));
  const round = (n: number) => (Math.round(n * 100) / 100).toLocaleString();
  const pct = (n: number) => (values.length ? `${Math.round((n / values.length) * 100)}%` : '0%');
  switch (what) {
    case 'filled':
      return String(filled.length);
    case 'empty':
      return String(values.length - filled.length);
    case 'percent_filled':
      return pct(filled.length);
    case 'sum':
      return round(nums.reduce((a, b) => a + b, 0));
    case 'avg':
      return nums.length ? round(nums.reduce((a, b) => a + b, 0) / nums.length) : '–';
    case 'min':
      return nums.length ? round(Math.min(...nums)) : '–';
    case 'max':
      return nums.length ? round(Math.max(...nums)) : '–';
    case 'checked':
      return String(values.filter((v) => v === true).length);
    case 'percent_checked':
      return pct(values.filter((v) => v === true).length);
    case 'earliest':
    case 'latest': {
      const d = filled.map((v) => String(v).slice(0, 10)).sort();
      return d.length ? day(what === 'earliest' ? d[0]! : d[d.length - 1]!) : '–';
    }
    default:
      return '';
  }
  void kind;
}
