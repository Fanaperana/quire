// Trashed pages: restore them, or delete them for good.
import { RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PageFrame } from '@/components/shell';
import { Button, Dialog, Empty } from '@/components/ui';
import { api, type PageSummary } from '@/lib/api';
import { PageIcon } from '@/lib/icons';
import { useApp } from '@/lib/store';
import { relative } from '@/lib/utils';

export function TrashScreen() {
  const { version, change } = useApp();
  const [items, setItems] = useState<PageSummary[] | null>(null);
  const [purge, setPurge] = useState<PageSummary | 'all' | null>(null);
  useEffect(() => {
    void api.trash().then(setItems, () => setItems([]));
  }, [version]);

  const doPurge = async () => {
    const list = purge === 'all' ? (items ?? []) : purge ? [purge] : [];
    setPurge(null);
    for (const p of list) await change({ op: 'purge_page', id: p.id });
  };

  return (
    <PageFrame
      title="Trash"
      actions={
        items && items.length > 0 ? (
          <Button variant="danger" size="sm" onClick={() => setPurge('all')}>
            <Trash2 /> Empty trash
          </Button>
        ) : null
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {items === null ? (
          <div className="text-[13px] text-faint">Loading…</div>
        ) : items.length === 0 ? (
          <Empty icon={Trash2} title="Trash is empty">
            Pages you move to the trash wait here until you restore or delete them.
          </Empty>
        ) : (
          <div className="mx-auto max-w-[800px] space-y-px">
            {items.map((p) => (
              <div key={p.id} className="group flex h-9 items-center gap-2 rounded-md px-2 text-[13px] hover:bg-hover">
                <PageIcon icon={p.icon} kind={p.kind} className="size-4" />
                <span className="min-w-0 flex-1 truncate">{p.title || 'Untitled'}</span>
                <span className="text-[11.5px] text-faint">deleted {relative(p.deleted_at)}</span>
                <Button size="sm" onClick={() => void change({ op: 'restore_page', id: p.id }, 'Restored')}>
                  <RotateCcw /> Restore
                </Button>
                <Button variant="danger" size="sm" onClick={() => setPurge(p)}>
                  Delete for good
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
      <Dialog open={purge !== null} onOpenChange={(o) => !o && setPurge(null)} title={purge === 'all' ? 'Empty the trash?' : `Delete "${purge?.title || 'Untitled'}" for good?`}>
        <p className="mb-4 text-[13px] text-muted-foreground">
          {purge === 'all' ? `${items?.length ?? 0} pages, their sub-pages and their attachments` : 'The page, its sub-pages and their attachments'} are erased from the vault. This cannot be undone.
        </p>
        <div className="flex justify-end gap-2">
          <Button size="md" onClick={() => setPurge(null)}>
            Cancel
          </Button>
          <Button size="md" className="bg-red text-white hover:brightness-95" onClick={() => void doPurge()}>
            Delete for good
          </Button>
        </div>
      </Dialog>
    </PageFrame>
  );
}
