// Settings → Appearance: theme, accent colour, surfaces, UI scale, editor text size, page width,
// motion. Every change applies at once and is kept on this device.
import { Check, Minus, Monitor, Moon, Plus, RotateCcw, Sun } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Button, Select, Switch } from '@/components/ui';
import { ACCENTS, DEFAULTS, EDITOR_SIZES, PAGE_WIDTHS, SCALES, SURFACES, loadAppearance, saveAppearance, stepScale, type Appearance, type PageWidth } from '@/lib/appearance';
import { cn, modKey } from '@/lib/utils';

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-3 py-1 text-[13px]">
      <div className="min-w-0 flex-1">
        <div>{label}</div>
        {hint && <div className="text-[11.5px] text-faint">{hint}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string; icon?: ReactNode }[]; onChange(v: T): void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex h-8 items-center gap-0.5 rounded-md border border-input bg-card p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={cn('flex h-full items-center gap-1.5 rounded px-2.5 text-[12.5px] text-muted-foreground hover:text-foreground [&_svg]:size-3.5', value === o.id && 'bg-hover font-medium text-foreground')}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function AppearanceSettings() {
  const [a, setA] = useState<Appearance>(loadAppearance);
  const dark = document.documentElement.classList.contains('dark');
  // Ctrl/⌘ +/- change the scale from anywhere; keep this view in step.
  useEffect(() => {
    const on = (e: Event) => setA((e as CustomEvent<Appearance>).detail);
    window.addEventListener('quire-appearance', on);
    return () => window.removeEventListener('quire-appearance', on);
  }, []);
  const set = (patch: Partial<Appearance>) => {
    const next = { ...a, ...patch };
    setA(next);
    saveAppearance(next);
  };
  const isDefault = JSON.stringify(a) === JSON.stringify({ ...DEFAULTS, theme: a.theme });

  return (
    <div className="divide-y divide-border">
      <Row label="Theme">
        <Segmented
          label="Theme"
          value={a.theme}
          onChange={(theme) => set({ theme })}
          options={[
            { id: 'system', label: 'System', icon: <Monitor /> },
            { id: 'light', label: 'Light', icon: <Sun /> },
            { id: 'dark', label: 'Dark', icon: <Moon /> },
          ]}
        />
      </Row>

      <Row label="Accent colour" hint="Buttons, selection, focus and the today marker.">
        <div role="radiogroup" aria-label="Accent colour" className="flex items-center gap-1">
          {ACCENTS.map((c) => (
            <button
              key={c.id}
              role="radio"
              aria-checked={a.accent === c.id}
              aria-label={c.label}
              title={c.label}
              onClick={() => set({ accent: c.id })}
              className={cn('flex size-7 items-center justify-center rounded-full ring-offset-2 ring-offset-card', a.accent === c.id && 'ring-2 ring-foreground/40')}
              style={{ background: dark ? c.dark : c.light }}
            >
              {a.accent === c.id && <Check className="size-3.5 text-white mix-blend-difference" strokeWidth={3} />}
            </button>
          ))}
        </div>
      </Row>

      <Row label="Surfaces" hint="The background, sidebar and card colours.">
        <div role="radiogroup" aria-label="Surfaces" className="flex items-center gap-1.5">
          {SURFACES.map((s) => (
            <button
              key={s.id}
              role="radio"
              aria-checked={a.surface === s.id}
              title={s.hint}
              onClick={() => set({ surface: s.id })}
              className={cn('flex h-14 w-[72px] flex-col overflow-hidden rounded-md border text-left', a.surface === s.id ? 'border-signal ring-1 ring-signal' : 'border-border hover:border-input')}
            >
              <span className="flex flex-1">
                <span className="w-1/2" style={{ background: s.light }} />
                <span className="w-1/2" style={{ background: s.dark }} />
              </span>
              <span className="border-t border-border bg-card px-1.5 py-0.5 text-[11px]">{s.label}</span>
            </button>
          ))}
        </div>
      </Row>

      <Row label="UI scale" hint={`Everything larger or smaller. ${modKey} + and ${modKey} − work anywhere, ${modKey} 0 resets.`}>
        <Button variant="ghost" size="icon" aria-label="Smaller" disabled={a.scale <= SCALES[0]!} onClick={() => set(stepScale(a, -1))}>
          <Minus />
        </Button>
        <Select aria-label="UI scale" className="w-24" value={String(a.scale)} onChange={(e) => set({ scale: Number(e.target.value) })}>
          {SCALES.map((s) => (
            <option key={s} value={String(s)}>
              {Math.round(s * 100)}%
            </option>
          ))}
        </Select>
        <Button variant="ghost" size="icon" aria-label="Larger" disabled={a.scale >= SCALES[SCALES.length - 1]!} onClick={() => set(stepScale(a, 1))}>
          <Plus />
        </Button>
      </Row>

      <Row label="Editor text size" hint="Page text only; the rest of the app follows the UI scale.">
        <Select aria-label="Editor text size" className="w-24" value={String(a.editorSize)} onChange={(e) => set({ editorSize: Number(e.target.value) })}>
          {EDITOR_SIZES.map((s) => (
            <option key={s} value={String(s)}>
              {s} px
            </option>
          ))}
        </Select>
      </Row>

      <Row label="Page width" hint="How wide page text runs on a full page.">
        <Segmented<PageWidth> label="Page width" value={a.pageWidth} onChange={(pageWidth) => set({ pageWidth })} options={(Object.keys(PAGE_WIDTHS) as PageWidth[]).map((id) => ({ id, label: PAGE_WIDTHS[id].label }))} />
      </Row>

      <Row label="Selection menu" hint={`Formatting buttons over selected text. Shortcuts such as ${modKey} B work either way.`}>
        <Switch label="Selection menu" checked={a.selectionMenu} onChange={(selectionMenu) => set({ selectionMenu })} />
      </Row>

      <Row label="Reduce motion" hint="Turn off fades and slides.">
        <Switch label="Reduce motion" checked={a.reduceMotion} onChange={(reduceMotion) => set({ reduceMotion })} />
      </Row>

      <div className="flex items-center pt-3">
        <span className="flex-1 text-[11.5px] text-faint">Kept on this device, not in the vault.</span>
        <Button size="sm" disabled={isDefault} onClick={() => set({ ...DEFAULTS, theme: a.theme })}>
          <RotateCcw /> Reset to defaults
        </Button>
      </div>
    </div>
  );
}
