// Database values: how each column kind shows and edits. Used by the table, the board and the
// properties of a row page.
import { Calendar, CheckSquare, CircleDot, Hash, Link2, List, Tags, Type, User, X, type LucideIcon } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pill } from '@/components/ui';
import type { Hue, PropDef, PropKind, PropValue, SelectOption } from '@/lib/api';
import { HUES } from '@/lib/icons';
import { cn, day } from '@/lib/utils';

export const KIND_ICON: Record<PropKind, LucideIcon> = {
  text: Type,
  number: Hash,
  select: CircleDot,
  multi_select: Tags,
  status: List,
  date: Calendar,
  checkbox: CheckSquare,
  person: User,
  url: Link2,
};

export const KIND_LABEL: Record<PropKind, string> = {
  text: 'Text',
  number: 'Number',
  select: 'Select',
  multi_select: 'Multi-select',
  status: 'Status',
  date: 'Date',
  checkbox: 'Checkbox',
  person: 'Person',
  url: 'URL',
};

const optionColor = (def: PropDef, name: string): Hue => def.options.find((o) => o.name === name)?.color ?? 'gray';

/** Read-only value, as it shows in a table cell or a board card. */
export function PropValueView({ def, value }: { def: PropDef; value: PropValue | undefined }) {
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) return null;
  switch (def.kind) {
    case 'select':
    case 'status':
      return <Pill tone={optionColor(def, String(value))}>{String(value)}</Pill>;
    case 'multi_select':
      return (
        <span className="flex min-w-0 gap-1 overflow-hidden">
          {(value as string[]).map((v) => (
            <Pill key={v} tone={optionColor(def, v)}>
              {v}
            </Pill>
          ))}
        </span>
      );
    case 'date': {
      const d = String(value);
      const late = d < new Date().toISOString().slice(0, 10);
      return <span className={cn('tabular-nums', late && 'text-red')}>{day(d)}</span>;
    }
    case 'checkbox':
      return <span className={cn('inline-flex size-4 items-center justify-center rounded-[3px] border', value ? 'border-signal bg-signal text-white' : 'border-input')}>{value ? '✓' : ''}</span>;
    case 'url':
      return <span className="truncate text-signal underline underline-offset-2">{String(value)}</span>;
    case 'number':
      return <span className="tabular-nums">{String(value)}</span>;
    default:
      return <span className="truncate">{String(value)}</span>;
  }
}

/** A value editor. `onChange` with null clears the value. Changes to options go to `onOptions`. */
export function PropEditor({ def, value, onChange, onOptions, className }: { def: PropDef; value: PropValue | undefined; onChange(v: PropValue): void; onOptions(o: SelectOption[]): void; className?: string }) {
  const base = cn('flex h-8 min-w-0 w-full items-center rounded-md px-2 text-left text-[13px] hover:bg-hover', className);
  switch (def.kind) {
    case 'checkbox':
      return (
        <button className={base} role="checkbox" aria-checked={!!value} aria-label={def.name} onClick={() => onChange(!value)}>
          <PropValueView def={def} value={!!value} />
        </button>
      );
    case 'date':
      return <DateValue def={def} value={value} onChange={onChange} className={base} />;
    case 'select':
    case 'status':
    case 'multi_select':
      return <OptionPicker def={def} value={value} onChange={onChange} onOptions={onOptions} className={base} />;
    default:
      return <TextValue def={def} value={value} onChange={onChange} className={base} />;
  }
}

/** Shows "15 Dec 2026"; the native picker opens on click. */
function DateValue({ def, value, onChange, className }: { def: PropDef; value: PropValue | undefined; onChange(v: PropValue): void; className: string }) {
  const input = useRef<HTMLInputElement>(null);
  const v = typeof value === 'string' ? value.slice(0, 10) : '';
  return (
    <div className="group/date relative min-w-0">
      <button aria-label={def.name} className={cn(className, 'pr-6')} onClick={() => input.current?.showPicker()}>
        {v ? <PropValueView def={def} value={v} /> : <span className="text-faint">Empty</span>}
      </button>
      {v && (
        <span
          role="button"
          aria-label={`Clear ${def.name}`}
          onClick={() => onChange(null)}
          className="absolute right-1 top-1.5 hidden rounded p-0.5 text-faint hover:bg-accent hover:text-foreground group-hover/date:block"
        >
          <X className="size-3.5" />
        </span>
      )}
      <input ref={input} type="date" tabIndex={-1} aria-hidden value={v} onChange={(e) => onChange(e.target.value || null)} className="pointer-events-none absolute bottom-0 left-0 h-0 w-0 opacity-0" />
    </div>
  );
}

