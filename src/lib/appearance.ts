// Appearance settings for this device: theme, accent colour, surfaces, UI scale, editor text size,
// page width and motion. Kept in localStorage (not in the vault: they belong to the screen, not
// the notes) and applied to <html> as a class, data attributes and CSS variables.
import { applyTheme, setTheme, storedTheme, type Theme } from './theme';

export type Accent = 'orange' | 'blue' | 'green' | 'purple' | 'pink' | 'teal' | 'red' | 'graphite';
export type Surface = 'warm' | 'cool' | 'neutral' | 'black';
export type PageWidth = 'normal' | 'wide' | 'full';

export interface Appearance {
  theme: Theme;
  accent: Accent;
  surface: Surface;
  /** UI scale as a zoom factor (1 = 100%). */
  scale: number;
  /** Editor text size in px. */
  editorSize: number;
  pageWidth: PageWidth;
  reduceMotion: boolean;
  /** The bar of formatting buttons over selected text. Shortcuts work either way. */
  selectionMenu: boolean;
}

export const ACCENTS: { id: Accent; label: string; light: string; dark: string }[] = [
  { id: 'orange', label: 'Signal orange', light: 'oklch(0.53 0.2 37)', dark: 'oklch(0.72 0.19 42)' },
  { id: 'blue', label: 'Blue', light: 'oklch(0.52 0.2 258)', dark: 'oklch(0.7 0.16 255)' },
  { id: 'green', label: 'Green', light: 'oklch(0.5 0.15 150)', dark: 'oklch(0.74 0.17 150)' },
  { id: 'purple', label: 'Purple', light: 'oklch(0.5 0.22 300)', dark: 'oklch(0.72 0.17 300)' },
  { id: 'pink', label: 'Pink', light: 'oklch(0.55 0.21 355)', dark: 'oklch(0.74 0.16 355)' },
  { id: 'teal', label: 'Teal', light: 'oklch(0.5 0.1 195)', dark: 'oklch(0.76 0.12 190)' },
  { id: 'red', label: 'Red', light: 'oklch(0.53 0.21 25)', dark: 'oklch(0.7 0.19 25)' },
  { id: 'graphite', label: 'Graphite', light: 'oklch(0.3 0.01 260)', dark: 'oklch(0.86 0.01 260)' },
];

export const SURFACES: { id: Surface; label: string; hint: string; light: string; dark: string }[] = [
  { id: 'warm', label: 'Warm', hint: 'Paper-like neutrals', light: 'oklch(0.992 0.003 85)', dark: 'oklch(0.175 0.006 60)' },
  { id: 'cool', label: 'Cool', hint: 'Slate blue-grey', light: 'oklch(0.99 0.003 250)', dark: 'oklch(0.17 0.01 260)' },
  { id: 'neutral', label: 'Neutral', hint: 'Plain grey', light: 'oklch(0.99 0 0)', dark: 'oklch(0.17 0 0)' },
  { id: 'black', label: 'Black', hint: 'True black in dark mode', light: 'oklch(0.992 0.003 85)', dark: 'oklch(0 0 0)' },
];

export const SCALES = [0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.5];
export const EDITOR_SIZES = [13, 14, 15, 16, 17, 18, 20];
export const PAGE_WIDTHS: Record<PageWidth, { label: string; css: string }> = {
  normal: { label: 'Normal', css: '820px' },
  wide: { label: 'Wide', css: '1120px' },
  full: { label: 'Full width', css: '100%' },
};

const KEY = 'quire.appearance';

export const DEFAULTS: Appearance = { theme: 'system', accent: 'orange', surface: 'warm', scale: 1, editorSize: 15, pageWidth: 'normal', reduceMotion: false, selectionMenu: true };

export function loadAppearance(): Appearance {
  let saved: Partial<Appearance> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Appearance>;
  } catch {
    saved = {};
  }
  const a = { ...DEFAULTS, ...saved, theme: storedTheme() };
  if (!ACCENTS.some((x) => x.id === a.accent)) a.accent = DEFAULTS.accent;
  if (!SURFACES.some((x) => x.id === a.surface)) a.surface = DEFAULTS.surface;
  if (!(a.pageWidth in PAGE_WIDTHS)) a.pageWidth = DEFAULTS.pageWidth;
  a.scale = Math.min(2, Math.max(0.5, Number(a.scale) || 1));
  a.editorSize = Math.min(24, Math.max(12, Number(a.editorSize) || 15));
  a.selectionMenu = a.selectionMenu !== false;
  return a;
}

let zoomed = 1;

/** Apply to the page. The scale uses the web view's own zoom, so text stays sharp and popups align. */
export function applyAppearance(a: Appearance) {
  const root = document.documentElement;
  applyTheme(a.theme);
  root.dataset.accent = a.accent;
  root.dataset.surface = a.surface;
  root.dataset.motion = a.reduceMotion ? 'reduce' : 'normal';
  root.dataset.selectionMenu = a.selectionMenu ? 'on' : 'off';
  root.style.setProperty('--editor-size', `${a.editorSize}px`);
  root.style.setProperty('--page-width', PAGE_WIDTHS[a.pageWidth].css);
  if (a.scale !== zoomed) {
    zoomed = a.scale;
    void import('@tauri-apps/api/webview')
      .then(({ getCurrentWebview }) => getCurrentWebview().setZoom(a.scale))
      .catch(() => {
        // Outside Tauri (a plain browser preview): CSS zoom is close enough.
        root.style.setProperty('zoom', String(a.scale));
      });
  }
}

export function saveAppearance(a: Appearance) {
  const { theme, ...rest } = a;
  setTheme(theme);
  localStorage.setItem(KEY, JSON.stringify(rest));
  applyAppearance(a);
  window.dispatchEvent(new CustomEvent('quire-appearance', { detail: a }));
}

/** Ctrl/⌘ + = / - / 0 change the UI scale, like a browser. */
export function stepScale(a: Appearance, dir: 1 | -1 | 0): Appearance {
  if (dir === 0) return { ...a, scale: 1 };
  const i = SCALES.findIndex((s) => s >= a.scale - 0.001);
  const cur = i === -1 ? SCALES.length - 1 : i;
  const next = SCALES[Math.min(SCALES.length - 1, Math.max(0, cur + dir))] ?? 1;
  return { ...a, scale: next };
}
