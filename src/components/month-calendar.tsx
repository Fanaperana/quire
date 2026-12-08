// A month grid: items sit on their date, drag one to another day to move it, "+" adds one.
// Used by the Calendar screen and by a database's calendar layout.
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import { cn } from '@/lib/utils';

export interface CalItem {
  id: string;
  date: string;
  title: string;
  done?: boolean;
  /** Tailwind classes for the chip (a soft hue). */
  tone?: string;
  icon?: ReactNode;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function MonthCalendar({ items, onOpen, onMove, onAdd, compact, header, wrapItem }: {
  items: CalItem[];
  onOpen(item: CalItem): void;
  onMove?(item: CalItem, date: string): void;
  onAdd?(date: string): void;
  compact?: boolean;
  header?: ReactNode;
  /** Wrap each item's chip, e.g. in its right-click menu. */
  wrapItem?(item: CalItem, chip: ReactNode): ReactNode;
}) {
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [over, setOver] = useState<string | null>(null);
  const [drag, setDrag] = useState<CalItem | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const today = isoDay(new Date());

  const days = useMemo(() => {
    const first = new Date(cursor);
    const lead = (first.getDay() + 6) % 7; // Monday first
    const start = new Date(first.getFullYear(), first.getMonth(), 1 - lead);
    return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  }, [cursor]);

  const byDay = useMemo(() => {
    const m = new Map<string, CalItem[]>();
    for (const it of items) m.set(it.date, [...(m.get(it.date) ?? []), it]);
    return m;
  }, [items]);

  const shift = (n: number) => setCursor((c) => new Date(c.getFullYear(), c.getMonth() + n, 1));
  const max = compact ? 2 : 4;

  return (
    <div className="flex min-h-0 flex-col">
      <div className="mb-2 flex h-8 items-center gap-1">
        <h3 className="mr-2 font-heading text-[14px] font-bold tabular-nums">
          {MONTHS[cursor.getMonth()]} {cursor.getFullYear()}
        </h3>
        <Button variant="ghost" size="icon" aria-label="Previous month" onClick={() => shift(-1)}>
          <ChevronLeft />
        </Button>
        <Button size="sm" onClick={() => setCursor(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>
          Today
        </Button>
        <Button variant="ghost" size="icon" aria-label="Next month" onClick={() => shift(1)}>
          <ChevronRight />
        </Button>
        <div className="ml-auto flex items-center gap-1">{header}</div>
      </div>
      <div className="grid grid-cols-7 overflow-hidden rounded-lg border border-border">
        {DAYS.map((d) => (
          <div key={d} className="flex h-7 items-center border-b border-border bg-muted/60 px-2 text-[11.5px] font-medium text-faint">
            {d}
          </div>
        ))}
        {days.map((d, i) => {
          const key = isoDay(d);
          const list = byDay.get(key) ?? [];
          const inMonth = d.getMonth() === cursor.getMonth();
          return (
            <div
              key={key}
              data-day={key}
              onDragOver={(e) => {
                if (!drag || !onMove) return;
                e.preventDefault();
                if (over !== key) setOver(key);
              }}
              onDragLeave={() => over === key && setOver(null)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                if (drag && onMove && drag.date !== key) onMove(drag, key);
                setDrag(null);
              }}
              className={cn(
                'group/day relative flex flex-col gap-0.5 border-border p-1',
                compact ? 'min-h-[76px]' : 'min-h-[104px]',
                i % 7 !== 6 && 'border-r',
                i < 35 && 'border-b',
                !inMonth && 'bg-muted/40',
                over === key && 'bg-signal-soft',
              )}
            >
              <div className="flex h-5 items-center gap-1">
                <span
                  className={cn(
                    'flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11.5px] tabular-nums',
                    key === today ? 'bg-signal font-semibold text-white dark:text-black' : inMonth ? 'text-muted-foreground' : 'text-faint',
                  )}
                >
                  {d.getDate()}
                </span>
                {onAdd && (
                  <button aria-label={`Add on ${key}`} onClick={() => onAdd(key)} className="ml-auto hidden size-5 items-center justify-center rounded text-faint hover:bg-hover hover:text-foreground group-hover/day:flex">
                    <Plus className="size-3.5" />
                  </button>
                )}
              </div>
              {(open.has(key) ? list : list.slice(0, max)).map((it) => {
                const chip = (
                <button
                  key={it.id}
                  draggable={!!onMove}
                  onDragStart={(e) => {
                    setDrag(it);
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', it.title);
                  }}
                  onDragEnd={() => (setDrag(null), setOver(null))}
                  onClick={() => onOpen(it)}
                  title={it.title}
                  className={cn('flex h-5 w-full min-w-0 items-center gap-1 rounded px-1 text-left text-[11.5px] hover:brightness-110', it.tone ?? 'bg-hover text-foreground', it.done && 'line-through opacity-60', drag?.id === it.id && 'opacity-40')}
                >
                  {it.icon}
                  <span className="truncate">{it.title || 'Untitled'}</span>
                </button>
                );
                return wrapItem ? <Fragment key={it.id}>{wrapItem(it, chip)}</Fragment> : chip;
              })}
              {list.length > max && (
                <button onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(key)) n.delete(key); else n.add(key); return n; })} className="w-fit rounded px-1 text-left text-[11px] text-faint hover:bg-hover hover:text-foreground">
                  {open.has(key) ? 'Show less' : `+${list.length - max} more`}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
