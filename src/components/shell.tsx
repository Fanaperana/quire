// App shell in the SparseCore look: sidebar, page header, command palette, hover card.
// Lifted from a shipped app and made generic. Replace the nav items, keep the classes.
import { Command } from 'cmdk';
import { ChevronRight, ChevronsUpDown, Moon, Plus, Search, Sun, type LucideIcon } from 'lucide-react';
import { Dialog, DropdownMenu, HoverCard } from 'radix-ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { setTheme } from '@/lib/theme';
import { Kbd } from './ui';
import { cn, modKey } from '@/lib/utils';

/* Sidebar ------------------------------------------------------------ */

export function NavItem({ icon, label, count, active, onClick, trailing, depth = 0 }: { icon: ReactNode; label: ReactNode; count?: number; active?: boolean; onClick(): void; trailing?: ReactNode; depth?: number }) {
  return (
    <button
      onClick={onClick}
      className={cn('group flex h-7 w-full items-center gap-2 rounded-md pr-1.5 text-left text-[13px] text-muted-foreground hover:bg-hover hover:text-foreground', active && 'bg-hover font-medium text-foreground')}
      style={{ paddingLeft: 8 + depth * 14 }}
      aria-current={active ? 'page' : undefined}
    >
      <span className="flex size-4 shrink-0 items-center justify-center [&_svg]:size-4">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing}
      {count !== undefined && count > 0 && <span className="text-[11.5px] tabular-nums text-faint">{count}</span>}
    </button>
  );
}

/** Collapsible sidebar group. The chevron only shows on hover, like Notion. */
export function NavSection({ title, children, initiallyOpen = true }: { title: string; children: ReactNode; initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <div className="mt-4">
      <button onClick={() => setOpen(!open)} className="group flex h-6 w-full items-center gap-1 px-2 text-[11.5px] font-medium text-faint hover:text-muted-foreground">
        {title}
        <ChevronRight className={cn('size-3 opacity-0 transition group-hover:opacity-100', open && 'rotate-90')} />
      </button>
      {open && <div className="mt-0.5 space-y-px">{children}</div>}
    </div>
  );
}

