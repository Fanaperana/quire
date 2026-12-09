// Loads an attachment into a pdf.js viewer and tracks what the toolbar shows: the page, the zoom,
// find matches, unsaved edits and the password prompt. The bytes come from memory, never the disk.

import { openUrl } from '@tauri-apps/plugin-opener';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { EventBus, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs';
import { useEffect, useRef, useState } from 'react';
import { api, type AssetInfo } from '@/lib/api';
import { message } from '@/lib/utils';
import { AnnotationMode, PasswordResponses, englishL10n, loadViewer, openPdf } from './pdfjs';
import { HIGHLIGHT_COLORS } from './pdf-edit';
import { PRESETS } from './pdf-zoom';

export interface Tools {
  bus: EventBus;
  viewer: PDFViewer;
  links: PDFLinkService;
}

export interface Matches {
  current: number;
  total: number;
  notFound: boolean;
}

/** A password-protected PDF waits here for the password (`wrong` after a bad one). */
export interface Locked {
  submit(pw: string): void;
  wrong: boolean;
}

interface Hooks {
  /** Words to find as soon as the pages show; used on the first load only. */
  initialFind?: string;
  /** Called with those words when the first load starts the find. */
  onFind(words: string): void;
  /** Called when the document is unloaded (close, save or restore). */
  onUnload(): void;
}

/** `reload`: bump it to load the bytes again (after a version is restored or saved). */
export function usePdfViewer(asset: AssetInfo, reload: number, hooks: Hooks) {
  const container = useRef<HTMLDivElement>(null);
  const viewerEl = useRef<HTMLDivElement>(null);
  const tools = useRef<Tools | null>(null);
  const pendingFind = useRef(hooks.initialFind);
  // The load effect runs once per file; read the latest callbacks through a ref.
  const latest = useRef(hooks);
  latest.current = hooks;
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState<Locked | null>(null);
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState({ value: 'page-width', pct: 100 });
  const [matches, setMatches] = useState<Matches>({ current: 0, total: 0, notFound: false });
  const [dirty, setDirty] = useState(false);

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
            latest.current.onFind(words);
            bus.dispatch('find', { source: null, type: '', query: words, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: false, matchDiacritics: false });
          }
        });
        bus.on('pagechanging', (e: { pageNumber: number }) => setPage(e.pageNumber));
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
      latest.current.onUnload();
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

  return { container, viewerEl, tools, doc, error, locked, page, scale, matches, dirty };
}
