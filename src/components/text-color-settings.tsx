// Settings → Appearance → Text colours: presets for headings, bold, italic, code, links and
// quotes, a live preview, and the user's own colours on top. The colours being edited are the
// ones for the theme on screen; switch the theme above to edit the other one.
import { Check, RotateCcw } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Button } from '@/components/ui';
import { useConfirm } from '@/lib/confirm';
import { PRESETS, TEXT_KEYS, effective, loadTextColors, saveTextColors, toHex, type Mode, type Preset, type TextColors, type TextKey } from '@/lib/text-colors';
import { cn } from '@/lib/utils';

/** Which property of a preview element shows each key's colour. */
const PROBE: Record<TextKey, 'color' | 'backgroundColor' | 'borderLeftColor'> = {
  h1: 'color', h2: 'color', h3: 'color', h4: 'color', bold: 'color', italic: 'color', strike: 'color', highlight: 'backgroundColor',
  link: 'color', code: 'color', codeBg: 'backgroundColor', quote: 'color', quoteBar: 'borderLeftColor',
};

function useMode(): Mode {
  const read = (): Mode => (document.documentElement.classList.contains('dark') ? 'dark' : 'light');
  const [mode, setMode] = useState<Mode>(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setMode(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return mode;
}

/** A small sample of one preset in the current theme; unset keys fall back to the app colours. */
function PresetCard({ p, mode, active, onPick }: { p: Preset; mode: Mode; active: boolean; onPick(): void }) {
  const c = p[mode];
  return (
    <button
      role="radio"
      aria-checked={active}
      onClick={onPick}
      className={cn('flex w-[104px] flex-col overflow-hidden rounded-md border text-left', active ? 'border-signal ring-1 ring-signal' : 'border-border hover:border-input')}
    >
      <span className="flex h-16 flex-col justify-center gap-0.5 bg-background px-2 text-[11px] leading-tight">
        <span className="font-heading text-[13px] font-bold" style={{ color: c.h1 ?? 'var(--foreground)' }}>
          Heading
        </span>
        <span>
          <b style={{ color: c.bold }}>Bold</b> <i style={{ color: c.italic }}>italic</i>
        </span>
        <span>
          <code className="rounded px-1 font-mono text-[10px]" style={{ color: c.code ?? 'var(--red)', background: c.codeBg ?? 'var(--code)' }}>
            code
          </code>{' '}
          <span className="underline" style={{ color: c.link ?? 'var(--signal)' }}>
            link
          </span>
        </span>
      </span>
      <span className="flex items-center gap-1 border-t border-border bg-card px-1.5 py-0.5 text-[11px]">
        <span className="flex-1">{p.label}</span>
        {active && <Check className="size-3 text-signal" strokeWidth={3} />}
      </span>
    </button>
  );
}

export function TextColorSettings() {
  const confirm = useConfirm();
  const mode = useMode();
  const [t, setT] = useState<TextColors>(loadTextColors);
  const preview = useRef<HTMLDivElement>(null);
  // The colour each key shows right now, read back from the preview, for the colour pickers.
  const [shown, setShown] = useState<Partial<Record<TextKey, string>>>({});

  const save = (next: TextColors) => {
    setT(next);
    saveTextColors(next);
  };

  useLayoutEffect(() => {
    const root = preview.current;
    if (!root) return;
    const out: Partial<Record<TextKey, string>> = {};
    for (const k of TEXT_KEYS) {
      const el = root.querySelector<HTMLElement>(`[data-key='${k.id}']`);
      if (el) out[k.id] = toHex(getComputedStyle(el)[PROBE[k.id]]);
    }
    setShown(out);
  }, [t, mode]);

  const own = t[mode];
  const ownCount = Object.keys(own).length;
  const otherCount = Object.keys(t[mode === 'dark' ? 'light' : 'dark']).length;
  const setOwn = (key: TextKey, value: string | null) => {
    const next = { ...own };
    if (value === null) delete next[key];
    else next[key] = value;
    save({ ...t, [mode]: next });
  };
  const clearOwn = async () => {
    const ok = await confirm({
      title: `Clear your ${mode} colours?`,
      body: `Your ${ownCount} colour${ownCount === 1 ? '' : 's'} for the ${mode} theme go away and the preset's colours show again. This can't be undone.`,
      action: 'Clear colours',
    });
    if (ok) save({ ...t, [mode]: {} });
  };
  const eff = effective(t, mode);

  return (
    <div className="space-y-4">
      <div>
        <div className="text-[13px] font-medium">Text colours</div>
        <div className="text-[11.5px] text-faint">Headings, bold, italic, highlight, code, links and quotes in pages. Kept on this device.</div>
      </div>

      <div>
        <div className="mb-1.5 text-[12px] text-muted-foreground">Preset</div>
        <div role="radiogroup" aria-label="Text colour preset" className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <PresetCard key={p.id} p={p} mode={mode} active={t.preset === p.id} onPick={() => save({ ...t, preset: p.id })} />
          ))}
        </div>
      </div>

      <div>
        <div className="mb-1.5 text-[12px] text-muted-foreground">Preview</div>
        <div ref={preview} className="page-prose rounded-md border border-border bg-background px-4 py-3" style={{ fontSize: 14 } as CSSProperties}>
          <article>
            <h1 data-key="h1">Heading 1</h1>
            <h2 data-key="h2">Heading 2</h2>
            <h3 data-key="h3">Heading 3</h3>
            <h4 data-key="h4">Heading 4</h4>
            <p>
              Plain text with <strong data-key="bold">bold</strong>, <em data-key="italic">italic</em>, <s data-key="strike">struck out</s>,{' '}
              <mark data-key="highlight" className="pg-hl">
                highlighted
              </mark>
              , <u className="pg-u">underlined</u>, a{' '}
              <a data-key="link" onClick={(e) => e.preventDefault()} href="#preview">
                link
              </a>{' '}
              and{' '}
              <code data-key="code">
                <span data-key="codeBg" style={{ background: 'inherit' }}>
                  inline code
                </span>
              </code>
              .
            </p>
            <blockquote data-key="quoteBar">
              <span data-key="quote">A quote looks like this.</span>
            </blockquote>
          </article>
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-center gap-2">
          <div className="flex-1">
            <div className="text-[12px] text-muted-foreground">Your colours for the {mode} theme</div>
            <div className="text-[11.5px] text-faint">
              These sit on top of the preset. Switch the theme above to set the {mode === 'dark' ? 'light' : 'dark'} ones
              {otherCount > 0 ? ` (${otherCount} set)` : ''}.
            </div>
          </div>
          <Button size="sm" disabled={ownCount === 0} onClick={() => void clearOwn()}>
            <RotateCcw /> Clear my colours
          </Button>
        </div>
        <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
          {TEXT_KEYS.map((k) => {
            const value = own[k.id] ?? eff[k.id] ?? shown[k.id] ?? '#000000';
            return (
              <label key={k.id} className="flex h-9 items-center gap-2 text-[13px]">
                <input
                  type="color"
                  aria-label={k.label}
                  value={value}
                  onChange={(e) => setOwn(k.id, e.target.value)}
                  className="size-6 shrink-0 cursor-pointer rounded border border-input bg-transparent p-0"
                />
                <span className="flex-1">{k.label}</span>
                {own[k.id] ? (
                  <button className="text-[11.5px] text-muted-foreground hover:text-foreground" onClick={(e) => { e.preventDefault(); setOwn(k.id, null); }}>
                    Use preset
                  </button>
                ) : (
                  <span className="text-[11.5px] text-faint">Preset</span>
                )}
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}
