// The side peek: a linked page opens in a drawer on the right (like Notion), editable, with a
// button to open it as a full page. A file from Files opens here too (file-peek.tsx). Drag its left edge to resize; Esc or the arrow closes it.
import { useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from '@/components/error-boundary';
import { FilePeek } from '@/components/file-peek';
import { useApp } from '@/lib/store';
import { PageScreen } from '@/pages/page';

const KEY = 'quire.peek.width';
const MIN = 420;
/** Room left for the page behind it (sidebar 248 + 440). */
const maxWidth = () => Math.max(MIN, window.innerWidth - 248 - 440);

export function PeekDrawer() {
  const { peek, peekFile, closePeek } = useApp();
  const open = peek ?? peekFile;
  const [width, setWidth] = useState(() => Math.min(Number(localStorage.getItem(KEY)) || 600, maxWidth()));
  const drag = useRef<{ x: number; w: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // Esc first closes whatever floats above (menus, dialogs, the editor's completion list).
      if (document.querySelector('[role=dialog], [data-radix-popper-content-wrapper], .cm-tooltip-autocomplete')) return;
      closePeek();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, closePeek]);

  useEffect(() => {
    const onResize = () => setWidth((w) => Math.min(w, maxWidth()));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  if (!open) return null;
  return (
    <aside aria-label={peek ? 'Page peek' : 'File peek'} style={{ width }} className="relative flex h-full shrink-0 flex-col border-l border-border bg-background shadow-[-8px_0_24px_rgb(0_0_0/0.08)] animate-in slide-in-from-right-4 fade-in duration-150">
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the peek"
        title="Drag to resize"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, w: width };
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          setWidth(Math.min(maxWidth(), Math.max(MIN, drag.current.w + drag.current.x - e.clientX)));
        }}
        onPointerUp={(e) => {
          if (!drag.current) return;
          const w = Math.round(Math.min(maxWidth(), Math.max(MIN, drag.current.w + drag.current.x - e.clientX)));
          drag.current = null;
          setWidth(w);
          localStorage.setItem(KEY, String(w));
        }}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize hover:bg-signal/30"
      />
      <ErrorBoundary resetKey={open} onHome={closePeek}>
        {peek ? <PageScreen key={peek} id={peek} mode="peek" /> : <FilePeek key={open} id={open} />}
      </ErrorBoundary>
    </aside>
  );
}
