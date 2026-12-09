// Show an attachment: images inline and PDFs in the pdf.js viewer (decrypted in memory),
// anything else as a card with "Save a copy…".
import { save } from '@tauri-apps/plugin-dialog';
import { Download, File } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { Button, Dialog } from '@/components/ui';
import { api, assetUrl, type AssetInfo } from '@/lib/api';
import { useToast } from '@/lib/toast';
import { message } from '@/lib/utils';

// pdf.js is about 1 MB: it loads the first time a PDF opens.
const PdfViewer = lazy(() => import('@/components/pdf/pdf-viewer').then((m) => ({ default: m.PdfViewer })));

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function useSaveAsset() {
  const toast = useToast();
  return async (a: { id: string; name: string }) => {
    const path = await save({ defaultPath: a.name, title: 'Save a decrypted copy' });
    if (!path) return;
    try {
      await api.saveAsset(a.id, path);
      toast('Saved a decrypted copy');
    } catch (e) {
      toast(message(e), 'error');
    }
  };
}

export function AssetViewer({ asset, onClose, find }: { asset: AssetInfo | null; onClose(): void; find?: string }) {
  const saveAsset = useSaveAsset();
  if (!asset) return null;
  if (asset.mime === 'application/pdf')
    return (
      <Suspense fallback={null}>
        <PdfViewer asset={asset} onClose={onClose} find={find} />
      </Suspense>
    );
  const image = asset.mime.startsWith('image/');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={asset.name} description={`${formatBytes(asset.size)} · ${asset.mime}`} width={720}>
      <div className="flex min-h-40 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
        {image ? (
          <img src={assetUrl(asset.id)} alt={asset.name} className="max-h-[60vh] max-w-full object-contain" />
        ) : (
          <div className="flex flex-col items-center gap-2 py-10 text-[13px] text-muted-foreground">
            <File className="size-8 text-faint" strokeWidth={1.5} />
            No preview for this kind of file.
          </div>
        )}
      </div>
      <div className="mt-3 flex justify-end">
        <Button size="md" onClick={() => void saveAsset(asset)}>
          <Download /> Save a copy…
        </Button>
      </div>
    </Dialog>
  );
}
