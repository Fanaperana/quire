// Text colours for page content (headings, bold, italic, code, links, quotes): a preset plus the
// user's own colours on top, one set per theme. Kept in localStorage like the rest of Appearance
// and applied as `--pg-*` CSS variables in one <style> tag. `editor.css` and the editor's
// highlight style read each variable with today's colour as the fallback, so an unset key changes
// nothing.

export type TextKey = 'h1' | 'h2' | 'h3' | 'h4' | 'bold' | 'italic' | 'strike' | 'highlight' | 'link' | 'code' | 'codeBg' | 'quote' | 'quoteBar';
export type Mode = 'light' | 'dark';
export type Colors = Partial<Record<TextKey, string>>;

export const TEXT_KEYS: { id: TextKey; label: string; css: string }[] = [
  { id: 'h1', label: 'Heading 1', css: '--pg-h1' },
  { id: 'h2', label: 'Heading 2', css: '--pg-h2' },
  { id: 'h3', label: 'Heading 3', css: '--pg-h3' },
  { id: 'h4', label: 'Headings 4 to 6', css: '--pg-h4' },
  { id: 'bold', label: 'Bold', css: '--pg-bold' },
  { id: 'italic', label: 'Italic', css: '--pg-italic' },
  { id: 'strike', label: 'Strikethrough', css: '--pg-strike' },
  { id: 'highlight', label: 'Highlight', css: '--pg-hl' },
  { id: 'link', label: 'Links', css: '--pg-link' },
  { id: 'code', label: 'Inline code', css: '--pg-code' },
  { id: 'codeBg', label: 'Inline code background', css: '--pg-code-bg' },
  { id: 'quote', label: 'Quote text', css: '--pg-quote' },
  { id: 'quoteBar', label: 'Quote bar', css: '--pg-quote-bar' },
];

export interface Preset {
  id: string;
  label: string;
  light: Colors;
  dark: Colors;
}

export const PRESETS: Preset[] = [
  { id: 'default', label: 'Default', light: {}, dark: {} },
  {
    id: 'ink',
    label: 'Ink',
    light: { h1: '#1c1917', h2: '#1c1917', h3: '#292524', h4: '#44403c', bold: '#000000', italic: '#44403c', strike: '#a8a29e', link: '#1c1917', code: '#1c1917', codeBg: '#efedea', quote: '#57534e', quoteBar: '#a8a29e' },
    dark: { h1: '#fafaf9', h2: '#fafaf9', h3: '#e7e5e4', h4: '#d6d3d1', bold: '#ffffff', italic: '#d6d3d1', strike: '#78716c', link: '#fafaf9', code: '#e7e5e4', codeBg: '#292524', quote: '#a8a29e', quoteBar: '#57534e' },
  },
  {
    id: 'ocean',
    label: 'Ocean',
    light: { h1: '#0b5394', h2: '#1565c0', h3: '#1e88e5', h4: '#2a6f97', bold: '#0d47a1', italic: '#00796b', strike: '#90a4ae', link: '#0277bd', code: '#00838f', codeBg: '#e0f2f1', quote: '#37474f', quoteBar: '#4fc3f7' },
    dark: { h1: '#7cc4ff', h2: '#64b5f6', h3: '#90caf9', h4: '#81d4fa', bold: '#bbdefb', italic: '#80cbc4', strike: '#607d8b', link: '#4fc3f7', code: '#80deea', codeBg: '#102a33', quote: '#b0bec5', quoteBar: '#0288d1' },
  },
  {
    id: 'forest',
    label: 'Forest',
    light: { h1: '#1b5e20', h2: '#2e7d32', h3: '#388e3c', h4: '#558b2f', bold: '#33691e', italic: '#6d4c41', strike: '#9e9d89', link: '#2e7d32', code: '#5d4037', codeBg: '#efebe0', quote: '#4e5b31', quoteBar: '#8bc34a' },
    dark: { h1: '#a5d6a7', h2: '#81c784', h3: '#9ccc65', h4: '#c5e1a5', bold: '#dcedc8', italic: '#d7ccc8', strike: '#6b705c', link: '#9ccc65', code: '#ffcc80', codeBg: '#23281d', quote: '#c5cfa8', quoteBar: '#689f38' },
  },
  {
    id: 'sunset',
    label: 'Sunset',
    light: { h1: '#b23a00', h2: '#c2410c', h3: '#d97706', h4: '#a16207', bold: '#9a3412', italic: '#be185d', strike: '#a8a29e', link: '#c2410c', code: '#b91c1c', codeBg: '#fdf0e6', quote: '#78350f', quoteBar: '#f59e0b' },
    dark: { h1: '#ffb27a', h2: '#fdba74', h3: '#fcd34d', h4: '#fde68a', bold: '#fed7aa', italic: '#f9a8d4', strike: '#78716c', link: '#fb923c', code: '#fca5a5', codeBg: '#2f1d14', quote: '#e7c9a9', quoteBar: '#d97706' },
  },
  {
    id: 'lavender',
    label: 'Lavender',
    light: { h1: '#5b21b6', h2: '#6d28d9', h3: '#7c3aed', h4: '#8b5cf6', bold: '#4c1d95', italic: '#9333ea', strike: '#a1a1aa', link: '#7c3aed', code: '#a21caf', codeBg: '#f3e8ff', quote: '#6b21a8', quoteBar: '#c084fc' },
    dark: { h1: '#d8b4fe', h2: '#c4b5fd', h3: '#ddd6fe', h4: '#e9d5ff', bold: '#f5f3ff', italic: '#f0abfc', strike: '#71717a', link: '#c084fc', code: '#f5d0fe', codeBg: '#261a36', quote: '#d8b4fe', quoteBar: '#9333ea' },
  },
  {
    id: 'vivid',
    label: 'Vivid',
    light: { h1: '#dc2626', h2: '#ea580c', h3: '#16a34a', h4: '#0891b2', bold: '#7c3aed', italic: '#db2777', strike: '#9ca3af', link: '#2563eb', code: '#c026d3', codeBg: '#f5f3ff', quote: '#475569', quoteBar: '#8b5cf6' },
    dark: { h1: '#f87171', h2: '#fb923c', h3: '#4ade80', h4: '#22d3ee', bold: '#c4b5fd', italic: '#f9a8d4', strike: '#6b7280', link: '#60a5fa', code: '#f0abfc', codeBg: '#241b33', quote: '#cbd5e1', quoteBar: '#a78bfa' },
  },
];

