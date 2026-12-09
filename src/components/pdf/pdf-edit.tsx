// Editing a PDF in the viewer: fill its form fields, and add highlights, text boxes and drawings
// with pdf.js's annotation editors. Save writes a new PDF (pdf.js `saveDocument`) as the
// attachment's new content; the old content stays as a version (the core keeps the newest 20),
// listed in the Versions panel where any of them can be made current again.

import { Highlighter, History, MousePointer2, PenLine, Save, Type } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useState } from 'react';
import { api, indexPdfText } from '@/lib/api';
import { cn, message } from '@/lib/utils';
import { useToast } from '@/lib/toast';
import { formatBytes } from '../asset-viewer';
import { Button, Tip } from '../ui';

/** pdf.js AnnotationEditorType values for the tools offered here. */
export const EditMode = { None: 0, Text: 3, Highlight: 9, Draw: 15 } as const;
export type EditMode = (typeof EditMode)[keyof typeof EditMode];

/** pdf.js's own highlight colours (the viewer app's defaults). */
export const HIGHLIGHT_COLORS = 'yellow=#FFFF98,green=#53FFBC,blue=#80EBFF,pink=#FFCBE6,red=#FF4F5F';

const TOOLS: { mode: EditMode; label: string; icon: typeof Type }[] = [
  { mode: EditMode.None, label: 'Select and fill in forms', icon: MousePointer2 },
  { mode: EditMode.Highlight, label: 'Highlight text', icon: Highlighter },
  { mode: EditMode.Text, label: 'Add text', icon: Type },
  { mode: EditMode.Draw, label: 'Draw', icon: PenLine },
];

export function EditTools({ mode, onMode, dirty, saving, onSave, disabled }: { mode: EditMode; onMode(m: EditMode): void; dirty: boolean; saving: boolean; onSave(): void; disabled: boolean }) {
  return (
    <>
      {TOOLS.map((t) => (
        <Tip key={t.mode} label={t.label}>
          <Button variant={mode === t.mode ? 'subtle' : 'ghost'} size="icon-sm" aria-label={t.label} aria-pressed={mode === t.mode} onClick={() => onMode(t.mode)} disabled={disabled}>
            <t.icon />
          </Button>
        </Tip>
      ))}
      {dirty && (
        <Button variant="primary" size="sm" className="ml-1" onClick={onSave} disabled={saving}>
          <Save /> {saving ? 'Saving…' : 'Save'}
        </Button>
      )}
    </>
  );
}

/** Write the document with its form values and annotations as the attachment's new content. */
export async function saveEdits(doc: PDFDocumentProxy, assetId: string): Promise<number> {
  const bytes = await doc.saveDocument();
  await api.updateAssetBytes(assetId, bytes);
  doc.annotationStorage.resetModified();
  // The new content has its own text: read it again for search.
  indexPdfText();
  return bytes.length;
}

const when = (t: string) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function PdfVersions({ assetId, size, stamp, dirty, onRestored }: { assetId: string; size: number; stamp: number; dirty: boolean; onRestored(size: number): void }) {
  const toast = useToast();
  const [list, setList] = useState<Awaited<ReturnType<typeof api.assetVersions>> | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api.assetVersions(assetId).then((l) => live && setList(l), () => {});
    return () => {
      live = false;
    };
  }, [assetId, stamp]);

  const restore = async (blob: string, vsize: number) => {
    setBusy(true);
    try {
      await api.apply({ op: 'restore_asset_version', asset: assetId, blob });
      indexPdfText();
      onRestored(vsize);
      toast('Version restored. The content it replaced is kept as a version.');
    } catch (e) {
      toast(message(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!list) return null;
  return (
    <div className="flex flex-col gap-0.5 p-2 text-[12.5px]">
      <div className="flex items-center gap-1.5 px-1.5 pb-1 font-medium text-muted-foreground">
        <History className="size-3.5" /> Versions
      </div>
      <div className="rounded-md bg-hover px-2 py-1.5">
        <div className="font-medium">Current</div>
        <div className="text-faint">
          {when(list.current_at)} · {formatBytes(size)}
        </div>
      </div>
      {list.versions.map((v) => (
        <div key={v.blob} className="group rounded-md px-2 py-1.5 hover:bg-hover">
          <div>{when(v.at)}</div>
          <div className="flex items-center justify-between text-faint">
            {formatBytes(v.size)}
            <button className={cn('text-signal hover:underline disabled:opacity-50', !busy && 'opacity-0 group-hover:opacity-100 focus:opacity-100')} disabled={busy || dirty} title={dirty ? 'Save or discard your changes first' : undefined} onClick={() => void restore(v.blob, v.size)}>
              Restore
            </button>
          </div>
        </div>
      ))}
      {list.versions.length === 0 && <div className="px-2 py-1.5 text-faint">Saving changes keeps the earlier content here.</div>}
    </div>
  );
}
