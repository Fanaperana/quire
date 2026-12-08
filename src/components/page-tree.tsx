// The sidebar's page tree: expand, add a sub-page, a row menu, and drag to move or reorder.
import { ChevronRight, MoreHorizontal, Plus } from 'lucide-react';
import { ActionContextMenu, ActionDropdown } from '@/components/action-menu';
import { usePageActions } from '@/components/page-menu';
import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from 'react';
import type { PageSummary } from '@/lib/api';
import { PageIcon } from '@/lib/icons';
import { useApp } from '@/lib/store';
import { cn } from '@/lib/utils';

const OPEN_KEY = 'quire.tree.open';

function useOpenSet() {
  const [open, setOpen] = useState<Set<string>>(() => new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]') as string[]));
  const toggle = (id: string, force?: boolean) =>
    setOpen((s) => {
      const n = new Set(s);
      if (force ?? !n.has(id)) n.add(id);
      else n.delete(id);
      localStorage.setItem(OPEN_KEY, JSON.stringify([...n]));
      return n;
    });
  return [open, toggle] as const;
}

type Drop = { id: string; where: 'before' | 'inside' | 'after' } | null;

export function PageTree() {
  const { tree, change, newPage, route, go } = useApp();
  const [open, toggle] = useOpenSet();
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<Drop>(null);

  const kids = useMemo(() => {
    const m = new Map<string | null, PageSummary[]>();
    const ids = new Set(tree.map((p) => p.id));
    for (const p of tree) {
      const key = p.parent && ids.has(p.parent) ? p.parent : null;
      m.set(key, [...(m.get(key) ?? []), p]);
    }
    return m;
  }, [tree]);

  const activeId = route.name === 'page' ? route.id : null;

  // Open the folders above the page being viewed, so it shows in the tree.
  useEffect(() => {
    if (!activeId) return;
    let cur = tree.find((p) => p.id === activeId);
    while (cur?.parent) {
      const parent = cur.parent;
      if (!open.has(parent)) toggle(parent, true);
      cur = tree.find((p) => p.id === parent);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, tree]);

  const isInside = (id: string, ancestor: string) => {
    let cur = tree.find((p) => p.id === id);
    while (cur) {
      if (cur.id === ancestor) return true;
      cur = cur.parent ? tree.find((p) => p.id === cur!.parent) : undefined;
    }
    return false;
  };

  const onDrop = (target: PageSummary, where: 'before' | 'inside' | 'after') => {
    const id = dragging;
    setDragging(null);
    setDrop(null);
    if (!id || id === target.id || isInside(target.id, id)) return;
    if (where === 'inside') {
      const last = kids.get(target.id)?.at(-1);
      void change({ op: 'move_page', id, parent: target.id, order: (last?.order ?? 0) + 1 });
      toggle(target.id, true);
      return;
    }
    const siblings = (kids.get(target.parent) ?? []).filter((p) => p.id !== id);
    const i = siblings.findIndex((p) => p.id === target.id);
    const prev = where === 'before' ? siblings[i - 1] : target;
    const next = where === 'before' ? target : siblings[i + 1];
    const order = prev && next ? (prev.order + next.order) / 2 : prev ? prev.order + 1 : (next?.order ?? 1) - 1;
    void change({ op: 'move_page', id, parent: target.parent, order });
  };

  const row = (p: PageSummary, depth: number) => {
    const children = p.kind === 'page' ? (kids.get(p.id) ?? []) : [];
    const isOpen = open.has(p.id);
    const d = drop?.id === p.id ? drop.where : null;
    const onOver = (e: DragEvent) => {
      if (!dragging || dragging === p.id) return;
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      const y = (e.clientY - r.top) / r.height;
      const where = p.kind === 'database' ? (y < 0.5 ? 'before' : 'after') : y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside';
      if (drop?.id !== p.id || drop.where !== where) setDrop({ id: p.id, where });
    };
    return (
      <div key={p.id}>
        <TreeContextMenu page={p} onAddInside={() => toggle(p.id, true)}>
        <div
          draggable
          onDragStart={(e) => {
            setDragging(p.id);
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', p.title);
          }}
          onDragEnd={() => (setDragging(null), setDrop(null))}
          onDragOver={onOver}
          onDragLeave={() => drop?.id === p.id && setDrop(null)}
          onDrop={(e) => (e.preventDefault(), d && onDrop(p, d))}
          className={cn(
            'group relative flex h-7 items-center rounded-md pr-1 text-[13px] text-muted-foreground hover:bg-hover hover:text-foreground',
            activeId === p.id && 'bg-hover font-medium text-foreground',
            d === 'inside' && 'bg-signal-soft ring-1 ring-signal/40',
            dragging === p.id && 'opacity-50',
          )}
          style={{ paddingLeft: 4 + depth * 14 }}
        >
          {d === 'before' && <span className="pointer-events-none absolute inset-x-1 top-0 h-0.5 rounded bg-signal" />}
          {d === 'after' && <span className="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 rounded bg-signal" />}
          <button
            aria-label={isOpen ? 'Collapse' : 'Expand'}
            onClick={() => toggle(p.id)}
            className={cn('flex size-5 shrink-0 items-center justify-center rounded text-faint hover:bg-accent hover:text-foreground', !children.length && 'invisible')}
          >
            <ChevronRight className={cn('size-3.5 transition-transform', isOpen && 'rotate-90')} />
          </button>
          <button onClick={() => go({ name: 'page', id: p.id })} className="flex h-7 min-w-0 flex-1 items-center gap-1.5 text-left" title={p.title || 'Untitled'}>
            <PageIcon icon={p.icon} kind={p.kind} className="size-4" />
            <span className={cn('truncate', !p.title && 'text-faint')}>{p.title || 'Untitled'}</span>
          </button>
          <RowMenu page={p} onAddInside={() => toggle(p.id, true)} />
          {p.kind === 'page' && (
            <button
              aria-label={`Add a page inside ${p.title || 'Untitled'}`}
              title="Add a page inside"
              onClick={() => {
                toggle(p.id, true);
                void newPage(p.id);
              }}
              className="flex size-5 shrink-0 items-center justify-center rounded text-faint opacity-0 hover:bg-accent hover:text-foreground group-hover:opacity-100 focus:opacity-100"
            >
              <Plus className="size-3.5" />
            </button>
          )}
        </div>
        </TreeContextMenu>
        {isOpen && children.map((c) => row(c, depth + 1))}
      </div>
    );
  };

  const top = kids.get(null) ?? [];
  if (!top.length) return <div className="px-2 py-1 text-[12px] text-faint">No pages yet.</div>;
  return <div className="space-y-px">{top.map((p) => row(p, 0))}</div>;
}

function RowMenu({ page, onAddInside }: { page: PageSummary; onAddInside(): void }) {
  return (
    <ActionDropdown
      actions={usePageActions(page, onAddInside)}
      label={`More for ${page.title || 'Untitled'}`}
      className="flex size-5 shrink-0 items-center justify-center rounded text-faint opacity-0 outline-none hover:bg-accent hover:text-foreground group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100"
    >
      <MoreHorizontal className="size-3.5" />
    </ActionDropdown>
  );
}

function TreeContextMenu({ page, onAddInside, children }: { page: PageSummary; onAddInside(): void; children: ReactNode }) {
  return <ActionContextMenu actions={usePageActions(page, onAddInside)}>{children}</ActionContextMenu>;
}
