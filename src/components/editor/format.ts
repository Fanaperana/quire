// Text formatting for the page editor: inline marks (bold, italic, underline, strikethrough, code,
// highlight), line kinds (heading, quote, lists, task), links, the keyboard shortcuts for them and
// the bar that floats over a selection (like Notion's).
// Shortcuts use CodeMirror's `Mod`: Ctrl on Windows and Linux, ⌘ on macOS.
import { startCompletion } from '@codemirror/autocomplete';
import { EditorSelection, StateEffect, StateField, type EditorState, type Extension } from '@codemirror/state';
import { EditorView, showTooltip, type Command, type KeyBinding, type Tooltip } from '@codemirror/view';

export type Inline = 'bold' | 'italic' | 'underline' | 'strike' | 'code' | 'highlight';
export type LineKind = 'text' | 'h1' | 'h2' | 'h3' | 'quote' | 'bullet' | 'number' | 'task';

const WRAP: Record<Inline, readonly [string, string]> = {
  bold: ['**', '**'],
  italic: ['*', '*'],
  underline: ['<u>', '</u>'],
  strike: ['~~', '~~'],
  code: ['`', '`'],
  highlight: ['==', '=='],
};

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
/** A shortcut as the user's platform writes it: `Mod-Shift-x` → `Ctrl+Shift+X` or `⌘⇧X`. */
export function keyLabel(key: string): string {
  const parts = key.split('-');
  const names: Record<string, [string, string]> = { Mod: ['Ctrl', '⌘'], Shift: ['Shift', '⇧'], Alt: ['Alt', '⌥'] };
  return parts.map((p) => names[p]?.[mac ? 1 : 0] ?? p.toUpperCase()).join(mac ? '' : '+');
}

/** `**` just inside or just outside the range: italic's `*` must not match one half of bold's `**`. */
function marksAround(state: EditorState, from: number, to: number, kind: Inline): 'inside' | 'outside' | null {
  const [open, close] = WRAP[kind];
  const text = state.sliceDoc(from, to);
  const loneStar = (s: string, at: 'start' | 'end') => kind !== 'italic' || (at === 'start' ? !s.startsWith('**') || s.startsWith('***') : !s.endsWith('**') || s.endsWith('***'));
  if (text.length >= open.length + close.length && text.startsWith(open) && text.endsWith(close) && loneStar(text, 'start') && loneStar(text, 'end')) return 'inside';
  const before = state.sliceDoc(Math.max(0, from - 4), from);
  const after = state.sliceDoc(to, to + 4);
  if (before.endsWith(open) && after.startsWith(close) && loneStar(before, 'end') && loneStar(after, 'start')) return 'outside';
  return null;
}

/** Bold before italic, so `***x***` reads as bold around italic. */
const ORDER: Inline[] = ['underline', 'highlight', 'strike', 'code', 'bold', 'italic'];

/** Every mark wrapped around from..to, innermost first: `**<u>x</u>**` gives underline, then bold.
 * Each layer's from/to is where its content starts and ends. */
function layers(state: EditorState, from: number, to: number): { kind: Inline; from: number; to: number }[] {
  const out: { kind: Inline; from: number; to: number }[] = [];
  for (let found = true; found; ) {
    found = false;
    for (const kind of ORDER) {
      if (out.some((l) => l.kind === kind) || marksAround(state, from, to, kind) !== 'outside') continue;
      out.push({ kind, from, to });
      from -= WRAP[kind][0].length;
      to += WRAP[kind][1].length;
      found = true;
      break;
    }
  }
  return out;
}

export function activeMarks(state: EditorState): Set<Inline> {
  const r = state.selection.main;
  const set = new Set(layers(state, r.from, r.to).map((l) => l.kind));
  for (const kind of ORDER) if (marksAround(state, r.from, r.to, kind) === 'inside') set.add(kind);
  return set;
}

/** Wrap or unwrap each selection. With no selection, the word under the cursor; with no word, an
 * empty pair with the cursor between. */
