// One list of actions shown two ways: as a "⋯" dropdown and as the right-click menu of an area.
// Every place with a "⋯" menu uses this, so right-click offers the same actions everywhere.
import type { LucideIcon } from 'lucide-react';
import { ContextMenu, DropdownMenu } from 'radix-ui';
import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface MenuAction {
  label: string;
  icon: LucideIcon;
  run(): void;
  /** Red, with a separator above it. */
  danger?: boolean;
  /** A separator above this item. */
  section?: boolean;
  disabled?: boolean;
}

export const menuItem = 'flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-hover data-[disabled]:opacity-40 [&_svg]:size-4 [&_svg]:text-muted-foreground';
export const menuPanel = 'z-50 min-w-52 rounded-lg border border-border bg-popover p-1 text-[13px] shadow-lg animate-in fade-in';

type Parts = typeof DropdownMenu | typeof ContextMenu;

function Items({ M, actions }: { M: Parts; actions: MenuAction[] }) {
  return actions.map((a, i) => (
    <div key={a.label}>
      {i > 0 && (a.danger || a.section) && <M.Separator className="my-1 h-px bg-border" />}
      <M.Item className={cn(menuItem, a.danger && 'text-red [&_svg]:text-red')} disabled={a.disabled} onSelect={a.run}>
        <a.icon /> {a.label}
      </M.Item>
    </div>
  ));
}

/** A "⋯"-style button (`trigger` is its content) that opens `actions`. */
export function ActionDropdown({ actions, label, className, children, align = 'start' }: { actions: MenuAction[]; label: string; className?: string; children: ReactNode; align?: 'start' | 'end' }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger aria-label={label} title={label} className={className}>
        {children}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align={align} sideOffset={4} className={menuPanel}>
          <Items M={DropdownMenu} actions={actions} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Right-click anywhere on `children` (one element) for `actions`, shown at the pointer. Other
 * props (and the ref) pass on to that element, so an outer `asChild` trigger, like a hover
 * preview, can wrap this one. */
export function ActionContextMenu({ actions, children, disabled, ...rest }: { actions: MenuAction[]; children: ReactNode; disabled?: boolean } & HTMLAttributes<HTMLElement>) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild disabled={disabled} {...rest}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={menuPanel}>
          <Items M={ContextMenu} actions={actions} />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
