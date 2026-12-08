// Pick a page icon: a Lucide icon and a hue.
import { Popover } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import type { Hue } from '@/lib/api';
import { HUES, ICONS, hueBg, hueText, parseIcon } from '@/lib/icons';
import { cn } from '@/lib/utils';

export function IconPicker({ value, onChange, children }: { value: string | null; onChange(icon: string | null): void; children: ReactNode }) {
  const cur = parseIcon(value);
  const [hue, setHue] = useState<Hue>(cur?.hue ?? 'signal');
  const [open, setOpen] = useState(false);
  const set = (name: string, h: Hue) => {
    onChange(h === 'gray' ? name : `${name}:${h}`);
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{children}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} className="z-50 w-[304px] rounded-lg border border-border bg-popover p-2 shadow-lg animate-in fade-in zoom-in-95">
          <div className="mb-2 flex items-center gap-1">
            {HUES.map((h) => (
              <button
                key={h}
                aria-label={`Colour ${h}`}
                onClick={() => {
                  setHue(h);
                  if (cur) set(cur.name, h);
                }}
                className={cn('flex size-6 items-center justify-center rounded-md', hueBg[h], hue === h && 'ring-2 ring-ring/60')}
              >
                <span className={cn('size-2.5 rounded-full bg-current', hueText[h])} />
              </button>
            ))}
            <button onClick={() => (onChange(null), setOpen(false))} className="ml-auto h-6 rounded-md px-2 text-[12px] text-muted-foreground hover:bg-hover">
              Remove
            </button>
          </div>
          <div className="grid grid-cols-8 gap-0.5">
            {Object.entries(ICONS).map(([name, Icon]) => (
              <button
                key={name}
                aria-label={name}
                title={name}
                onClick={() => (set(name, hue), setOpen(false))}
                className={cn('flex size-8 items-center justify-center rounded-md hover:bg-hover', cur?.name === name && 'bg-hover')}
              >
                <Icon className={cn('size-4', hueText[hue])} />
              </button>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