export interface TextColors {
  preset: string;
  /** The user's own colours, on top of the preset, per theme. */
  light: Colors;
  dark: Colors;
}

export const TEXT_DEFAULTS: TextColors = { preset: 'default', light: {}, dark: {} };

const KEY = 'quire.textColors';
const HEX = /^#[0-9a-f]{6}$/i;

/** Only known keys with a #rrggbb value: the values go into a style sheet. */
function clean(c: unknown): Colors {
  const out: Colors = {};
  if (!c || typeof c !== 'object') return out;
  for (const k of TEXT_KEYS) {
    const v = (c as Record<string, unknown>)[k.id];
    if (typeof v === 'string' && HEX.test(v)) out[k.id] = v.toLowerCase();
  }
  return out;
}

export function loadTextColors(): TextColors {
  let saved: Partial<TextColors> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<TextColors>;
  } catch {
    saved = {};
  }
  const preset = PRESETS.some((p) => p.id === saved.preset) ? saved.preset! : TEXT_DEFAULTS.preset;
  return { preset, light: clean(saved.light), dark: clean(saved.dark) };
}

export function presetOf(t: TextColors): Preset {
  return PRESETS.find((p) => p.id === t.preset) ?? PRESETS[0]!;
}

/** The colours set for one theme: the preset's, then the user's own. */
export function effective(t: TextColors, mode: Mode): Colors {
  return { ...presetOf(t)[mode], ...t[mode] };
}

function block(c: Colors): string {
  return TEXT_KEYS.filter((k) => c[k.id]).map((k) => `${k.css}:${c[k.id]};`).join('');
}

/** The style sheet: light values only outside dark mode, so a light-only colour never leaks into dark. */
export function textColorsCss(t: TextColors): string {
  const light = block(clean(effective(t, 'light')));
  const dark = block(clean(effective(t, 'dark')));
  return `${light ? `:root:not(.dark){${light}}` : ''}${dark ? `:root.dark{${dark}}` : ''}`;
}

export function applyTextColors(t: TextColors) {
  let el = document.getElementById('quire-text-colors') as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = 'quire-text-colors';
    document.head.appendChild(el);
  }
  el.textContent = textColorsCss(t);
}

export function saveTextColors(t: TextColors) {
  localStorage.setItem(KEY, JSON.stringify(t));
  applyTextColors(t);
}

/** Any CSS colour as #rrggbb, through a 1×1 canvas (computed styles can be oklch()). */
export function toHex(css: string): string {
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return '#000000';
  ctx.fillStyle = '#000000';
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b].map((x) => (x ?? 0).toString(16).padStart(2, '0')).join('')}`;
}
