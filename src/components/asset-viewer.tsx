// Show an attachment: images and PDFs inline (decrypted in memory), anything else as a card
// with "Save a copy…".
import { save } from '@tauri-apps/plugin-dialog';
import { Download, File } from 'lucide-react';
import { Button, Dialog } from '@/components/ui';
import { api, assetUrl, type AssetInfo } from '@/lib/api';
import { useToast } from '@/lib/toast';
import { message } from '@/lib/utils';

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

export function AssetViewer({ asset, onClose }: { asset: AssetInfo | null; onClose(): void }) {
  const saveAsset = useSaveAsset();
  if (!asset) return null;
  const image = asset.mime.startsWith('image/');
  const pdf = asset.mime === 'application/pdf';
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={asset.name} description={`${formatBytes(asset.size)} · ${asset.mime}`} width={pdf ? 900 : 720}>
      <div className="flex min-h-40 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
        {image ? (
          <img src={assetUrl(asset.id)} alt={asset.name} className="max-h-[60vh] max-w-full object-contain" />
        ) : pdf ? (
          <iframe title={asset.name} src={assetUrl(asset.id)} className="h-[65vh] w-full border-0 bg-white" />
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
