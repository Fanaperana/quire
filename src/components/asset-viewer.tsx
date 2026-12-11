// Show an attachment: PDFs in the pdf.js viewer (decrypted in memory); everything else
// through FilePreview (images, video, audio, text, JSON, CSV, Markdown, code), else a card.
import { save } from '@tauri-apps/plugin-dialog';
import { Download } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { FilePreview } from '@/components/file-preview';
import { Button, Dialog } from '@/components/ui';
import { api, type AssetInfo } from '@/lib/api';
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
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={asset.name} description={`${formatBytes(asset.size)} · ${asset.mime}`} width={960}>
      <div className="min-h-40 overflow-hidden rounded-lg border border-border bg-muted/40 p-3">
        <FilePreview asset={asset} big />
      </div>
      <div className="mt-3 flex justify-end">
        <Button size="md" onClick={() => void saveAsset(asset)}>
          <Download /> Save a copy…
        </Button>
      </div>
    </Dialog>
  );
}
