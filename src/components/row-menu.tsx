// Actions on a database row: open (peek or full page), duplicate, delete, plus what the layout
// adds (the table adds freeze). Shown as a "⋯" menu and as the right-click menu of the row.
import { Copy, Maximize2, MoreHorizontal, PanelRight, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { ActionContextMenu, ActionDropdown, type MenuAction } from '@/components/action-menu';
import type { Page } from '@/lib/api';
import { useConfirm } from '@/lib/confirm';
import { useApp } from '@/lib/store';
import { cn } from '@/lib/utils';

function useActions(row: Page, extra: MenuAction[] = []): MenuAction[] {
  const { change, go, openPeek } = useApp();
  const confirm = useConfirm();
  const name = row.title || 'Untitled';
  return [
    { label: 'Open in side peek', icon: PanelRight, run: () => openPeek(row.id) },
    { label: 'Open as full page', icon: Maximize2, run: () => go({ name: 'page', id: row.id }) },
    { label: 'Duplicate', icon: Copy, run: () => void change({ op: 'duplicate_page', id: row.id }, `Duplicated "${name}"`) },
    ...extra.map((a, i) => (i === 0 ? { ...a, section: true } : a)),
    {
      label: 'Delete',
      icon: Trash2,
      danger: true,
      run: async () => {
        if (await confirm({ title: `Delete "${name}"?`, body: 'The row goes to the trash. You can restore it from there.', action: 'Move to trash' })) await change({ op: 'trash_page', id: row.id }, `"${name}" moved to the trash`);
      },
    },
  ];
}

/** The "⋯" button that opens the row's actions. */
export function RowMenuButton({ row, className, extra }: { row: Page; className?: string; extra?: MenuAction[] }) {
  return (
    <ActionDropdown
      actions={useActions(row, extra)}
      label={`Actions for ${row.title || 'Untitled'}`}
      className={cn('flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground data-[state=open]:bg-accent', className)}
    >
      <MoreHorizontal className="size-3.5" />
    </ActionDropdown>
  );
}

/** Right-click anywhere on `children` for the row's actions. */
export function RowContextMenu({ row, children, extra }: { row: Page; children: ReactNode; extra?: MenuAction[] }) {
  return <ActionContextMenu actions={useActions(row, extra)}>{children}</ActionContextMenu>;
}
