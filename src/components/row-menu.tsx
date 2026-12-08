// Actions on a database row: open (peek or full page), duplicate, delete. Shown as a "⋯" menu
// and as the right-click menu of the row (table, list, board card, calendar is open-only).
import { Copy, Maximize2, MoreHorizontal, PanelRight, Trash2 } from 'lucide-react';
import { ContextMenu, DropdownMenu } from 'radix-ui';
import type { ReactNode } from 'react';
import type { Page } from '@/lib/api';
import { useApp } from '@/lib/store';
import { cn } from '@/lib/utils';

const item = 'flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-hover [&_svg]:size-4 [&_svg]:text-muted-foreground';
const panel = 'z-50 w-52 rounded-lg border border-border bg-popover p-1 text-[13px] shadow-lg animate-in fade-in';

function useActions(row: Page) {
  const { change, go, openPeek } = useApp();
  const name = row.title || 'Untitled';
  return [
    { label: 'Open in side peek', icon: PanelRight, run: () => openPeek(row.id) },
    { label: 'Open as full page', icon: Maximize2, run: () => go({ name: 'page', id: row.id }) },
    { label: 'Duplicate', icon: Copy, run: () => void change({ op: 'duplicate_page', id: row.id }, `Duplicated "${name}"`) },
    { label: 'Delete', icon: Trash2, danger: true, run: () => void change({ op: 'trash_page', id: row.id }, `"${name}" moved to the trash`) },
  ];
}

/** The "⋯" button that opens the row's actions. */
export function RowMenuButton({ row, className }: { row: Page; className?: string }) {
  const actions = useActions(row);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={`Actions for ${row.title || 'Untitled'}`}
        title="Row actions"
        className={cn('flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground data-[state=open]:bg-accent', className)}
      >
        <MoreHorizontal className="size-3.5" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className={panel}>
          {actions.map((a) => (
            <div key={a.label}>
              {a.danger && <DropdownMenu.Separator className="my-1 h-px bg-border" />}
              <DropdownMenu.Item className={cn(item, a.danger && 'text-red [&_svg]:text-red')} onSelect={a.run}>
                <a.icon /> {a.label}
              </DropdownMenu.Item>
            </div>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Right-click anywhere on `children` for the row's actions. */
export function RowContextMenu({ row, children }: { row: Page; children: ReactNode }) {
  const actions = useActions(row);
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={panel}>
          {actions.map((a) => (
            <div key={a.label}>
              {a.danger && <ContextMenu.Separator className="my-1 h-px bg-border" />}
              <ContextMenu.Item className={cn(item, a.danger && 'text-red [&_svg]:text-red')} onSelect={a.run}>
                <a.icon /> {a.label}
              </ContextMenu.Item>
            </div>
          ))}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
