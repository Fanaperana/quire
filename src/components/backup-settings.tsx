// Settings → Backup: export the vault as plain files any app opens.
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { FileDown, FolderOpen, Loader2, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { api, type ExportReport } from '@/lib/api';
import { useToast } from '@/lib/toast';
import { message, plural } from '@/lib/utils';

function Row({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2 text-[13px]">
      <div className="min-w-0 flex-1">
        <div className="font-medium">{title}</div>
        <p className="mt-0.5 text-[12.5px] text-muted-foreground">{hint}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function ExportSection() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<ExportReport | null>(null);

  const run = async () => {
    const parent = await openDialog({ directory: true, title: 'Choose where to put the export' });
    if (typeof parent !== 'string') return;
    setBusy(true);
    try {
      const r = await api.exportVault(parent);
      setLast(r);
      toast(`Exported ${plural(r.pages + r.databases, 'page')} and ${plural(r.files, 'file')}`);
    } catch (e) {
      toast(message(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <Row
        title="Export everything"
        hint="Pages as Markdown, databases as CSV, attachments as files, in a new folder. Any editor opens them. The files are not encrypted: keep them somewhere safe. Items in the trash stay out."
      >
        <Button size="sm" onClick={() => void run()} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <FileDown />} {busy ? 'Exporting…' : 'Export…'}
        </Button>
      </Row>
      {last && (
        <div className="mt-1 rounded-md border border-border bg-muted/40 p-2.5 text-[12.5px]">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-mono text-[12px]" title={last.dir}>
              {last.dir}
            </span>
            <Button size="sm" variant="ghost" onClick={() => void revealItemInDir(last.dir).catch((e) => toast(message(e), 'error'))}>
              <FolderOpen /> Show
            </Button>
          </div>
          <div className="text-muted-foreground tabular-nums">
            {plural(last.pages, 'page')} · {plural(last.databases, 'database')} · {plural(last.files, 'file')}
          </div>
          {last.failed.length > 0 && (
            <div className="mt-1.5 flex items-start gap-1.5 text-amber">
              <TriangleAlert className="mt-px size-3.5 shrink-0" />
              {plural(last.failed.length, 'file')} could not be read and is missing from the export. Its bytes are damaged or not on this device.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