export function toggleInline(view: EditorView, kind: Inline): boolean {
  if (view.state.readOnly) return false;
  const [open, close] = WRAP[kind];
  const { state } = view;
  const tr = state.changeByRange((range) => {
    let { from, to } = range;
    if (from === to) {
      const word = state.wordAt(from);
      if (word) ({ from, to } = word);
    }
    const found = marksAround(state, from, to, kind);
    const layer = found ? null : layers(state, from, to).find((l) => l.kind === kind);
    if (layer)
      return {
        changes: [
          { from: layer.from - open.length, to: layer.from },
          { from: layer.to, to: layer.to + close.length },
        ],
        range: EditorSelection.range(from - open.length, to - open.length),
      };
    if (found === 'inside')
      return {
        changes: [
          { from, to: from + open.length },
          { from: to - close.length, to },
        ],
        range: EditorSelection.range(from, to - open.length - close.length),
      };
    if (found === 'outside')
      return {
        changes: [
          { from: from - open.length, to: from },
          { from: to, to: to + close.length },
        ],
        range: EditorSelection.range(from - open.length, to - open.length),
      };
    return {
      changes: [
        { from, insert: open },
        { from: to, insert: close },
      ],
      range: from === to ? EditorSelection.cursor(from + open.length) : EditorSelection.range(from + open.length, to + open.length),
    };
  });
  view.dispatch(state.update(tr, { scrollIntoView: true, userEvent: 'input.format' }));
  view.focus();
  return true;
}

/** The marker a line starts with (after its indent), and what kind it makes the line. */
const PREFIX = /^(\s*)(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;
function kindOf(marker: string | undefined): LineKind {
  if (!marker) return 'text';
  if (marker.startsWith('#')) {
    const n = marker.trim().length;
    return n === 1 ? 'h1' : n === 2 ? 'h2' : n === 3 ? 'h3' : 'text';
  }
  if (marker.startsWith('>')) return 'quote';
  if (/\[[ xX]\]/.test(marker)) return 'task';
  if (/^\d/.test(marker)) return 'number';
  return 'bullet';
}

export function lineKind(state: EditorState): LineKind {
  const line = state.doc.lineAt(state.selection.main.from);
  return kindOf(PREFIX.exec(line.text)?.[2]);
}

/** Turn every selected line into `kind`; asking for the kind the first line already has turns them
 * back into text. A numbered list counts up from 1. */
export function setLineKind(view: EditorView, kind: LineKind): boolean {
  if (view.state.readOnly) return false;
  const { state } = view;
  const lines = new Set<number>();
  for (const r of state.selection.ranges) for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++) lines.add(n);
  const target = lineKind(state) === kind ? 'text' : kind;
  let count = 0;
  const changes = [...lines].sort((a, b) => a - b).map((n) => {
    const line = state.doc.line(n);
    const m = PREFIX.exec(line.text)!;
    const indent = m[1]!;
    const marker = m[2] ?? '';
    const insert = { text: '', h1: '# ', h2: '## ', h3: '### ', quote: '> ', bullet: '- ', number: `${++count}. `, task: '- [ ] ' }[target];
    return { from: line.from + indent.length, to: line.from + indent.length + marker.length, insert };
  });
  view.dispatch({ changes, scrollIntoView: true, userEvent: 'input.format' });
  view.focus();
  return true;
}

/** `[label](url)`: a selected URL becomes the url, other selected text the label. The cursor goes
 * where the missing half is typed. */
export function insertLink(view: EditorView): boolean {
  if (view.state.readOnly) return false;
  const { state } = view;
  const r = state.selection.main;
  const text = state.sliceDoc(r.from, r.to);
  const url = /^(https?:\/\/|mailto:|www\.)\S+$/i.test(text.trim());
  const insert = url ? `[](${text.trim()})` : `[${text}]()`;
  const cursor = url ? r.from + 1 : r.from + insert.length - 1;
  view.dispatch({ changes: { from: r.from, to: r.to, insert }, selection: { anchor: cursor }, scrollIntoView: true, userEvent: 'input.format' });
  view.focus();
  return true;
}

/** `[[` + the selected text, and the page picker opens on it. */
export function linkPage(view: EditorView): boolean {
  if (view.state.readOnly) return false;
  const r = view.state.selection.main;
  const query = view.state.sliceDoc(r.from, r.to).replace(/[[\]|:\n]/g, ' ').trim();
  const insert = `[[${query}`;
  view.dispatch({ changes: { from: r.from, to: r.to, insert }, selection: { anchor: r.from + insert.length }, userEvent: 'input.format' });
  view.focus();
  startCompletion(view);
  return true;
}

