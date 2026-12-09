// Settings → Backup: encrypted backups (daily and by hand) and an export any app opens.
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { ArchiveRestore, CircleCheck, FileDown, FolderOpen, Loader2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { formatBytes } from '@/components/asset-viewer';
import { Button, Select } from '@/components/ui';
import { api, type BackupStatus, type ExportReport } from '@/lib/api';
import { useConfirm } from '@/lib/confirm';
import { useToast } from '@/lib/toast';
import { cn, message, plural, relative, shortPath } from '@/lib/utils';

const KEEP = [7, 14, 30, 90];
const DAY_MS = 24 * 3600 * 1000;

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

export function BackupSection() {
  const toast = useToast();
  const confirm = useConfirm();
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [busy, setBusy] = useState<'auto' | 'once' | null>(null);

  const load = useCallback(() => void api.backupStatus().then(setStatus, (e) => toast(message(e), 'error')), [toast]);
  useEffect(load, [load]);

  const pick = async (title: string) => {
    const dir = await openDialog({ directory: true, title });
    return typeof dir === 'string' ? dir : null;
  };

  const setDir = async () => {
    if (!status) return;
    const dir = await pick('Choose a folder for daily backups');
    if (!dir) return;
    try {
      await api.setBackupConfig({ ...status.config, dir });
      await run('auto');
    } catch (e) {
      toast(message(e), 'error');
      load();
    }
  };

  const turnOff = async () => {
    if (!status) return;
    await api.setBackupConfig({ ...status.config, dir: null }).catch((e) => toast(message(e), 'error'));
    load();
  };

  const setKeep = async (keep: number) => {
    if (!status) return;
    const extra = status.backups.length - keep;
    if (extra > 0 && !(await confirm({ title: `Delete ${plural(extra, 'older daily backup')}?`, body: `The next daily backup keeps the newest ${keep} and deletes the ${plural(extra, 'older one')} of this vault from the folder. Backups made with Back up to… are not touched.`, action: 'Keep fewer' }))) return;
    await api.setBackupConfig({ ...status.config, keep }).catch((e) => toast(message(e), 'error'));
    load();
  };

  const run = async (kind: 'auto' | 'once') => {
    const dir = kind === 'once' ? await pick('Choose where to put the backup') : null;
    if (kind === 'once' && !dir) return;
    setBusy(kind);
    try {
      const r = await api.backupNow(dir);
      toast(`Backed up and checked: ${plural(r.objects, 'record')}, ${plural(r.blobs, 'file')}`);
      if (r.damaged > 0) toast(`${plural(r.damaged, 'record')} in this vault could not be opened at unlock and ${r.damaged === 1 ? 'was' : 'were'} copied as ${r.damaged === 1 ? 'it is' : 'they are'}. See Settings → Vault.`, 'error');
    } catch (e) {
      toast(message(e), 'error');
    } finally {
      setBusy(null);
      load();
    }
  };

  if (!status) return <div className="h-24 text-[13px] text-faint">Loading…</div>;
  const { config, backups } = status;
  const newest = backups[0];
  const stale = !newest || Date.now() - new Date(newest.at).getTime() > 2 * DAY_MS;

  return (
    <div>
      <Row
        title="Daily backup"
        hint="Once a day while the vault is open, Quire copies it into one encrypted file in this folder, then reads the copy back to check it. Pick a folder on another disk or in a synced folder. Older backups past the number to keep are deleted."
      >
        {config.dir ? (
          <Button size="sm" variant="ghost" onClick={() => void turnOff()}>
            Turn off
          </Button>
        ) : (
          <Button size="sm" onClick={() => void setDir()}>
            <FolderOpen /> Choose folder…
          </Button>
        )}
      </Row>
      {config.dir && (
        <div className="mb-2 space-y-2 rounded-md border border-border bg-muted/40 p-2.5 text-[12.5px]">
          <div className="flex items-center gap-2">
            <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate font-mono text-[12px]" title={config.dir}>
              {shortPath(config.dir, 4)}
            </span>
            <Button size="sm" variant="ghost" onClick={() => void setDir()}>
              Change…
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <span className="flex-1 text-muted-foreground">Keep the newest</span>
            <Select aria-label="Backups to keep" className="w-32" value={config.keep} onChange={(e) => void setKeep(Number(e.target.value))}>
              {(KEEP.includes(config.keep) ? KEEP : [...KEEP, config.keep].sort((a, b) => a - b)).map((n) => (
                <option key={n} value={n}>
                  {n} backups
                </option>
              ))}
            </Select>
          </div>
          <div className={cn('flex items-center gap-1.5', stale ? 'text-amber' : 'text-muted-foreground')}>
            {stale ? <TriangleAlert className="size-3.5 shrink-0" /> : <CircleCheck className="size-3.5 shrink-0 text-green" />}
            <span className="flex-1">{newest ? `Last backup ${relative(newest.at)} · ${formatBytes(newest.bytes)} · ${plural(backups.length, 'backup')} kept` : 'No backup yet'}</span>
            <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void run('auto')}>
              {busy === 'auto' ? <Loader2 className="animate-spin" /> : <ArchiveRestore />} Back up now
            </Button>
          </div>
        </div>
      )}
      <Row title="Back up once" hint="One encrypted backup file in a folder you choose, for a USB disk or a copy you send somewhere. It opens only with this vault's passphrase or recovery key.">
        <Button size="sm" disabled={busy !== null} onClick={() => void run('once')}>
          {busy === 'once' ? <Loader2 className="animate-spin" /> : <ArchiveRestore />} Back up to…
        </Button>
      </Row>
      <p className="pt-1 text-[12.5px] text-muted-foreground">
        To restore, lock the vault and choose <span className="font-medium text-foreground">Restore a backup…</span> on the vault list. The backup becomes a new vault folder; this vault is not changed.
      </p>
    </div>
  );
}
