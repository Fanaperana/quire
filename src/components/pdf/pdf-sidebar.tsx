// The PDF viewer's sidebar: page thumbnails (drawn only when they scroll into view) and the
// document outline (bookmarks).

import { openUrl } from '@tauri-apps/plugin-opener';
import { ChevronRight } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

const THUMB_W = 128;

function Thumb({ doc, n, ratio, active, onPick, root }: { doc: PDFDocumentProxy; n: number; ratio: number; active: boolean; onPick(n: number): void; root: HTMLElement | null }) {
  const box = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || drawn) return;
    let cancel: (() => void) | null = null;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting) || !canvas.current) return;
        io.disconnect();
        void doc.getPage(n).then((page) => {
          const c = canvas.current;
          if (!c) return;
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: (THUMB_W / base.width) * Math.min(window.devicePixelRatio || 1, 2) });
          c.width = Math.floor(viewport.width);
          c.height = Math.floor(viewport.height);
          const task = page.render({ canvas: c, viewport });
          cancel = () => task.cancel();
          task.promise.then(() => setDrawn(true), () => {});
        });
      },
      { root, rootMargin: '400px 0px' },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      cancel?.();
    };
  }, [doc, n, root, drawn]);
  useEffect(() => {
    if (active) box.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  return (
    <button ref={box} onClick={() => onPick(n)} aria-label={`Page ${n}`} aria-current={active ? 'page' : undefined} className="group flex w-full flex-col items-center gap-1 py-1.5">
      <span className={cn('block overflow-hidden rounded-sm bg-white ring-1 ring-border', active ? 'ring-2 ring-signal' : 'group-hover:ring-muted-foreground')} style={{ width: THUMB_W, height: Math.round(THUMB_W * ratio) }}>
        <canvas ref={canvas} className="block h-full w-full" />
      </span>
      <span className={cn('text-[11px] tabular-nums', active ? 'text-signal' : 'text-faint')}>{n}</span>
    </button>
  );
}

export function PdfThumbnails({ doc, current, onPick }: { doc: PDFDocumentProxy; current: number; onPick(n: number): void }) {
  const [ratio, setRatio] = useState(1.294);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void doc.getPage(1).then((p) => {
      const v = p.getViewport({ scale: 1 });
      setRatio(v.height / v.width);
    });
    setRoot(list.current?.parentElement ?? null);
  }, [doc]);
  return (
    <div ref={list} className="px-2 py-1" aria-label="Pages">
      {Array.from({ length: doc.numPages }, (_, i) => (
        <Thumb key={i} doc={doc} n={i + 1} ratio={ratio} active={current === i + 1} onPick={onPick} root={root} />
      ))}
    </div>
  );
}

interface OutlineItem {
  title: string;
  dest: string | unknown[] | null;
  url: string | null;
  items: OutlineItem[];
  bold?: boolean;
  italic?: boolean;
}

function OutlineNode({ item, depth, onPick }: { item: OutlineItem; depth: number; onPick(dest: string | unknown[]): void }) {
  const [open, setOpen] = useState(depth === 0);
  const go = () => {
    if (item.dest) onPick(item.dest);
    else if (item.url && /^(https?:|mailto:)/i.test(item.url)) void openUrl(item.url);
  };
  return (
    <li>
      <div className="flex items-start" style={{ paddingLeft: depth * 10 }}>
        {item.items.length > 0 ? (
          <button aria-label={open ? 'Collapse' : 'Expand'} aria-expanded={open} onClick={() => setOpen(!open)} className="mt-1 flex size-4 shrink-0 items-center justify-center text-faint hover:text-foreground">
            <ChevronRight className={cn('size-3 transition-transform', open && 'rotate-90')} />
          </button>
        ) : (
          <span className="size-4 shrink-0" />
        )}
        <button onClick={go} className={cn('min-w-0 flex-1 rounded px-1 py-0.5 text-left text-[12.5px] leading-snug hover:bg-hover', item.bold && 'font-semibold', item.italic && 'italic')}>
          {item.title || 'Untitled'}
        </button>
      </div>
      {open && item.items.length > 0 && (
        <ul>
          {item.items.map((c, i) => (
            <OutlineNode key={i} item={c} depth={depth + 1} onPick={onPick} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function PdfOutline({ doc, onPick }: { doc: PDFDocumentProxy; onPick(dest: string | unknown[]): void }) {
  const [items, setItems] = useState<OutlineItem[] | null>(null);
  useEffect(() => {
    void doc.getOutline().then((o) => setItems((o as OutlineItem[] | null) ?? []), () => setItems([]));
  }, [doc]);
  if (items === null) return <div className="p-3 text-[12.5px] text-faint">Loading…</div>;
  if (!items.length) return <div className="p-3 text-[12.5px] text-faint">This PDF has no outline.</div>;
  return (
    <ul className="p-1.5" aria-label="Outline">
      {items.map((it, i) => (
        <OutlineNode key={i} item={it} depth={0} onPick={onPick} />
      ))}
    </ul>
  );
}
