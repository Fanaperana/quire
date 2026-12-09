// The actions on a listed page, and a right-click menu that shows them.
import { Copy, CornerLeftUp, FilePlus, Maximize2, PanelRight, Star, StarOff, Trash2 } from 'lucide-react';
import type { HTMLAttributes, ReactNode } from 'react';
import { ActionContextMenu, type MenuAction } from '@/components/action-menu';
import type { PageSummary } from '@/lib/api';
import { useConfirm } from '@/lib/confirm';
import { useApp } from '@/lib/store';

/** Actions on a page wherever it is listed (tree, Home, Tags, sub-pages, backlinks). The tree's
 * "⋯" menu and every right-click menu show the same list. `onAddInside` runs before a new
 * sub-page is made (the tree opens the folder). */
export function usePageActions(page: PageSummary, onAddInside?: () => void): MenuAction[] {
  const { change, route, go, tree, newPage, openPeek } = useApp();
  const confirm = useConfirm();
  const topOrder = tree.filter((p) => !p.parent).reduce((m, p) => Math.max(m, p.order), 0) + 1;
  return [
    { label: 'Open in side peek', icon: PanelRight, run: () => openPeek(page.id) },
    { label: 'Open as full page', icon: Maximize2, run: () => go({ name: 'page', id: page.id }) },
    ...(page.kind === 'page'
      ? [
          {
            label: 'Add a page inside',
            icon: FilePlus,
            run: () => {
              onAddInside?.();
              void newPage(page.id);
            },
          },
        ]
      : []),
    { label: page.favorite ? 'Remove from favorites' : 'Add to favorites', icon: page.favorite ? StarOff : Star, section: true, run: () => void change({ op: 'update_page', id: page.id, patch: { favorite: !page.favorite } }) },
    { label: 'Duplicate', icon: Copy, run: () => void change({ op: 'duplicate_page', id: page.id }, 'Duplicated') },
    ...(page.parent ? [{ label: 'Move to top level', icon: CornerLeftUp, run: () => void change({ op: 'move_page', id: page.id, parent: null, order: topOrder }) }] : []),
    {
      label: 'Move to trash',
      icon: Trash2,
      danger: true,
      run: async () => {
        if (!(await confirm({ title: `Move "${page.title || 'Untitled'}" to the trash?`, body: 'It goes to the trash with its sub-pages and attachments. You can restore it from there.', action: 'Move to trash' }))) return;
        await change({ op: 'trash_page', id: page.id }, 'Moved to trash');
        if (route.name === 'page' && route.id === page.id) go({ name: 'home' });
      },
    },
  ];
}

/** Right-click `children` (one element) for the page's actions; other props pass through. */
export function PageContextMenu({ page, children, ...rest }: { page: PageSummary; children: ReactNode } & HTMLAttributes<HTMLElement>) {
  return (
    <ActionContextMenu actions={usePageActions(page)} {...rest}>
      {children}
    </ActionContextMenu>
  );
}
