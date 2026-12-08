// shadcn/ui Calendar (react-day-picker v9), restyled with our tokens: 32 px days, 13 px text,
// signal for the selected day, a soft ring for today, Monday first. And a DatePicker popover
// built on it (Radix Popover), used everywhere a date is picked.
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { DayPicker } from 'react-day-picker';
import { Button } from '@/components/ui';
import { cn, day } from '@/lib/utils';

export function Calendar({ className, classNames, showOutsideDays = true, ...props }: ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      weekStartsOn={1}
      className={cn('p-2 text-[13px]', className)}
      classNames={{
        months: 'relative flex flex-col gap-3',
        month: 'flex w-full flex-col gap-2',
        nav: 'absolute inset-x-0 top-0 flex h-8 items-center justify-between',
        button_previous: 'flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground disabled:opacity-40',
        button_next: 'flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground disabled:opacity-40',
        month_caption: 'flex h-8 items-center justify-center',
        caption_label: 'font-heading text-[13px] font-bold tabular-nums',
        month_grid: 'w-full border-collapse',
        weekdays: 'flex',
        weekday: 'flex h-7 w-8 items-center justify-center text-[11px] font-medium text-faint',
        week: 'mt-0.5 flex w-full',
        day: 'relative size-8 p-0 text-center',
        day_button:
          'flex size-8 items-center justify-center rounded-md tabular-nums outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/40 aria-selected:hover:bg-signal',
        selected: '[&>button]:bg-signal [&>button]:font-semibold [&>button]:text-white dark:[&>button]:text-[oklch(0.18_0.01_60)]',
        today: '[&>button]:font-semibold [&>button]:text-signal [&>button]:ring-1 [&>button]:ring-signal/40 aria-selected:[&>button]:text-white',
        outside: 'text-faint',
        disabled: 'text-faint opacity-50',
        hidden: 'invisible',
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation }) => (orientation === 'left' ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />),
      }}
      {...props}
    />
  );
}

const toIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** `YYYY-MM-DD` → a local date (no time-zone shift). */
export function fromIso(iso: string | null | undefined): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
}

/** Pick one day. `value`/`onChange` are `YYYY-MM-DD` or null. `children` is the trigger. */
export function DatePicker({ value, onChange, children, align = 'start' }: { value: string | null; onChange(v: string | null): void; children: ReactNode; align?: 'start' | 'center' | 'end' }) {
  const [open, setOpen] = useState(false);
  const selected = fromIso(value);
  const [month, setMonth] = useState<Date>(selected ?? new Date());
  const pick = (v: string | null) => {
    onChange(v);
    setOpen(false);
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setMonth(fromIso(value) ?? new Date());
      }}
    >
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align={align} sideOffset={4} collisionPadding={8} className="z-50 rounded-lg border border-border bg-popover shadow-lg animate-in fade-in zoom-in-95" aria-label="Choose a date">
          <Calendar mode="single" selected={selected} month={month} onMonthChange={setMonth} onSelect={(d) => d && pick(toIso(d))} autoFocus />
          <div className="flex items-center gap-1 border-t border-border p-1.5">
            <Button variant="ghost" size="sm" onClick={() => pick(toIso(new Date()))}>
              <CalendarDays /> Today
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                const d = new Date();
                d.setDate(d.getDate() + 1);
                pick(toIso(d));
              }}
            >
              Tomorrow
            </Button>
            {value && (
              <Button variant="ghost" size="sm" className="ml-auto" onClick={() => pick(null)}>
                <X /> Clear
              </Button>
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A field-looking button that opens the DatePicker, for forms (filters). */
export function DateField({ value, onChange, className, placeholder = 'Pick a date', label }: { value: string | null; onChange(v: string | null): void; className?: string; placeholder?: string; label?: string }) {
  return (
    <DatePicker value={value} onChange={onChange}>
      <button
        type="button"
        aria-label={label ?? placeholder}
        className={cn('flex h-8 items-center gap-1.5 rounded-md border border-input bg-card px-2 text-left text-[13px] shadow-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25', className)}
      >
        <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" />
        <span className={cn('truncate tabular-nums', !value && 'text-faint')}>{value ? day(value) : placeholder}</span>
      </button>
    </DatePicker>
  );
}
