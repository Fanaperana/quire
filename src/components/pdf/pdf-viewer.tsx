// A full PDF viewer on pdf.js: continuous pages with selectable text and working links,
// thumbnails, the outline, find with highlights (match case, whole words), page jump, zoom
// (fit width, fit page, 25% to 400%), rotation, print and Save a copy, plus form filling and
// annotations with versions (pdf-edit.tsx). The PDF is decrypted into memory by the core and never
// touches the disk. Loading lives in use-pdf-viewer.ts; this file holds the dialog and its actions.

import 'pdfjs-dist/web/pdf_viewer.css';
import { Download, History, List, LayoutGrid, Printer, RotateCw, Search, X } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { AssetInfo } from '@/lib/api';
import { useToast } from '@/lib/toast';
import { cn, message, modKey } from '@/lib/utils';
import { formatBytes, useSaveAsset } from '../asset-viewer';
import { Button, Input, Tip } from '../ui';
import { PdfOutline, PdfThumbnails } from './pdf-sidebar';
import { printPdf } from './pdf-print';
import { EditMode, EditTools, PdfVersions, saveEdits } from './pdf-edit';
import { FindBar, type FindState, type FindType } from './pdf-find';
import { PasswordPrompt, UnsavedPrompt } from './pdf-prompts';
import { ZoomControls, nextZoom } from './pdf-zoom';
import { usePdfViewer } from './use-pdf-viewer';

type Side = 'thumbs' | 'outline' | 'versions';