/** The selection as plain text: Markdown marks and link syntax dropped. */
export function plainText(md: string): string {
  return md
    .replace(/\[\[(?:(?:page|file):[^|\]]+\|)?([^\]]*)\]\]/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?u>/g, '')
    .replace(/(\*\*|__|~~|==|`)(.+?)\1/g, '$2')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/^(\s*)(#{1,6}\s+|>\s?|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/gm, '$1');
}

function copyPlain(view: EditorView): boolean {
  const r = view.state.selection.main;
  void navigator.clipboard.writeText(plainText(view.state.sliceDoc(r.from, r.to)));
  return true;
}

const run =
  (f: (v: EditorView) => boolean): Command =>
  (v) =>
    f(v);

export const SHORTCUTS: { key: string; label: string; run: Command }[] = [
  { key: 'Mod-b', label: 'Bold', run: (v) => toggleInline(v, 'bold') },
  { key: 'Mod-i', label: 'Italic', run: (v) => toggleInline(v, 'italic') },
  { key: 'Mod-u', label: 'Underline', run: (v) => toggleInline(v, 'underline') },
  { key: 'Mod-Shift-x', label: 'Strikethrough', run: (v) => toggleInline(v, 'strike') },
  { key: 'Mod-e', label: 'Inline code', run: (v) => toggleInline(v, 'code') },
  { key: 'Mod-Shift-h', label: 'Highlight', run: (v) => toggleInline(v, 'highlight') },
  { key: 'Mod-k', label: 'Link', run: run(insertLink) },
  { key: 'Mod-Alt-0', label: 'Text', run: (v) => setLineKind(v, 'text') },
  { key: 'Mod-Alt-1', label: 'Heading 1', run: (v) => setLineKind(v, 'h1') },
  { key: 'Mod-Alt-2', label: 'Heading 2', run: (v) => setLineKind(v, 'h2') },
  { key: 'Mod-Alt-3', label: 'Heading 3', run: (v) => setLineKind(v, 'h3') },
  { key: 'Mod-Shift-7', label: 'Numbered list', run: (v) => setLineKind(v, 'number') },
  { key: 'Mod-Shift-8', label: 'Bulleted list', run: (v) => setLineKind(v, 'bullet') },
  { key: 'Mod-Shift-9', label: 'Task', run: (v) => setLineKind(v, 'task') },
  { key: 'Mod-Shift-.', label: 'Quote', run: (v) => setLineKind(v, 'quote') },
];

/** Goes before the default keymaps: Mod-i and Mod-u mean other things there. */
export const formatKeymap: KeyBinding[] = SHORTCUTS.map((s) => ({ key: s.key, run: s.run, preventDefault: true }));

/* The selection bar ------------------------------------------------------------------------- */

const ICON: Record<string, string> = {
  bold: '<path d="M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"/>',
  italic: '<line x1="19" x2="10" y1="4" y2="4"/><line x1="14" x2="5" y1="20" y2="20"/><line x1="15" x2="9" y1="4" y2="20"/>',
  underline: '<path d="M6 4v6a6 6 0 0 0 12 0V4"/><line x1="4" x2="20" y1="20" y2="20"/>',
  strike: '<path d="M16 4H9a3 3 0 0 0-2.83 4"/><path d="M14 12a4 4 0 0 1 0 8H6"/><line x1="4" x2="20" y1="12" y2="12"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  highlight: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  page: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
};
const svg = (name: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON[name]}</svg>`;

const KINDS: { kind: LineKind; label: string }[] = [
  { kind: 'text', label: 'Text' },
  { kind: 'h1', label: 'Heading 1' },
  { kind: 'h2', label: 'Heading 2' },
  { kind: 'h3', label: 'Heading 3' },
  { kind: 'bullet', label: 'Bulleted list' },
  { kind: 'number', label: 'Numbered list' },
  { kind: 'task', label: 'Task' },
  { kind: 'quote', label: 'Quote' },
];
const keyOf = (label: string) => SHORTCUTS.find((s) => s.label === label)?.key;
const tip = (label: string) => {
  const k = keyOf(label);
  return k ? `${label} (${keyLabel(k)})` : label;
};

/** The pointer is down: a drag is still choosing the selection, so the bar waits. */
const pressing = StateEffect.define<boolean>();
const pressField = StateField.define<boolean>({
  create: () => false,
  update: (v, tr) => tr.effects.reduce((acc, e) => (e.is(pressing) ? e.value : acc), v),
});

function barDom(view: EditorView): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'pg-fmt';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Format');
  // Buttons act on press and keep the selection (no focus change).
  bar.addEventListener('mousedown', (e) => e.preventDefault());

  const kindBtn = document.createElement('button');
  kindBtn.className = 'pg-fmt-kind';
  kindBtn.title = 'Turn into';
  const menu = document.createElement('div');
  menu.className = 'pg-fmt-menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;
  for (const k of KINDS) {
    const item = document.createElement('button');
    item.setAttribute('role', 'menuitem');
    item.dataset.kind = k.kind;
    const key = keyOf(k.label);
    item.innerHTML = `<span></span>${key ? `<kbd>${keyLabel(key)}</kbd>` : ''}`;
    item.firstElementChild!.textContent = k.label;
    item.addEventListener('click', () => {
      menu.hidden = true;
      setLineKind(view, k.kind);
    });
    menu.append(item);
  }
  kindBtn.addEventListener('click', () => {
    menu.hidden = !menu.hidden;
  });
  bar.append(kindBtn, menu, Object.assign(document.createElement('span'), { className: 'pg-fmt-sep' }));

  const button = (name: string, label: string, act: () => void) => {
    const b = document.createElement('button');
    b.innerHTML = svg(name);
    b.title = tip(label);
    b.setAttribute('aria-label', label);
    b.dataset.mark = name;
    b.addEventListener('click', act);
    bar.append(b);
    return b;
  };
  const marks: [Inline, string][] = [
    ['bold', 'Bold'],
    ['italic', 'Italic'],
    ['underline', 'Underline'],
    ['strike', 'Strikethrough'],
    ['code', 'Inline code'],
    ['highlight', 'Highlight'],
  ];
  for (const [kind, label] of marks) button(kind, label, () => toggleInline(view, kind));
  bar.append(Object.assign(document.createElement('span'), { className: 'pg-fmt-sep' }));
  button('link', 'Link', () => insertLink(view));
  button('page', 'Link to a page', () => linkPage(view));
  button('copy', 'Copy as plain text', () => copyPlain(view));
  return bar;
}

/** Shows the line kind and which marks the selection has. */
function refresh(bar: HTMLElement, state: EditorState) {
  const kind = lineKind(state);
  const kindBtn = bar.querySelector<HTMLElement>('.pg-fmt-kind')!;
  kindBtn.innerHTML = `<span></span>${svg('down')}`;
  kindBtn.firstElementChild!.textContent = KINDS.find((k) => k.kind === kind)?.label ?? 'Text';
  for (const item of bar.querySelectorAll<HTMLElement>('.pg-fmt-menu [data-kind]')) item.setAttribute('aria-checked', String(item.dataset.kind === kind));
  const on = activeMarks(state);
  for (const b of bar.querySelectorAll<HTMLElement>('[data-mark]')) {
    const m = b.dataset.mark as Inline;
    if (m in WRAP) b.setAttribute('aria-pressed', String(on.has(m)));
  }
}

function barTooltip(state: EditorState, focused: boolean): Tooltip | null {
  const r = state.selection.main;
  if (r.empty || !focused || state.readOnly || state.field(pressField)) return null;
  return {
    pos: r.from,
    end: r.to,
    above: true,
    arrow: false,
    create: (view) => {
      const dom = barDom(view);
      refresh(dom, view.state);
      return { dom, update: (u) => refresh(dom, u.state), offset: { x: 0, y: 6 } };
    },
  };
}

/** The floating bar. `focused` is the editor's own focus field (the bar hides when it blurs). */
export function selectionBar(focused: StateField<boolean>): Extension {
  const field = StateField.define<Tooltip | null>({
    create: (s) => barTooltip(s, s.field(focused, false) ?? false),
    update: (tip, tr) => {
      if (!tr.selection && !tr.docChanged && !tr.effects.length && !tr.reconfigured) return tip;
      const next = barTooltip(tr.state, tr.state.field(focused, false) ?? false);
      // The same object keeps the same bar (an open menu survives); a new one only when it moves.
      if (tip && next) return tip.pos === next.pos && tip.end === next.end ? tip : { ...tip, pos: next.pos, end: next.end };
      return next;
    },
    provide: (f) => showTooltip.from(f),
  });
  return [
    pressField,
    field,
    EditorView.domEventHandlers({
      mousedown(e, view) {
        // The bar sits inside the editor: a press on it is not a new selection.
        if (e.button !== 0 || (e.target as HTMLElement).closest('.pg-fmt')) return false;
        view.dispatch({ effects: pressing.of(true) });
        const up = () => {
          window.removeEventListener('mouseup', up);
          if (view.state.field(pressField, false)) view.dispatch({ effects: pressing.of(false) });
        };
        window.addEventListener('mouseup', up);
        return false;
      },
    }),
  ];
}
