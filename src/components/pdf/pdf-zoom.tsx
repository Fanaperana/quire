// Zoom out, the zoom list (fit presets and fixed steps) and zoom in.

import { Minus, Plus } from 'lucide-react';
import { modKey } from '@/lib/utils';
import { Button, Tip } from '../ui';

export const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
export const PRESETS: Record<string, string> = { 'page-width': 'Fit width', 'page-fit': 'Fit page', auto: 'Auto' };

/** The next fixed step above (`1`) or below (`-1`) the current zoom in percent, if any. */
export function nextZoom(pct: number, dir: 1 | -1): number | undefined {
  const cur = pct / 100;
  return dir > 0 ? ZOOMS.find((z) => z > cur + 0.01) : [...ZOOMS].reverse().find((z) => z < cur - 0.01);
}

export function ZoomControls({ scale, disabled, onZoom, onStep }: { scale: { value: string; pct: number }; disabled: boolean; onZoom(value: string | number): void; onStep(dir: 1 | -1): void }) {
  const preset = PRESETS[scale.value];
  return (
    <>
      <Tip label={`Zoom out (${modKey} −)`}>
        <Button variant="ghost" size="icon-sm" aria-label="Zoom out" onClick={() => onStep(-1)} disabled={disabled}>
          <Minus />
        </Button>
      </Tip>
      <select
        aria-label="Zoom"
        value={preset ? scale.value : 'custom'}
        onChange={(e) => onZoom(e.target.value)}
        disabled={disabled}
        className="h-7 rounded-md border border-border bg-transparent px-1.5 text-[12.5px] tabular-nums"
      >
        {Object.entries(PRESETS).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
        {!preset && (
          <option value="custom" disabled>
            {scale.pct}%
          </option>
        )}
        {ZOOMS.map((z) => (
          <option key={z} value={z}>
            {Math.round(z * 100)}%
          </option>
        ))}
      </select>
      <Tip label={`Zoom in (${modKey} +)`}>
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" onClick={() => onStep(1)} disabled={disabled}>
          <Plus />
        </Button>
      </Tip>
    </>
  );
}
