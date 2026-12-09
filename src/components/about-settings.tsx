// Settings → About: the version, updates, and where releases and the source live.
import { getVersion } from '@tauri-apps/api/app';
import { openUrl } from '@tauri-apps/plugin-opener';
import { CircleCheck, Download, ExternalLink, Loader2, RefreshCw, RotateCw, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatBytes } from '@/components/asset-viewer';
import { Button } from '@/components/ui';
import { checkForUpdates, downloadUpdate, restartToUpdate, useUpdates } from '@/lib/updates';
import { relative } from '@/lib/utils';

const RELEASES = 'https://github.com/Fanaperana/quire/releases';

export function AboutSection() {
  const u = useUpdates();
  const [version, setVersion] = useState('');
  useEffect(() => void getVersion().then(setVersion, () => {}), []);

  return (
    <div className="space-y-3 text-[13px]">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-medium">Quire {version}</div>
          <p className="text-[12.5px] text-muted-foreground">Encrypted, local-first notes, docs and tasks. MIT licence.</p>
        </div>
        <Button size="sm" variant="ghost" onClick={() => void openUrl(RELEASES)}>
          <ExternalLink /> Releases
        </Button>
      </div>
      <div className="rounded-md border border-border bg-muted/40 p-2.5">
        <div className="flex items-center gap-2">
          <Status />
          {(u.phase === 'idle' || u.phase === 'none' || u.phase === 'error') && (
            <Button size="sm" variant="ghost" onClick={() => void checkForUpdates()}>
              <RefreshCw /> Check for updates
            </Button>
          )}
          {u.phase === 'available' && (
            <Button size="sm" onClick={() => void downloadUpdate()}>
              <Download /> Download {u.version}
            </Button>
          )}
          {u.phase === 'ready' && (
            <Button size="sm" variant="primary" onClick={() => void restartToUpdate()}>
              <RotateCw /> Restart to update
            </Button>
          )}
        </div>
        {u.error && u.phase !== 'error' && <p className="mt-1.5 text-[12.5px] text-amber">{u.error}</p>}
        {u.notes && (u.phase === 'available' || u.phase === 'ready') && <p className="mt-1.5 whitespace-pre-line text-[12.5px] text-muted-foreground">{u.notes}</p>}
      </div>
      <p className="text-[12.5px] text-muted-foreground">
        Quire checks for a new version once a day. It downloads one only when you ask, checks its signature, and locks the vault before it installs it.
      </p>
    </div>
  );
}

function Status() {
  const u = useUpdates();
  const line = (icon: React.ReactNode, text: string, tone = 'text-muted-foreground') => (
    <span className={`flex min-w-0 flex-1 items-center gap-1.5 ${tone}`}>
      {icon}
      <span className="truncate">{text}</span>
    </span>
  );
  switch (u.phase) {
    case 'checking':
      return line(<Loader2 className="size-3.5 animate-spin" />, 'Checking for updates…');
    case 'none':
      return line(<CircleCheck className="size-3.5 text-green" />, `Up to date · checked ${relative(u.checkedAt)}`);
    case 'available':
      return line(<Download className="size-3.5 text-signal" />, `Quire ${u.version} is available`, 'text-foreground');
    case 'downloading':
      return line(<Loader2 className="size-3.5 animate-spin" />, u.total ? `Downloading… ${formatBytes(u.got)} of ${formatBytes(u.total)}` : 'Downloading…');
    case 'ready':
      return line(<CircleCheck className="size-3.5 text-green" />, `Quire ${u.version} is ready to install`, 'text-foreground');
    case 'installing':
      return line(<Loader2 className="size-3.5 animate-spin" />, 'Installing…');
    case 'error':
      return line(<TriangleAlert className="size-3.5 shrink-0" />, `Could not check: ${u.error ?? 'no connection'}`, 'text-amber');
    default:
      return line(<RefreshCw className="size-3.5" />, u.checkedAt ? `Last checked ${relative(u.checkedAt)}` : 'Not checked yet');
  }
}
