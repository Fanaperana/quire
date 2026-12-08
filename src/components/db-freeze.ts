// Frozen columns and rows in a database table. The table is a stack of CSS grid rows inside one
// scroll box; frozen cells are `position: sticky`, so each needs its offset from the table's
// left (columns) or top (rows). Track widths can be fractions, so the offsets are measured from
// the rendered header and rows and kept current with a ResizeObserver.
import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';
import { cn } from '@/lib/utils';

export interface Freeze {
  /** Grid tracks kept in place on horizontal scroll, after the select box: 1 = Name, 2 = Name and
   * the first shown column, ... 0 = none. */
  cols: number;
  /** Rows (of the current page) kept under the header on vertical scroll. */
  rows: number;
}

interface Offsets {
  left: number[];
  top: number[];
}

/** Measure the left edge of tracks 0..cols and the top of the header and rows 0..rows-1. */
export function useFreezeOffsets(table: RefObject<HTMLElement | null>, f: Freeze, deps: unknown[]): Offsets {
  const [o, setO] = useState<Offsets>({ left: [], top: [] });
  useLayoutEffect(() => {
    const el = table.current;
    if (!el || (!f.cols && !f.rows)) return setO({ left: [], top: [] });
    const measure = () => {
      const head = el.querySelector<HTMLElement>('[data-db-head]');
      const cells = head ? [...head.children].slice(0, f.cols + 1) : [];
      const left = cells.map((c) => (c as HTMLElement).offsetLeft);
      const rowEls = [...el.querySelectorAll<HTMLElement>('[data-db-row]')].slice(0, f.rows);
      // The header is sticky at 0; row i sits under the header and the frozen rows above it.
      let y = head?.offsetHeight ?? 32;
      const top = rowEls.map((r) => {
        const t = y;
        y += r.offsetHeight;
        return t;
      });
      setO((prev) => (JSON.stringify(prev) === JSON.stringify({ left, top }) ? prev : { left, top }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.querySelectorAll('[data-db-head] > *, [data-db-row]').forEach((n) => ro.observe(n));
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [table, f.cols, f.rows, ...deps]);
  return o;
}

/** Props for the cell in grid track `i` (0 = select box) when that track is frozen. */
export function frozenCell(i: number, f: Freeze, o: Offsets): { className?: string; style?: CSSProperties } {
  if (!f.cols || i > f.cols) return {};
  return { className: cn('db-fz sticky z-[1]', i === f.cols && 'db-fz-edge-x'), style: { left: o.left[i] ?? 0 } };
}

/** Props for body row `i` when it is frozen. */
export function frozenRow(i: number, f: Freeze, o: Offsets): { className?: string; style?: CSSProperties } {
  if (i >= f.rows) return {};
  return { className: cn('db-fz sticky z-20', i === f.rows - 1 && 'db-fz-edge-y'), style: { top: o.top[i] ?? 32 } };
}
