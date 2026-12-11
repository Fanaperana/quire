// A file in the side drawer: its preview (FilePreview: images, PDF pages, media, text of any
// kind, or a card), its details and the actions on it. "Open full" shows the full viewer, as a double-click in Files does.
import { ArrowUpRight, Download, File, FileAudio, FileCode, FileText, FileVideo, Image as ImageIcon, Maximize2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AssetViewer, formatBytes, useSaveAsset } from '@/components/asset-viewer';
import { FilePreview, previewKind, type PreviewKind } from '@/components/file-preview';
import { TagEditor } from '@/components/tag-editor';
import { Button, Tip } from '@/components/ui';
import { api, type AssetInfo } from '@/lib/api';
import { useApp } from '@/lib/store';
import { relative } from '@/lib/utils';

const ICONS: Record<PreviewKind, typeof File> = { image: ImageIcon, pdf: FileText, video: FileVideo, audio: FileAudio, json: FileCode, csv: FileText, markdown: FileText, text: FileCode, none: File };

export function FilePeek({ id }: { id: string }) {
  const { version, go, closePeek, change } = useApp();
  const saveAsset = useSaveAsset();
  const [asset, setAsset] = useState<AssetInfo | null | undefined>(undefined);
  const [full, setFull] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    void api.files(false).then(
      (all) => live && setAsset(all.find((a) => a.id === id) ?? null),
      () => live && setAsset(null),
    );
    return () => {
      live = false;
    };
  }, [id, version]);

  if (asset === undefined) return null;
  if (asset === null)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-[13px] text-muted-foreground">
        This file is gone or in the trash.
        <Button size="sm" onClick={closePeek}>
          Close
        </Button>
      </div>
    );

  const kind = previewKind(asset);
  const Icon = ICONS[kind];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-2">
        <Icon className="ml-1 size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate px-1 text-[13px] font-medium" title={asset.name}>
          {asset.name}
        </span>
        <Button size="sm" variant="ghost" onClick={() => setFull(true)}>
          <Maximize2 /> Open full
        </Button>
        <Tip label="Save a copy…">
          <button aria-label="Save a copy" onClick={() => void saveAsset(asset)} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground">
            <Download className="size-3.5" />
          </button>
        </Tip>
        <Tip label="Close (Esc)">
          <button aria-label="Close" onClick={closePeek} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground">
            <X className="size-4" />
          </button>
        </Tip>
      </header>

      <div className="shrink-0 space-y-1.5 border-b border-border px-4 py-3 text-[12.5px]">
        <div className="flex gap-3 text-muted-foreground">
          <span>{formatBytes(asset.size)}</span>
          <span>{asset.mime}</span>
          <span title={asset.created_at}>Added {relative(asset.created_at)}</span>
        </div>
        {asset.page && (
          <button onClick={() => go({ name: 'page', id: asset.page! })} className="flex max-w-full items-center gap-1 text-muted-foreground hover:text-foreground hover:underline">
            <span className="shrink-0">On</span>
            <span className="truncate">{asset.page_title || 'Untitled'}</span>
            <ArrowUpRight className="size-3 shrink-0" />
          </button>
        )}
        <TagEditor on="file" tags={asset.tags} onChange={(tags) => void change({ op: 'set_asset_tags', asset: asset.id, tags })} />
      </div>

      <div ref={scroller} className="min-h-0 flex-1 overflow-auto bg-muted/40 p-4" onDoubleClick={() => (kind === 'image' || kind === 'pdf') && setFull(true)}>
        {/* A double-click in text selects a word, so only pictures open full on one. */}
        <FilePreview asset={asset} root={scroller.current} onSave={() => void saveAsset(asset)} />
      </div>
      {full && <AssetViewer asset={asset} onClose={() => setFull(false)} />}
    </div>
  );
}
