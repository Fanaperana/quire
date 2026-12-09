// Trashed pages and files: restore them, or delete them for good (always after a confirm).
import { FileText, ImagePlus, Paperclip, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { formatBytes } from '@/components/asset-viewer';
import { PageFrame } from '@/components/shell';
import { Button, Empty, SectionLabel } from '@/components/ui';
import { api, type AssetInfo, type PageSummary } from '@/lib/api';
import { useConfirm } from '@/lib/confirm';
import { PageIcon } from '@/lib/icons';
import { useApp } from '@/lib/store';
import { plural, relative } from '@/lib/utils';

export function TrashScreen() {
  const { version, change } = useApp();
  const confirm = useConfirm();
  const [pages, setPages] = useState<PageSummary[] | null>(null);
  const [files, setFiles] = useState<AssetInfo[] | null>(null);
  useEffect(() => {
    void api.trash().then(setPages, () => setPages([]));
    void api.files(true).then(setFiles, () => setFiles([]));
  }, [version]);

  const purgePage = async (p: PageSummary) => {
    if (await confirm({ title: `Delete "${p.title || 'Untitled'}" for good?`, body: 'The page, its sub-pages and their attachments are erased from the vault. This cannot be undone.', action: 'Delete for good' }))
      await change({ op: 'purge_page', id: p.id }, 'Deleted for good');
  };
  const purgeFile = async (a: AssetInfo) => {
    if (await confirm({ title: `Delete "${a.name}" for good?`, body: 'The file and its earlier versions are erased from the vault. This cannot be undone.', action: 'Delete for good' }))
      await change({ op: 'purge_asset', asset: a.id }, 'Deleted for good');
  };
  const emptyTrash = async () => {
    const p = pages ?? [];
    const f = files ?? [];
    const what = [p.length ? plural(p.length, 'page') : '', f.length ? plural(f.length, 'file') : ''].filter(Boolean).join(' and ');
    if (!(await confirm({ title: 'Empty the trash?', body: `${what}, with the sub-pages and attachments of those pages, are erased from the vault. This cannot be undone.`, action: 'Empty trash' }))) return;
    // Files first: a file whose page is purged too would be gone already.
    for (const a of f) await change({ op: 'purge_asset', asset: a.id });
    for (const x of p) await change({ op: 'purge_page', id: x.id });
  };

  const loading = pages === null || files === null;
  const empty = !loading && pages.length === 0 && files.length === 0;
  return (
    <PageFrame
      title="Trash"
      actions={
        !loading && !empty ? (
          <Button variant="danger" size="sm" onClick={() => void emptyTrash()}>
            <Trash2 /> Empty trash
          </Button>
        ) : null
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {loading ? (
          <div className="text-[13px] text-faint">Loading…</div>
        ) : empty ? (
          <Empty icon={Trash2} title="Trash is empty">
            Pages and files you move to the trash wait here until you restore or delete them.
          </Empty>
        ) : (
          <div className="mx-auto max-w-[800px] space-y-6">
            {pages.length > 0 && (
              <section>
                <SectionLabel right={<span className="tabular-nums">{pages.length}</span>}>Pages</SectionLabel>
                <div className="space-y-px">
                  {pages.map((p) => (
                    <Row
                      key={p.id}
                      icon={<PageIcon icon={p.icon} kind={p.kind} className="size-4" />}
                      name={p.title || 'Untitled'}
                      detail={`deleted ${relative(p.deleted_at)}`}
                      onRestore={() => void change({ op: 'restore_page', id: p.id }, 'Restored')}
                      onPurge={() => void purgePage(p)}
                    />
                  ))}
                </div>
              </section>
            )}
            {files.length > 0 && (
              <section>
                <SectionLabel right={<span className="tabular-nums">{files.length}</span>}>Files</SectionLabel>
                <div className="space-y-px">
                  {files.map((a) => (
                    <Row
                      key={a.id}
                      icon={a.mime.startsWith('image/') ? <ImagePlus className="size-4 text-blue" /> : a.mime === 'application/pdf' ? <FileText className="size-4 text-red" /> : <Paperclip className="size-4 text-green" />}
                      name={a.name}
                      detail={`${formatBytes(a.size)} · ${a.page_title !== null ? `from ${a.page_title || 'Untitled'}${a.page_in_trash ? ' (in the trash)' : ''} · ` : ''}deleted ${relative(a.deleted_at)}`}
                      onRestore={() => void change({ op: 'restore_asset', asset: a.id }, a.page_in_trash ? `Restored. Its page "${a.page_title || 'Untitled'}" is in the trash: restore the page to see the file.` : 'Restored')}
                      onPurge={() => void purgeFile(a)}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </PageFrame>
  );
}

function Row({ icon, name, detail, onRestore, onPurge }: { icon: ReactNode; name: string; detail: string; onRestore(): void; onPurge(): void }) {
  return (
    <div className="group flex h-9 items-center gap-2 rounded-md px-2 text-[13px] hover:bg-hover">
      {icon}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span className="shrink-0 truncate text-[11.5px] text-faint">{detail}</span>
      <Button size="sm" onClick={onRestore}>
        <RotateCcw /> Restore
      </Button>
      <Button variant="danger" size="sm" onClick={onPurge}>
        Delete for good
      </Button>
    </div>
  );
}