function TextValue({ def, value, onChange, className }: { def: PropDef; value: PropValue | undefined; onChange(v: PropValue): void; className: string }) {
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => setText(value == null ? '' : String(value)), [value]);
  const commit = () => {
    const t = text.trim();
    const next: PropValue = !t ? null : def.kind === 'number' ? (Number.isFinite(Number(t)) ? Number(t) : null) : t;
    if (next !== (value ?? null)) onChange(next);
  };
  return (
    <input
      aria-label={def.name}
      value={text}
      inputMode={def.kind === 'number' ? 'decimal' : undefined}
      placeholder="Empty"
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') (setText(value == null ? '' : String(value)), (e.target as HTMLInputElement).blur());
      }}
      className={cn(className, 'bg-transparent outline-none placeholder:text-faint focus:bg-hover', def.kind === 'number' && 'tabular-nums', def.kind === 'url' && text && 'text-signal')}
    />
  );
}

function OptionPicker({ def, value, onChange, onOptions, className }: { def: PropDef; value: PropValue | undefined; onChange(v: PropValue): void; onOptions(o: SelectOption[]): void; className: string }) {
  const multi = def.kind === 'multi_select';
  const chosen: string[] = multi ? ((value as string[] | undefined) ?? []) : value ? [String(value)] : [];
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const shown = def.options.filter((o) => o.name.toLowerCase().includes(q.trim().toLowerCase()));
  const exact = def.options.some((o) => o.name.toLowerCase() === q.trim().toLowerCase());
  const pick = (name: string) => {
    if (multi) onChange(chosen.includes(name) ? chosen.filter((c) => c !== name) : [...chosen, name]);
    else {
      onChange(chosen[0] === name ? null : name);
      setOpen(false);
    }
    setQ('');
  };
  const create = () => {
    const name = q.trim();
    if (!name || exact) return;
    const color = HUES[(def.options.length + 1) % HUES.length]!;
    onOptions([...def.options, { name, color }]);
    pick(name);
  };
  return (
    <Popover.Root open={open} onOpenChange={(o) => (setOpen(o), setQ(''))}>
      <Popover.Trigger aria-label={def.name} className={cn(className, 'gap-1 overflow-hidden')}>
        {chosen.length ? <PropValueView def={def} value={multi ? chosen : chosen[0]} /> : <span className="text-faint">Empty</span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} className="z-50 w-60 rounded-lg border border-border bg-popover p-1 text-[13px] shadow-lg animate-in fade-in">
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                const first = shown[0];
                if (q.trim() && !exact) create();
                else if (first) pick(first.name);
              }
            }}
            placeholder={def.kind === 'status' ? 'Find a status…' : 'Find or create an option…'}
            className="mb-1 h-8 w-full rounded-md border border-input bg-card px-2 outline-none placeholder:text-faint focus:border-ring"
          />
          <div className="max-h-64 overflow-auto">
            {shown.map((o) => (
              <button key={o.name} onClick={() => pick(o.name)} className="flex h-8 w-full items-center gap-2 rounded-md px-2 hover:bg-hover">
                <Pill tone={o.color}>{o.name}</Pill>
                {chosen.includes(o.name) && <span className="ml-auto text-[11.5px] text-faint">selected</span>}
              </button>
            ))}
            {q.trim() && !exact && (
              <button onClick={create} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-muted-foreground hover:bg-hover">
                Create <Pill tone={HUES[(def.options.length + 1) % HUES.length]!}>{q.trim()}</Pill>
              </button>
            )}
            {!shown.length && !q.trim() && <div className="px-2 py-2 text-faint">No options yet. Type to create one.</div>}
          </div>
          {chosen.length > 0 && (
            <button onClick={() => (onChange(null), setOpen(false))} className="mt-1 flex h-7 w-full items-center gap-2 rounded-md border-t border-border px-2 pt-1 text-muted-foreground hover:bg-hover">
              <X className="size-3.5" /> Clear
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A labelled property row (page properties of a database row). */
export function PropRow({ def, children }: { def: PropDef; children: ReactNode }) {
  const Icon = KIND_ICON[def.kind];
  return (
    <div className="flex min-h-8 items-center gap-2 text-[13px]">
      <div className="flex h-8 w-36 shrink-0 items-center gap-1.5 text-muted-foreground" title={def.name}>
        <Icon className="size-3.5 shrink-0" />
        <span className="truncate">{def.name}</span>
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
