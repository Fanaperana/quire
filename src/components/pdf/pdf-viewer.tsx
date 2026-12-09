// A full PDF viewer on pdf.js: continuous pages with selectable text and working links,
// thumbnails, the outline, find with highlights (match case, whole words), page jump, zoom
// (fit width, fit page, 25% to 400%), rotation, print and Save a copy, plus form filling and
// annotations with versions (pdf-edit.tsx). The PDF is decrypted into memory by the core and never
// touches the disk.

import 'pdfjs-dist/web/pdf_viewer.css';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ChevronDown, ChevronUp, Download, History, List, LayoutGrid, Minus, Plus, Printer, RotateCw, Search, X } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { EventBus, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs';
import { Dialog as D } from 'radix-ui';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { api, type AssetInfo } from '@/lib/api';
import { useToast } from '@/lib/toast';
import { cn, message, modKey } from '@/lib/utils';
import { formatBytes, useSaveAsset } from '../asset-viewer';
import { Button, Input, Tip } from '../ui';
import { AnnotationMode, PasswordResponses, englishL10n, loadViewer, openPdf } from './pdfjs';
import { PdfOutline, PdfThumbnails } from './pdf-sidebar';
import { printPdf } from './pdf-print';
import { EditMode, EditTools, HIGHLIGHT_COLORS, PdfVersions, saveEdits } from './pdf-edit';

const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const PRESETS: Record<string, string> = { 'page-width': 'Fit width', 'page-fit': 'Fit page', auto: 'Auto' };

interface Tools {
  bus: EventBus;
  viewer: PDFViewer;
  links: PDFLinkService;
}

/** `find`: words to look for as soon as the pages show (opened from a search result). */
export function PdfViewer({ asset, onClose, find: initialFind }: { asset: AssetInfo; onClose(): void; find?: string }) {
  const toast = useToast();
  const saveAsset = useSaveAsset();
  const container = useRef<HTMLDivElement>(null);
  const viewerEl = useRef<HTMLDivElement>(null);
  const tools = useRef<Tools | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const pendingFind = useRef(initialFind);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageText, setPageText] = useState('1');
  const [scale, setScale] = useState({ value: 'page-width', pct: 100 });
  const [side, setSide] = useState<'thumbs' | 'outline' | 'versions' | null>('thumbs');
  const [mode, setMode] = useState<EditMode>(EditMode.None);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [askClose, setAskClose] = useState(false);
  const [size, setSize] = useState(asset.size);
  /** Bumped to load the bytes again (after a version is restored or saved). */
  const [reload, setReload] = useState(0);
  const [find, setFind] = useState({ open: false, query: '', caseSensitive: false, entireWord: false });
  const [matches, setMatches] = useState<{ current: number; total: number; notFound: boolean }>({ current: 0, total: 0, notFound: false });
  const [printing, setPrinting] = useState<number | null>(null);
  /** A password-protected PDF waits here for the password (`wrong` after a bad one). */
  const [locked, setLocked] = useState<{ submit(pw: string): void; wrong: boolean } | null>(null);
  const [password, setPassword] = useState('');

  // Load the bytes from memory, then hand them to a pdf.js viewer.
  useEffect(() => {
    let live = true;
    let task: ReturnType<typeof openPdf> | null = null;
    (async () => {
      try {
        const bytes = await api.assetBytes(asset.id);
        const { EventBus, LinkTarget, PDFFindController, PDFLinkService, PDFViewer } = await loadViewer();
        task = openPdf(bytes);
        task.onPassword = (submit: (pw: string) => void, reason: number) => {
          if (live) setLocked({ submit, wrong: reason === PasswordResponses.INCORRECT_PASSWORD });
        };
        const pdf = await task.promise;
        setLocked(null);
        if (!live || !container.current || !viewerEl.current) return;
        // pdf.js types these hooks as `null`; they are callbacks it calls on every change.
        const storage = pdf.annotationStorage as unknown as { onSetModified: () => void; onResetModified: () => void };
        storage.onSetModified = () => setDirty(true);
        storage.onResetModified = () => setDirty(false);
        const bus = new EventBus();
        const links = new PDFLinkService({ eventBus: bus, externalLinkTarget: LinkTarget.BLANK, externalLinkRel: 'noopener noreferrer nofollow' });
        const findController = new PDFFindController({ eventBus: bus, linkService: links });
        // The l10n stub has the methods pdf.js calls; its type is internal to pdf.js.
        // Form fields can be typed in; Save writes the values into the PDF (no form scripts run).
        const viewer = new PDFViewer({
          container: container.current,
          viewer: viewerEl.current,
          eventBus: bus,
          linkService: links,
          findController,
          l10n: englishL10n as never,
          annotationMode: AnnotationMode.ENABLE_FORMS,
          annotationEditorHighlightColors: HIGHLIGHT_COLORS,
        });
        links.setViewer(viewer);
        bus.on('pagesinit', () => {
          viewer.currentScaleValue = 'page-width';
          // Only on the first load: not again after a save or a restore reloads the file.
          const words = pendingFind.current;
          pendingFind.current = undefined;
          if (words) {
            setFind((f) => ({ ...f, open: true, query: words }));
            bus.dispatch('find', { source: null, type: '', query: words, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: false, matchDiacritics: false });
          }
        });
        bus.on('pagechanging', (e: { pageNumber: number }) => {
          setPage(e.pageNumber);
          setPageText(String(e.pageNumber));
        });
        bus.on('scalechanging', (e: { scale: number; presetValue?: string }) => setScale({ value: e.presetValue ?? '', pct: Math.round(e.scale * 100) }));
        const onCount = (e: { matchesCount?: { current: number; total: number }; state?: number }) =>
          setMatches((m) => ({ current: e.matchesCount?.current ?? m.current, total: e.matchesCount?.total ?? m.total, notFound: e.state === 1 }));
        bus.on('updatefindmatchescount', onCount);
        bus.on('updatefindcontrolstate', onCount);
        viewer.setDocument(pdf);
        links.setDocument(pdf, null);
        tools.current = { bus, viewer, links };
        setDoc(pdf);
        // A locked PDF is skipped by the background reader: read its text now that it is open.
        if (!asset.has_text) void import('./pdf-text').then(async (m) => api.setAssetText(asset.id, asset.blob, await m.documentText(pdf))).catch(() => {});
      } catch (e) {
        if (live) setError(`This PDF could not be opened: ${message(e)}`);
      }
    })();
    return () => {
      live = false;
      tools.current?.viewer.setDocument(null as never);
      tools.current = null;
      setDoc(null);
      setDirty(false);
      setMode(EditMode.None);
      void task?.destroy();
    };
  }, [asset.id, reload]);

  // Keep "fit width" and "fit page" fitted when the window or the sidebar changes size.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const v = tools.current?.viewer;
      if (v && PRESETS[v.currentScaleValue]) v.currentScaleValue = v.currentScaleValue;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc]);

  // Links in the PDF open in the system browser, never inside the app.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest('a');
      const href = a?.getAttribute('href');
      if (!href || href.startsWith('#')) return;
      e.preventDefault();
      if (/^(https?:|mailto:)/i.test(href)) void openUrl(href);
    };
    el.addEventListener('click', onClick);
    return () => el.removeEventListener('click', onClick);
  }, []);

  const goTo = useCallback((n: number) => {
    const v = tools.current?.viewer;
    if (v && n >= 1 && n <= v.pagesCount) v.currentPageNumber = n;
  }, []);
  const setZoom = (value: string | number) => {
    const v = tools.current?.viewer;
    if (v) v.currentScaleValue = String(value);
  };
  const zoomStep = (dir: 1 | -1) => {
    const cur = scale.pct / 100;
    const next = dir > 0 ? ZOOMS.find((z) => z > cur + 0.01) : [...ZOOMS].reverse().find((z) => z < cur - 0.01);
    if (next) setZoom(next);
  };
  const rotate = () => {
    const v = tools.current?.viewer;
    if (v) v.pagesRotation = (v.pagesRotation + 90) % 360;
  };
  const runFind = (type: '' | 'again' | 'casesensitivitychange' | 'entirewordchange', opts: Partial<typeof find> & { previous?: boolean } = {}) => {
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
  const zoomLabel = PRESETS[scale.value] ?? `${scale.pct}%`;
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
              <Button variant={side === 'thumbs' ? 'subtle' : 'ghost'} size="icon-sm" aria-pressed={side === 'thumbs'} aria-label="Page thumbnails" onClick={() => setSide((s) => (s === 'thumbs' ? null : 'thumbs'))}>
                <LayoutGrid />
              </Button>
            </Tip>
            <Tip label="Outline">
              <Button variant={side === 'outline' ? 'subtle' : 'ghost'} size="icon-sm" aria-pressed={side === 'outline'} aria-label="Outline" onClick={() => setSide((s) => (s === 'outline' ? null : 'outline'))}>
                <List />
              </Button>
            </Tip>
            <Tip label="Versions">
              <Button variant={side === 'versions' ? 'subtle' : 'ghost'} size="icon-sm" aria-pressed={side === 'versions'} aria-label="Versions" onClick={() => setSide((s) => (s === 'versions' ? null : 'versions'))}>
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
            <Tip label={`Zoom out (${modKey} −)`}>
              <Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => zoomStep(-1)} disabled={!doc}>
                <Minus />
              </Button>
            </Tip>
            <select
              aria-label="Zoom"
              value={PRESETS[scale.value] ? scale.value : 'custom'}
              onChange={(e) => setZoom(e.target.value)}
              disabled={!doc}
              className="h-7 rounded-md border border-border bg-transparent px-1.5 text-[12.5px] tabular-nums"
            >
              {Object.entries(PRESETS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
              {!PRESETS[scale.value] && (
                <option value="custom" disabled>
                  {zoomLabel}
                </option>
              )}
              {ZOOMS.map((z) => (
                <option key={z} value={z}>
                  {Math.round(z * 100)}%
                </option>
              ))}
            </select>
            <Tip label={`Zoom in (${modKey} +)`}>
              <Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => zoomStep(1)} disabled={!doc}>
                <Plus />
              </Button>
            </Tip>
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
          {find.open && (
            <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3 text-[12.5px]" role="search">
              <Input
                ref={findInput}
                aria-label="Find text"
                placeholder="Find in the PDF…"
                value={find.query}
                onChange={(e) => {
                  setFind((f) => ({ ...f, query: e.target.value }));
                  runFind('', { query: e.target.value });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    runFind('again', { previous: e.shiftKey });
                  }
                }}
                className={cn('h-7 w-64', matches.notFound && find.query && 'border-red')}
              />
              <Button variant="ghost" size="icon-sm" aria-label="Previous match" onClick={() => runFind('again', { previous: true })}>
                <ChevronUp />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="Next match" onClick={() => runFind('again')}>
                <ChevronDown />
              </Button>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={find.caseSensitive} onChange={(e) => (setFind((f) => ({ ...f, caseSensitive: e.target.checked })), runFind('casesensitivitychange', { caseSensitive: e.target.checked }))} />
                Match case
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={find.entireWord} onChange={(e) => (setFind((f) => ({ ...f, entireWord: e.target.checked })), runFind('entirewordchange', { entireWord: e.target.checked }))} />
                Whole words
              </label>
              <span className="ml-auto tabular-nums text-muted-foreground" aria-live="polite">
                {!find.query ? '' : matches.total ? `${matches.current} of ${matches.total}` : matches.notFound ? 'Not found' : 'Searching…'}
              </span>
            </div>
          )}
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
              {locked && (
                <form
                  className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[13px]"
                  onSubmit={(e) => {
                    e.preventDefault();
                    locked.submit(password);
                    setPassword('');
                  }}
                >
                  <div className="font-medium">This PDF is protected with a password.</div>
                  <div className="flex gap-2">
                    <Input type="password" autoFocus aria-label="PDF password" value={password} onChange={(e) => setPassword(e.target.value)} className={cn('h-8 w-64', locked.wrong && 'border-red')} />
                    <Button size="md" type="submit" disabled={!password}>
                      Open
                    </Button>
                  </div>
                  {locked.wrong && <div className="text-red">That password is not right.</div>}
                  <div className="text-[12px] text-faint">The password is used to open the file only; Quire does not keep it.</div>
                </form>
              )}
              {error && <div className="absolute inset-0 flex items-center justify-center text-[13px] text-red">{error}</div>}
              {askClose && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/30" role="alertdialog" aria-label="Unsaved changes">
                  <div className="w-80 rounded-lg border border-border bg-popover p-4 text-[13px] shadow-xl">
                    <div className="font-medium">Save your changes to this PDF?</div>
                    <div className="mt-1 text-muted-foreground">Form values and annotations you have not saved are lost if you close.</div>
                    <div className="mt-3 flex justify-end gap-2">
                      <Button variant="ghost" size="md" onClick={() => setAskClose(false)}>
                        Keep editing
                      </Button>
                      <Button size="md" onClick={onClose}>
                        Discard
                      </Button>
                      <Button variant="primary" size="md" disabled={saving} onClick={() => void save().then((ok) => ok && onClose())}>
                        Save
                      </Button>
                    </div>
                  </div>
                </div>
              )}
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