/** `find`: words to look for as soon as the pages show (opened from a search result). */
export function PdfViewer({ asset, onClose, find: initialFind }: { asset: AssetInfo; onClose(): void; find?: string }) {
  const toast = useToast();
  const saveAsset = useSaveAsset();
  const findInput = useRef<HTMLInputElement>(null);
  const [side, setSide] = useState<Side | null>('thumbs');
  const [mode, setMode] = useState<EditMode>(EditMode.None);
  const [saving, setSaving] = useState(false);
  const [askClose, setAskClose] = useState(false);
  const [size, setSize] = useState(asset.size);
  /** Bumped to load the bytes again (after a version is restored or saved). */
  const [reload, setReload] = useState(0);
  const [find, setFind] = useState<FindState>({ open: false, query: '', caseSensitive: false, entireWord: false });
  const [printing, setPrinting] = useState<number | null>(null);
  const { container, viewerEl, tools, doc, error, locked, page, scale, matches, dirty } = usePdfViewer(asset, reload, {
    initialFind,
    onFind: (words) => setFind((f) => ({ ...f, open: true, query: words })),
    onUnload: () => setMode(EditMode.None),
  });
  const [pageText, setPageText] = useState('1');
  useEffect(() => setPageText(String(page)), [page]);

  const goTo = useCallback(
    (n: number) => {
      const v = tools.current?.viewer;
      if (v && n >= 1 && n <= v.pagesCount) v.currentPageNumber = n;
    },
    [tools],
  );
  const setZoom = (value: string | number) => {
    const v = tools.current?.viewer;
    if (v) v.currentScaleValue = String(value);
  };
  const zoomStep = (dir: 1 | -1) => {
    const next = nextZoom(scale.pct, dir);
    if (next) setZoom(next);
  };
  const rotate = () => {
    const v = tools.current?.viewer;
    if (v) v.pagesRotation = (v.pagesRotation + 90) % 360;
  };
  const runFind = (type: FindType, opts: Partial<FindState> & { previous?: boolean } = {}) => {
    const f = { ...find, ...opts };
    tools.current?.bus.dispatch('find', { source: null, type, query: f.query, caseSensitive: f.caseSensitive, entireWord: f.entireWord, highlightAll: true, findPrevious: !!opts.previous, matchDiacritics: false });
  };
  const openFind = () => {
    setFind((f) => ({ ...f, open: true }));
    setTimeout(() => findInput.current?.select(), 0);
  };
  const closeFind = () => {
    setFind((f) => ({ ...f, open: false }));
    tools.current?.bus.dispatch('findbarclose', { source: null });
  };
  const pickMode = (m: EditMode) => {
    const v = tools.current?.viewer;
    if (!v) return;
    v.annotationEditorMode = { mode: m };
    setMode(m);
  };
  const save = async () => {
    if (!doc || saving) return false;
    setSaving(true);
    try {
      setSize(await saveEdits(doc, asset.id));
      setReload((n) => n + 1);
      toast('Saved. The earlier content is kept as a version.');
      return true;
    } catch (e) {
      toast(`The PDF could not be saved: ${message(e)}`, 'error');
      return false;
    } finally {
      setSaving(false);
    }
  };
  /** Close, asking first when there are unsaved changes. */
  const requestClose = () => (dirty ? setAskClose(true) : onClose());
  const print = async () => {
    if (!doc || printing !== null) return;
    setPrinting(0);
    try {
      await printPdf(doc, (n) => setPrinting(n));
    } catch (e) {
      toast(message(e), 'error');
    } finally {
      setPrinting(null);
    }
  };
  const toggleSide = (s: Side) => setSide((cur) => (cur === s ? null : s));

  const onKey = (e: ReactKeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (dirty) void save();
    } else if (mod && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openFind();
    } else if (mod && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      zoomStep(1);
    } else if (mod && e.key === '-') {
      e.preventDefault();
      zoomStep(-1);
    } else if (mod && e.key === '0') {
      e.preventDefault();
      setZoom('page-width');
    } else if (mod && e.key.toLowerCase() === 'p') {
      e.preventDefault();
      void print();
    } else if (e.key === 'Escape' && find.open) {
      e.preventDefault();
      closeFind();
    }
  };

  const pages = doc?.numPages ?? 0;
  return (
    <D.Root open onOpenChange={(o) => !o && requestClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-black/50 animate-in fade-in" />
        <D.Content
          aria-describedby={undefined}
          onKeyDown={onKey}
          onEscapeKeyDown={(e) => find.open && e.preventDefault()}
          // Focus the pages, not the first button: arrow keys scroll at once, and no tooltip opens.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            container.current?.focus();
          }}
          className="fixed inset-4 z-50 flex flex-col overflow-hidden rounded-xl border border-border bg-popover shadow-2xl animate-in fade-in zoom-in-95"
        >
          {/* Toolbar */}
          <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border px-2 text-[13px]">
            <Tip label="Pages">
              <Button variant={side === 'thumbs' ? 'subtle' : 'ghost'} size="icon-sm" aria-pressed={side === 'thumbs'} aria-label="Page thumbnails" onClick={() => toggleSide('thumbs')}>
                <LayoutGrid />
              </Button>
            </Tip>
            <Tip label="Outline">
              <Button variant={side === 'outline' ? 'subtle' : 'ghost'} size="icon-sm" aria-pressed={side === 'outline'} aria-label="Outline" onClick={() => toggleSide('outline')}>
                <List />
              </Button>
            </Tip>
            <Tip label="Versions">
              <Button variant={side === 'versions' ? 'subtle' : 'ghost'} size="icon-sm" aria-pressed={side === 'versions'} aria-label="Versions" onClick={() => toggleSide('versions')}>
                <History />
              </Button>
            </Tip>
            <D.Title className="ml-1 min-w-0 flex-1 truncate font-medium">
              {asset.name} <span className="font-normal text-faint">· {formatBytes(size)}</span>
            </D.Title>
            <div className="flex items-center gap-1 tabular-nums">
              <Input
                aria-label="Page number"
                value={pageText}
                onChange={(e) => setPageText(e.target.value.replace(/\D/g, ''))}
                onKeyDown={(e) => e.key === 'Enter' && goTo(Number(pageText))}
                onBlur={() => setPageText(String(page))}
                className="h-7 w-12 text-center"
              />
              <span className="text-muted-foreground">of {pages || '…'}</span>
            </div>
            <div className="mx-1 h-5 w-px bg-border" />
            <ZoomControls scale={scale} disabled={!doc} onZoom={setZoom} onStep={zoomStep} />
            <Tip label="Rotate">
              <Button variant="ghost" size="icon-sm" aria-label="Rotate" onClick={rotate} disabled={!doc}>
                <RotateCw />
              </Button>
            </Tip>
            <div className="mx-1 h-5 w-px bg-border" />
            <EditTools mode={mode} onMode={pickMode} dirty={dirty} saving={saving} onSave={() => void save()} disabled={!doc || saving} />
            <div className="mx-1 h-5 w-px bg-border" />
            <Tip label={`Find in the PDF (${modKey} F)`}>
              <Button variant={find.open ? 'subtle' : 'ghost'} size="icon-sm" aria-label="Find in the PDF" onClick={() => (find.open ? closeFind() : openFind())} disabled={!doc}>
                <Search />
              </Button>
            </Tip>
            <Tip label={`Print (${modKey} P)`}>
              <Button variant="ghost" size="icon-sm" aria-label="Print" onClick={() => void print()} disabled={!doc || printing !== null}>
                <Printer />
              </Button>
            </Tip>
            <Tip label="Save a decrypted copy">
              <Button variant="ghost" size="icon-sm" aria-label="Save a copy" onClick={() => void saveAsset(asset)}>
                <Download />
              </Button>
            </Tip>
            <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={requestClose}>
              <X />
            </Button>
          </div>
          {find.open && <FindBar input={findInput} find={find} matches={matches} onChange={(p) => setFind((f) => ({ ...f, ...p }))} onRun={runFind} />}
          <div className="flex min-h-0 flex-1">
            {side && (doc || side === 'versions') && (
              <div className={cn('shrink-0 overflow-y-auto border-r border-border bg-card', side === 'versions' ? 'w-[208px]' : 'w-[176px]')}>
                {side === 'versions' ? (
                  <PdfVersions assetId={asset.id} size={size} stamp={reload} dirty={dirty} onRestored={(n) => (setSize(n), setReload((r) => r + 1))} />
                ) : !doc ? null : side === 'thumbs' ? (
                  <PdfThumbnails doc={doc} current={page} onPick={goTo} />
                ) : (
                  <PdfOutline doc={doc} onPick={(dest) => void tools.current?.links.goToDestination(dest)} />
                )}
              </div>
            )}
            {/* pdf.js wants an absolutely placed scroll box with a .pdfViewer inside. */}
            <div className="relative min-w-0 flex-1 bg-muted">
              {/* Inert while saving: the save writes a snapshot, then reloads it, so an edit made in
                  between would be lost without a prompt. */}
              <div ref={container} inert={saving} className={cn('absolute inset-0 overflow-auto outline-none', saving && 'opacity-80')} tabIndex={0} aria-label="PDF pages">
                <div ref={viewerEl} className="pdfViewer" />
              </div>
              {!doc && !error && !locked && <div className="absolute inset-0 flex items-center justify-center text-[13px] text-faint">Opening…</div>}
              {locked && <PasswordPrompt locked={locked} />}
              {error && <div className="absolute inset-0 flex items-center justify-center text-[13px] text-red">{error}</div>}
              {askClose && <UnsavedPrompt saving={saving} onKeep={() => setAskClose(false)} onDiscard={onClose} onSave={() => void save().then((ok) => ok && onClose())} />}
              {printing !== null && (
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-popover px-3 py-1.5 text-[12.5px] shadow-lg" aria-live="polite">
                  Preparing to print… {printing} of {pages}
                </div>
              )}
            </div>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