/** h-12 workspace header with a signal-coloured square logo and a menu. */
export function WorkspaceHeader({ name, detail, icon: Icon, menu }: { name: string; detail: string; icon: LucideIcon; menu: { label: string; icon: LucideIcon; onSelect(): void }[] }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="flex h-12 w-full items-center gap-2 px-3 text-left outline-none hover:bg-hover">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-signal text-white dark:text-black">
          <Icon className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate font-heading text-[13px] font-bold">{name}</div>
          <div className="truncate text-[11px] text-muted-foreground">{detail}</div>
        </div>
        <ChevronsUpDown className="size-3.5 shrink-0 text-faint" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className="z-50 w-64 rounded-lg border border-border bg-card p-1 text-[13px] shadow-lg animate-in fade-in">
          {menu.map((m) => (
            <DropdownMenu.Item key={m.label} onSelect={m.onSelect} className="flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-hover">
              <m.icon className="size-4 text-muted-foreground" /> {m.label}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  return (
    <button
      onClick={() => {
        setTheme(dark ? 'light' : 'dark');
        setDark(!dark);
      }}
      aria-label={dark ? 'Light mode' : 'Dark mode'}
      title={dark ? 'Light mode' : 'Dark mode'}
      className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
    >
      {dark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
    </button>
  );
}

/** 248 px sidebar: header, search, primary nav, scrolling sections, footer actions. */
export function Sidebar({ header, onSearch, nav, sections, footer }: { header: ReactNode; onSearch(): void; nav: ReactNode; sections?: ReactNode; footer?: ReactNode }) {
  return (
    <aside className="flex h-full w-[248px] shrink-0 flex-col border-r border-border bg-sidebar" aria-label="Sidebar">
      {header}
      <div className="px-2">
        <button onClick={onSearch} className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-hover hover:text-foreground">
          <Search className="size-4" />
          <span className="flex-1 text-left">Search</span>
          <Kbd>{modKey}</Kbd>
          <Kbd>K</Kbd>
        </button>
        {nav}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">{sections}</div>
      <div className="flex items-center gap-px border-t border-border p-2">
        {footer ?? (
          <button className="flex h-7 flex-1 items-center gap-2 rounded-md px-2 text-[13px] text-muted-foreground hover:bg-hover hover:text-foreground">
            <Plus className="size-4" /> New
          </button>
        )}
        <ThemeToggle />
      </div>
    </aside>
  );
}

/* Page header ---------------------------------------------------------- */

/** Every page starts with this: h-12, Space Mono title at 14px, actions on the right. */
export function PageHeader({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 overflow-hidden border-b border-border px-6">
      <h1 className="shrink-0 truncate font-heading text-[14px] font-bold">{title}</h1>
      <div className="ml-auto flex min-w-0 items-center gap-1.5">{children}</div>
    </header>
  );
}

/** Page frame: header, then a scrolling body; the side preview sits to the right of the body. */
export function PageFrame({ title, actions, children, side }: { title: ReactNode; actions?: ReactNode; children: ReactNode; side?: ReactNode }) {
  return (
    <div className="flex h-full min-w-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <PageHeader title={title}>{actions}</PageHeader>
        {children}
      </div>
      {side}
    </div>
  );
}

/* Command palette (Ctrl/⌘ K) ------------------------------------------- */

export interface PaletteCommand {
  id: string;
  /** Extra words the filter matches. */
  keywords: string;
  label: ReactNode;
  icon: LucideIcon;
  run(): void;
}

const itemClass = 'flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-[13px] data-[selected=true]:bg-hover [&_svg]:size-4 [&_svg]:shrink-0';
const groupClass = '[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1 [&_[cmdk-group-heading]]:text-[11.5px] [&_[cmdk-group-heading]]:text-faint';

export function CommandPalette({ open, setOpen, commands, results }: { open: boolean; setOpen(v: boolean): void; commands: PaletteCommand[]; results?: (q: string, setQ: (v: string) => void) => ReactNode }) {
  const [q, setQ] = useState('');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);
  useEffect(() => {
    if (!open) setQ('');
  }, [open]);
  const shown = commands.filter((c) => !q.trim() || `${c.keywords} ${typeof c.label === 'string' ? c.label : ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/35" />
        <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-[14%] z-50 w-[600px] max-w-[calc(100vw-32px)] -translate-x-1/2 overflow-hidden rounded-xl border border-border bg-popover shadow-xl">
          <Dialog.Title className="sr-only">Search</Dialog.Title>
          <Command loop shouldFilter={false}>
            <Command.Input value={q} onValueChange={setQ} autoFocus placeholder="Search, filter (tag:, due:, is:…), or type a command…" className="h-11 w-full border-b border-border bg-transparent px-3 text-[14px] outline-none placeholder:text-faint" />
            <Command.List className="max-h-[420px] overflow-auto p-1">
              <Command.Empty className="py-6 text-center text-[13px] text-muted-foreground">No results.</Command.Empty>
              {results?.(q, setQ)}
              {shown.length > 0 && <Command.Group heading="Commands" className={groupClass}>
                {shown.map((c) => (
                  <Command.Item
                    key={c.id}
                    value={c.id}
                    onSelect={() => {
                      setOpen(false);
                      c.run();
                    }}
                    className={itemClass}
                  >
                    <c.icon />
                    {c.label}
                  </Command.Item>
                ))}
              </Command.Group>}
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export const paletteItemClass = itemClass;
export const paletteGroupClass = groupClass;

/* Hover card ------------------------------------------------------------- */

/** Hover anything that names an object to see a 320 px card. A click closes it until the pointer leaves. */
export function HoverPreview({ children, card, side = 'right' }: { children: ReactNode; card: () => ReactNode; side?: 'top' | 'right' | 'bottom' | 'left' }) {
  const [open, setOpen] = useState(false);
  const clicked = useRef(false);
  return (
    <HoverCard.Root openDelay={450} closeDelay={80} open={open} onOpenChange={(o) => setOpen(o && !clicked.current)}>
      <HoverCard.Trigger
        asChild
        onPointerDown={() => {
          clicked.current = true;
          setOpen(false);
        }}
        onPointerLeave={() => (clicked.current = false)}
      >
        {children}
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content side={side} align="start" sideOffset={8} collisionPadding={12} className="z-50 w-[320px] overflow-hidden rounded-lg border border-border bg-popover text-[12.5px] shadow-xl animate-in fade-in zoom-in-95">
          {open && card()}
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard.Root>
  );
}

/* Stat tile (home dashboards) ------------------------------------------- */

export function Stat({ icon: Icon, label, value, tone = 'text-muted-foreground', onClick }: { icon: LucideIcon; label: string; value: ReactNode; tone?: string; onClick?(): void }) {
  return (
    <button onClick={onClick} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-left hover:bg-hover">
      <span className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
        <Icon className={cn('size-3.5', tone)} /> {label}
      </span>
      <span className="font-heading text-[20px] font-bold tabular-nums leading-none">{value}</span>
    </button>
  );
}
