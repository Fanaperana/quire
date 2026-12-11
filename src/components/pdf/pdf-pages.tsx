// A PDF as a plain column of pages, fit to the width it is given: the file drawer's preview.
// Pages draw when they scroll near view. The bytes stay in memory, like the full viewer.
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { openPdf } from './pdfjs';

function Page({ doc, n, width, root }: { doc: PDFDocumentProxy; n: number; width: number; root: HTMLElement | null }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  // pdf.js refuses a second render on a canvas while one runs: a new one waits for the old to stop.
  const running = useRef<RenderTask | null>(null);
  const [ratio, setRatio] = useState(1.414);
  useEffect(() => {
    const el = box.current;
    if (!el || !width) return;
    let live = true;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        void (async () => {
          const page = await doc.getPage(n);
          const prev = running.current;
          if (prev) {
            prev.cancel();
            await prev.promise.catch(() => {});
          }
          const c = canvas.current;
          if (!live || !c) return;
          const base = page.getViewport({ scale: 1 });
          setRatio(base.height / base.width);
          const viewport = page.getViewport({ scale: (width / base.width) * Math.min(window.devicePixelRatio || 1, 2) });
          c.width = Math.floor(viewport.width);
          c.height = Math.floor(viewport.height);
          const task = page.render({ canvas: c, viewport });
          running.current = task;
          await task.promise.catch(() => {});
          if (running.current === task) running.current = null;
        })();
      },
      { root, rootMargin: '600px 0px' },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
      running.current?.cancel();
    };
  }, [doc, n, width, root]);
  return (
    <div ref={box} aria-label={`Page ${n}`} className="overflow-hidden rounded-sm bg-white shadow-sm ring-1 ring-border" style={{ width, height: Math.round(width * ratio) }}>
      <canvas ref={canvas} className="block h-full w-full" />
    </div>
  );
}

export function PdfPages({ assetId, root }: { assetId: string; root: HTMLElement | null }) {
  const host = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    let task: ReturnType<typeof openPdf> | null = null;
    let live = true;
    setDoc(null);
    setFailed(false);
    void api
      .assetBytes(assetId)
      .then((bytes) => {
        if (!live) return;
        task = openPdf(bytes);
        return task.promise.then((d) => live && setDoc(d));
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
      void task?.destroy();
    };
  }, [assetId]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={host} className="flex flex-col items-center gap-3">
      {failed && <p className="py-8 text-[13px] text-muted-foreground">This PDF cannot be shown here. Open it in full to unlock or read it.</p>}
      {!doc && !failed && <p className="py-8 text-[13px] text-faint">Loading…</p>}
      {doc && width > 0 && Array.from({ length: doc.numPages }, (_, i) => <Page key={i} doc={doc} n={i + 1} width={width} root={root} />)}
    </div>
  );
}
