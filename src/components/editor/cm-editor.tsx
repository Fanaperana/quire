/**
 * The page editor: CodeMirror 6 with an Obsidian-like live preview.
 * - Markdown marks hide away from the cursor; bullets, checkboxes, rules, images and links draw
 *   as widgets. Task lines colour their `@date`, `!priority` and `#tags`.
 * - Markdoc `{% callout %}` blocks draw as a rendered block until the cursor enters them.
 * - Fenced code is coloured by language; away from the cursor its fences become a header with the
 *   language name and a copy button. SVG and HTML fences draw as a preview (a switch shows source).
 * - Images (`![alt|width](src)`) draw with a resize handle; `{% grid %}` puts columns side by side.
 * - `[[` opens a page picker, `/` opens the block menu. Pasted files become attachments.
 * - `readOnly` (the page's View mode) blocks every change the user makes; outside updates still land.
 */
import { autocompletion, completionKeymap, startCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Annotation, Compartment, EditorState, StateEffect, StateField, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, drawSelection, dropCursor, keymap, placeholder as cmPlaceholder, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { openUrl } from '@tauri-apps/plugin-opener';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { api, type PageSummary } from '@/lib/api';
import { rankGroups } from './link-rank';
import { SVG, links, type LinkKind } from './links';
import { findBlocks, findDatabases, findGrids } from './markdoc';
import { addSlot, removeSlot } from './slots';
import { CodeHeadWidget, codeStyle, findLanguage } from './code-block';
import { CalloutWidget, GridWidget, blockHooks } from './blocks';
import { FencePreviewWidget, IMG_RE, ImageWidget, findPreviewFences, modeSwitch, showsSource, sourceField } from './media';
import { findTables } from './md-table';
import { SHORTCUTS, formatKeymap, keyLabel, selectionBar } from './format';
import './editor.css';

const highlight = HighlightStyle.define([
  // Colours come from Settings → Appearance → Text colours (`lib/text-colors.ts`), with today's as the fallback.
  { tag: t.strong, fontWeight: '650', color: 'var(--pg-bold, inherit)' },
  { tag: t.emphasis, fontStyle: 'italic', color: 'var(--pg-italic, inherit)' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--pg-strike, var(--faint))' },
  { tag: t.link, color: 'var(--pg-link, var(--signal))', textDecoration: 'underline' },
  { tag: t.url, color: 'var(--faint)' },
  // Size and colour for inline code come from `.pg-icode`: a fence with no language is monospace too.
  { tag: t.monospace, fontFamily: 'var(--font-mono)' },
  { tag: [t.processingInstruction, t.contentSeparator], color: 'var(--faint)' },
  { tag: [t.keyword, t.operatorKeyword], color: 'var(--purple)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--green)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--blue)' },
  { tag: [t.comment, t.meta], color: 'var(--faint)' },
]);

/* Widgets ------------------------------------------------------------- */

/** Title lookups for `[[Title]]` links, kept fresh by the React wrapper. */
let titleIndex = new Map<string, PageSummary>();

class ChipWidget extends WidgetType {
  constructor(
    readonly kind: LinkKind,
    readonly id: string,
    readonly label: string,
  ) {
    super();
  }
  eq(o: ChipWidget) {
    return o.kind === this.kind && o.id === this.id && o.label === this.label;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'pg-chip';
    el.dataset.kind = this.kind === 'title' ? 'page' : this.kind;
    el.dataset.id = this.id;
    el.dataset.link = this.kind;
    if (this.kind === 'title' && !titleIndex.has(this.id.toLowerCase())) {
      el.dataset.missing = 'true';
      el.title = 'No page has this title yet. Click to create it.';
    }
    el.innerHTML = SVG[this.kind];
    const text = document.createElement('span');
    text.textContent = this.label || 'Untitled';
    el.appendChild(text);
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'pg-bullet';
    el.textContent = '•';
    return el;
  }
}

class CheckWidget extends WidgetType {
  constructor(
    readonly done: boolean,
    readonly pos: number,
  ) {
    super();
  }
  eq(o: CheckWidget) {
    return o.done === this.done && o.pos === this.pos;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = 'pg-check';
    el.dataset.done = String(this.done);
    el.setAttribute('role', 'checkbox');
    el.setAttribute('aria-checked', String(this.done));
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      // The marker is "[ ]" or "[x]": the letter sits one after the start.
      view.dispatch({ changes: { from: this.pos + 1, to: this.pos + 2, insert: this.done ? ' ' : 'x' } });
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

class RuleWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'pg-hr';
    return el;
  }
}

class DatabaseWidget extends WidgetType {
  private observer: ResizeObserver | null = null;
  constructor(
    readonly id: string,
    readonly at: number,
  ) {
    super();
  }
  eq(o: DatabaseWidget) {
    return o.id === this.id;
  }
  updateDOM() {
    return true;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'pg-db pg-block';
    el.dataset.db = this.id;
    el.contentEditable = 'false';
    addSlot({ el, id: this.id, kind: 'db' });
    // React fills the block later; tell CodeMirror when its height changes.
    this.observer = new ResizeObserver(() => view.requestMeasure());
    this.observer.observe(el);
    return el;
  }
  destroy(el: HTMLElement) {
    this.observer?.disconnect();
    removeSlot(el);
  }
  get estimatedHeight() {
    return 260;
  }
  ignoreEvent() {
    return true;
  }
}

let tableKeys = 0;
const observers = new WeakMap<HTMLElement, ResizeObserver>();

class TableWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(o: TableWidget) {
    return o.text === this.text;
  }
  /** Register (or refresh) the grid's slot. The key stays with the element, so React keeps the
   * same grid (and the focused cell) when the table's text changes while typing. */
  private register(el: HTMLElement, view: EditorView) {
    el.dataset.slotKey ??= `table-${++tableKeys}`;
    // The table's source range now (positions shift as the page changes).
    const range = () => {
      const pos = view.posAtDOM(el);
      return findTables(view.state.doc.toString()).find((t) => t.from <= pos + 1 && t.to >= pos) ?? null;
    };
    addSlot({
      el,
      id: el.dataset.slotKey,
      kind: 'table',
      text: this.text,
      replace: (text) => {
        const r = range();
        if (!r) return;
        const end = text === null && view.state.doc.sliceString(r.to, r.to + 1) === '\n' ? r.to + 1 : r.to;
        if (text !== null && view.state.doc.sliceString(r.from, end) === text) return;
        view.dispatch({ changes: { from: r.from, to: end, insert: text ?? '' } });
      },
    });
  }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'pg-mdtable pg-block';
    el.contentEditable = 'false';
    this.register(el, view);
    const ro = new ResizeObserver(() => view.requestMeasure());
    ro.observe(el);
    observers.set(el, ro);
    return el;
  }
  /** The text changed (typing in the grid, undo, a sync): keep the element, pass the new text. */
  updateDOM(el: HTMLElement, view: EditorView) {
    this.register(el, view);
    return true;
  }
  destroy(el: HTMLElement) {
    observers.get(el)?.disconnect();
    removeSlot(el);
  }
  get estimatedHeight() {
    return 120;
  }
  ignoreEvent() {
    return true;
  }
}

/* Live preview (inline) ------------------------------------------------ */

const hidden = Decoration.replace({});
const lineDeco = (cls: string) => Decoration.line({ class: cls });
/** `<u>underline</u>` and `==highlight==`: marks Markdown has no node for. */
const UNDERLINE_RE = /<u>(.+?)<\/u>/g;
const HIGHLIGHT_RE = /(?<![=\\])==(?=[^\s=])(.+?)(?<=[^\s=])==(?!=)/g;
const META_RE = /(^|\s)(@\d{4}-\d{2}-\d{2}|![a-z123]+|#[\p{L}\p{N}_/-]+)/gu;

function preview(view: EditorView): DecorationSet {
  const { state } = view;
  // Markup shows only where the user is editing: on the cursor's lines, while focused.
  const ranges = view.hasFocus ? state.selection.ranges : [];
  const active = new Set<number>();
  for (const r of ranges) {
    for (let i = state.doc.lineAt(r.from).number; i <= state.doc.lineAt(r.to).number; i++) active.add(i);
  }
  const touches = (from: number, to: number) => ranges.some((r) => r.from <= to && r.to >= from);
  const out: Range<Decoration>[] = [];
  // Mark decorations (styling only) stay out of the overlap check below.
  const marks: Range<Decoration>[] = [];
  const lineClass = new Map<number, string>();
  const addLine = (pos: number, cls: string) => {
    const l = state.doc.lineAt(pos);
    lineClass.set(l.from, `${lineClass.get(l.from) ?? ''} ${cls}`.trim());
  };
  const codeRanges: [number, number][] = [];
  const taskLines = new Set<number>();
  const linkMarks: Range<Decoration>[] = [];

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name;
        const ln = state.doc.lineAt(node.from);
        const isActive = active.has(ln.number);
        if (/^(ATX|Setext)Heading[1-6]$/.test(name)) addLine(node.from, `pg-h${name.slice(-1)}`);
        else if (name === 'Blockquote') {
          for (let p = node.from; p <= node.to; ) {
            const l = state.doc.lineAt(p);
            addLine(l.from, 'pg-quote');
            p = l.to + 1;
          }
        } else if (name === 'FencedCode') {
          codeRanges.push([node.from, node.to]);
          // An SVG or HTML fence drawn as a preview (a block from blockField): nothing to add here.
          let previewed = false;
          state.field(blockField, false)?.between(node.from, node.from + 1, (f) => {
            if (f === node.from) previewed = true;
          });
          if (previewed) return false;
          const first = state.doc.lineAt(node.from);
          const last = state.doc.lineAt(node.to);
          const close = node.node.lastChild;
          const closed = last.number > first.number && close?.name === 'CodeMark' && close.from >= last.from;
          // Fences show only while the cursor is in the block; otherwise a header takes their place.
          const editing = touches(node.from, node.to);
          for (let p = node.from; p <= node.to; ) {
            const l = state.doc.lineAt(p);
            const top = l.from === first.from;
            const bottom = closed && l.from === last.from;
            addLine(l.from, ['pg-code', top && 'pg-code-top', bottom && 'pg-code-bottom', editing && (top || bottom) && 'pg-code-edge', !editing && top && 'pg-code-headline', !editing && bottom && 'pg-code-shut'].filter(Boolean).join(' '));
            p = l.to + 1;
          }
          if (!editing) {
            const info = node.node.getChild('CodeInfo');
            const text = node.node.getChild('CodeText');
            const infoText = info ? state.doc.sliceString(info.from, info.to) : '';
            const code = text ? state.doc.sliceString(text.from, text.to) : '';
            const kind = infoText.trim().split(/\s+/)[0]?.toLowerCase();
            const from = node.from;
            const toggle = (kind === 'svg' || kind === 'html') && showsSource(state, from) ? (v: EditorView) => modeSwitch(v, from, true) : undefined;
            out.push(Decoration.replace({ widget: new CodeHeadWidget(infoText, code, first.to, toggle) }).range(node.from, first.to));
            if (closed) out.push(hidden.range(last.from, last.to));
          }
          return false;
        } else if (name === 'HorizontalRule' && !isActive) out.push(Decoration.replace({ widget: new RuleWidget() }).range(node.from, node.to));
        else if (name === 'TaskMarker') taskLines.add(ln.from);
        else if (name === 'InlineCode') {
          marks.push(Decoration.mark({ class: 'pg-icode' }).range(node.from, node.to));
          codeRanges.push([node.from, node.to]);
        }
        if (isActive) return;
        if (name === 'Escape') {
          out.push(hidden.range(node.from, node.from + 1));
          return;
        }
        if (name === 'Autolink') {
          for (const m of node.node.getChildren('LinkMark')) out.push(hidden.range(m.from, m.to));
          return;
        }
        if (name === 'URL' && node.node.parent?.name !== 'Link' && node.node.parent?.name !== 'Image') {
          // A bare or <angle> URL: open it in the browser like a [label](url) link.
          const raw = state.doc.sliceString(node.from, node.to);
          const href = /^www\./i.test(raw) ? `https://${raw}` : /^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(raw) ? `mailto:${raw}` : raw;
          linkMarks.push(Decoration.mark({ class: 'pg-link', attributes: { 'data-href': href, title: href } }).range(node.from, node.to));
          return;
        }
        if (name === 'Link') {
          // [label](url): show only the label, styled as a link that opens in the browser.
          const url = node.node.getChild('URL');
          const marks = node.node.getChildren('LinkMark');
          if (url && marks.length >= 2) {
            const href = state.doc.sliceString(url.from, url.to);
            for (const m of marks) if (m.from >= marks[1]!.from) out.push(hidden.range(m.from, m.to));
            out.push(hidden.range(marks[0]!.from, marks[0]!.to));
            out.push(hidden.range(url.from, url.to));
            linkMarks.push(Decoration.mark({ class: 'pg-link', attributes: { 'data-href': href, title: href } }).range(marks[0]!.to, marks[1]!.from));
          }
          return;
        }
        if (name === 'HeaderMark') out.push(hidden.range(node.from, Math.min(ln.to, node.to + 1)));
        else if (name === 'EmphasisMark' || name === 'CodeMark' || name === 'StrikethroughMark') out.push(hidden.range(node.from, node.to));
        else if (name === 'QuoteMark') out.push(hidden.range(node.from, Math.min(ln.to, node.to + 1)));
        else if (name === 'ListMark' && node.node.parent?.parent?.name === 'BulletList') {
          const task = node.node.nextSibling?.name === 'Task';
          if (task) out.push(hidden.range(node.from, Math.min(ln.to, node.to + 1)));
          else out.push(Decoration.replace({ widget: new BulletWidget() }).range(node.from, node.to));
        } else if (name === 'TaskMarker') {
          const done = /x/i.test(state.doc.sliceString(node.from, node.to));
          out.push(Decoration.replace({ widget: new CheckWidget(done, node.from) }).range(node.from, Math.min(ln.to, node.to + 1)));
          if (done) marks.push(Decoration.mark({ class: 'pg-task-done' }).range(Math.min(ln.to, node.to + 1), ln.to));
        }
      },
    });
    for (let pos = from; pos <= to; ) {
      const l = state.doc.lineAt(pos);
      const inCode = (a: number, z: number) => codeRanges.some(([c0, c1]) => a >= c0 && z <= c1);
      // Link chips and images, when the cursor is not on them.
      for (const m of links(l.text, l.from)) {
        if (touches(m.from, m.to) || inCode(m.from, m.to)) continue;
        out.push(Decoration.replace({ widget: new ChipWidget(m.kind, m.id, m.label) }).range(m.from, m.to));
      }
      for (const m of l.text.matchAll(IMG_RE)) {
        const a = l.from + m.index!;
        const z = a + m[0].length;
        if (touches(a, z) || inCode(a, z)) continue;
        out.push(Decoration.replace({ widget: new ImageWidget(m[2]!, m[1] ?? '') }).range(a, z));
      }
      // Underline and highlight: styled always, their marks hidden away from the cursor.
      for (const [re, cls, open, close] of [
        [UNDERLINE_RE, 'pg-u', 3, 4],
        [HIGHLIGHT_RE, 'pg-hl', 2, 2],
      ] as const) {
        for (const m of l.text.matchAll(re)) {
          const a = l.from + m.index!;
          const z = a + m[0].length;
          if (inCode(a, z) || z - a <= open + close) continue;
          marks.push(Decoration.mark({ class: cls }).range(a + open, z - close));
          if (active.has(l.number)) {
            // Shown while editing: faint like other Markdown marks, not coloured as HTML.
            marks.push(Decoration.mark({ class: 'pg-mark' }).range(a, a + open), Decoration.mark({ class: 'pg-mark' }).range(z - close, z));
            continue;
          }
          out.push(hidden.range(a, a + open), hidden.range(z - close, z));
        }
      }
      // Due dates, priorities and tags on task lines.
      if (taskLines.has(l.from)) {
        for (const m of l.text.matchAll(META_RE)) {
          const word = m[2]!;
          const a = l.from + m.index! + m[1]!.length;
          const cls = word.startsWith('@') ? 'pg-due' : word.startsWith('!') ? 'pg-prio' : 'pg-tag';
          marks.push(Decoration.mark({ class: cls }).range(a, a + word.length));
        }
      }
      pos = l.to + 1;
    }
  }
  for (const [pos, cls] of lineClass) out.push(lineDeco(cls).range(pos));
  out.sort((a, b) => a.from - b.from || a.value.startSide - b.value.startSide);
  // Replacing ranges must not overlap.
  const clean: Range<Decoration>[] = [];
  let last = -1;
  for (const r of out) {
    const replaces = r.from !== r.to;
    if (replaces && r.from < last) continue;
    if (replaces) last = r.to;
    clean.push(r);
  }
  return Decoration.set([...clean, ...marks, ...linkMarks], true);
}

const previewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = preview(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged) this.decorations = preview(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

/* Markdoc blocks (they span lines, so they come from a state field) --- */

const focusEffect = StateEffect.define<boolean>();
const focusField = StateField.define<boolean>({
  create: () => false,
  update: (v, tr) => tr.effects.reduce((acc, e) => (e.is(focusEffect) ? e.value : acc), v),
});

function blockDecos(state: EditorState): DecorationSet {
  const sel = state.field(focusField, false) ? state.selection.ranges : [];
  const doc = state.doc.toString();
  const out: Range<Decoration>[] = [];
  const open = (from: number, to: number) => sel.some((r) => r.from <= to && r.to >= from);
  // A drawn grid holds its blocks; they draw inside it, not on their own.
  const grids: [number, number][] = [];
  for (const g of findGrids(doc)) {
    if (open(g.from, g.to)) continue;
    grids.push([g.from, g.to]);
    out.push(Decoration.replace({ widget: new GridWidget(g.columns, g.from), block: true }).range(g.from, g.to));
  }
  const free = (from: number, to: number) => !open(from, to) && !grids.some(([a, z]) => from <= z && to >= a);
  for (const b of findBlocks(doc)) {
    if (free(b.from, b.to)) out.push(Decoration.replace({ widget: new CalloutWidget(b.type, b.title, b.inner, b.from), block: true }).range(b.from, b.to));
  }
  for (const t of findTables(doc)) {
    if (free(t.from, t.to)) out.push(Decoration.replace({ widget: new TableWidget(t.text), block: true }).range(t.from, t.to));
  }
  for (const d of findDatabases(doc)) {
    if (free(d.from, d.to)) out.push(Decoration.replace({ widget: new DatabaseWidget(d.id, d.from), block: true }).range(d.from, d.to));
  }
  for (const f of findPreviewFences(doc)) {
    if (free(f.from, f.to) && !showsSource(state, f.from)) out.push(Decoration.replace({ widget: new FencePreviewWidget(f), block: true }).range(f.from, f.to));
  }
  return Decoration.set(out, true);
}

const blockField = StateField.define<DecorationSet>({
  create: (s) => blockDecos(s),
  update: (deco, tr) => (tr.docChanged || tr.selection || tr.effects.length ? blockDecos(tr.state) : deco),
  provide: (f) => EditorView.decorations.from(f),
});

/* Completion: [[ links and / blocks ------------------------------------ */

type Opt = Completion & { glyph?: string; svg?: keyof typeof SVG };

interface Ctx {
  pageId: string;
  onAction(action: SlashAction): void;
}

function linkSource(getCtx: () => Ctx) {
  return async (cx: CompletionContext): Promise<CompletionResult | null> => {
    const line = cx.state.doc.lineAt(cx.pos);
    const before = line.text.slice(0, cx.pos - line.from);
    const m = /\[\[(?:page:)?([^[\]\n|:]*)$/.exec(before);
    if (!m) return null;
    const from = cx.pos - m[0].length + 2;
    const q = m[1]!.trim();
    let pages: PageSummary[];
    try {
      pages = q ? (await api.search(q, 30)).map((h) => h.page) : await api.recent(12);
    } catch {
      return null;
    }
    if (cx.aborted) return null;
    const self = getCtx().pageId;
    pages = pages.filter((p) => p.id !== self);
    const [ranked] = rankGroups<PageSummary>(q, [{ items: pages, fields: (p) => [p.title] }]);
    const apply = (id: string, title: string) => (view: EditorView, _c: Completion, f: number, to: number) => {
      const end = view.state.doc.sliceString(to, to + 2) === ']]' ? to + 2 : to;
      const insert = `page:${id}|${(title || 'Untitled').replace(/[\]|\n]/g, ' ').trim()}]]`;
      view.dispatch({ changes: { from: f, to: end, insert }, selection: { anchor: f + insert.length } });
    };
    const options: Opt[] = (ranked ?? []).slice(0, 15).map((p) => ({ label: p.title || 'Untitled', detail: p.kind === 'database' ? 'Database' : undefined, section: q ? 'Pages' : 'Recent', svg: 'page', apply: apply(p.id, p.title) }));
    if (q) {
      options.push({
        label: `New page "${q}"`,
        section: 'Create',
        glyph: '+',
        apply: (view, _c, f, to) => {
          const end = view.state.doc.sliceString(to, to + 2) === ']]' ? to + 2 : to;
          view.dispatch({ changes: { from: f - 2, to: end, insert: '' } });
          getCtx().onAction({ kind: 'new-page', title: q, at: f - 2 });
        },
      });
    }
    if (!options.length) options.push({ label: 'No pages yet', detail: 'Type a title', apply: () => {} });
    return { from, options, filter: false };
  };
}

export type DbLayout = 'table' | 'board' | 'list' | 'calendar';
export type SlashAction = { kind: 'attach'; at: number } | { kind: 'new-page'; title: string; at: number } | { kind: 'sub-database'; at: number } | { kind: 'inline-database'; at: number; layout: DbLayout } | { kind: 'import-csv'; at: number };

interface SlashItem {
  label: string;
  detail: string;
  glyph: string;
  insert?: string;
  /** Where the cursor goes inside `insert` (default: the end). */
  cursor?: number;
  then?: 'link' | 'attach' | 'new-page' | 'sub-database' | 'inline-database' | 'import-csv';
  layout?: DbLayout;
}

const today = () => new Date().toISOString().slice(0, 10);

/** The Markdown a block item types, and its shortcut: `#  Ctrl+Alt+1`. */
const withKey = (md: string, shortcut: string) => {
  const key = SHORTCUTS.find((k) => k.label === shortcut)?.key;
  return key ? `${md}  ${keyLabel(key)}` : md;
};
const SLASH: SlashItem[] = [
  { label: 'Heading 1', detail: withKey('#', 'Heading 1'), glyph: 'H1', insert: '# ' },
  { label: 'Heading 2', detail: withKey('##', 'Heading 2'), glyph: 'H2', insert: '## ' },
  { label: 'Heading 3', detail: withKey('###', 'Heading 3'), glyph: 'H3', insert: '### ' },
  { label: 'Checklist', detail: withKey('- [ ]', 'Task'), glyph: '☐', insert: '- [ ] ' },
  { label: 'Bulleted list', detail: withKey('-', 'Bulleted list'), glyph: '•', insert: '- ' },
  { label: 'Numbered list', detail: withKey('1.', 'Numbered list'), glyph: '1.', insert: '1. ' },
  { label: 'Quote', detail: withKey('>', 'Quote'), glyph: '❝', insert: '> ' },
  { label: 'Divider', detail: '---', glyph: '—', insert: '---\n' },
  { label: 'Code', detail: '```', glyph: '{}', insert: '```\n\n```', cursor: 4 },
  { label: 'Simple table', detail: 'grid', glyph: '#', insert: '| Item | Notes |\n| --- | --- |\n|  |  |\n' },
  { label: 'Columns: 2', detail: 'grid', glyph: '▥', insert: '{% grid %}\n{% column %}\n\n{% /column %}\n{% column %}\n\n{% /column %}\n{% /grid %}', cursor: 24 },
  { label: 'Columns: 3', detail: 'grid', glyph: '▥', insert: '{% grid %}\n{% column %}\n\n{% /column %}\n{% column %}\n\n{% /column %}\n{% column %}\n\n{% /column %}\n{% /grid %}', cursor: 24 },
  { label: 'SVG drawing', detail: '```svg', glyph: '◇', insert: '```svg\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60">\n  <rect width="120" height="60" rx="8" fill="#3b82f6"/>\n</svg>\n```', cursor: 7 },
  { label: 'HTML block', detail: '```html', glyph: '<>', insert: '```html\n<p>Hello</p>\n```', cursor: 8 },
  { label: 'Image from a link', detail: '![](https://)', glyph: '▨', insert: '![](https://)', cursor: 12 },
  { label: 'Callout', detail: 'note', glyph: 'i', insert: '{% callout type="note" %}\n\n{% /callout %}', cursor: 26 },
  { label: 'Warning callout', detail: 'warning', glyph: '!', insert: '{% callout type="warning" %}\n\n{% /callout %}', cursor: 29 },
  { label: 'Due date', detail: '@today', glyph: '@', insert: '' },
  { label: 'Link to page', detail: '[[', glyph: '↗', insert: '[[', then: 'link' },
  { label: 'New sub-page', detail: 'page', glyph: '+', then: 'new-page' },
  { label: 'Database: table', detail: 'typed columns', glyph: '▦', then: 'inline-database', layout: 'table' },
  { label: 'Database: board', detail: 'kanban', glyph: '▥', then: 'inline-database', layout: 'board' },
  { label: 'Database: list', detail: 'rows', glyph: '☰', then: 'inline-database', layout: 'list' },
  { label: 'Database: calendar', detail: 'by date', glyph: '▣', then: 'inline-database', layout: 'calendar' },
  { label: 'Database: full page', detail: 'sub-page', glyph: '▤', then: 'sub-database' },
  { label: 'Import CSV…', detail: 'as a database', glyph: '⇪', then: 'import-csv' },
  { label: 'Attach file…', detail: 'file', glyph: '⎘', then: 'attach' },
];

function slashSource(getCtx: () => Ctx) {
  return (cx: CompletionContext): CompletionResult | null => {
    const line = cx.state.doc.lineAt(cx.pos);
    const before = line.text.slice(0, cx.pos - line.from);
    const m = /(?:^|\s)\/([\w :-]{0,24})$/.exec(before);
    if (!m || /\[\[/.test(before.slice(-30))) return null;
    const from = cx.pos - m[1]!.length;
    return {
      from,
      filter: true,
      options: SLASH.map(
        (s): Opt => ({
          label: s.label,
          detail: s.detail,
          glyph: s.glyph,
          apply: (view, _c, afterSlash, to) => {
            const f = afterSlash - 1;
            // A pick can arrive twice (mousedown, then click): act only while the "/word" is
            // still there, so the second one does nothing.
            if (f < 0 || to > view.state.doc.length || view.state.doc.sliceString(f, f + 1) !== '/') return;
            if (s.then === 'attach' || s.then === 'new-page' || s.then === 'sub-database' || s.then === 'inline-database' || s.then === 'import-csv') {
              view.dispatch({ changes: { from: f, to, insert: '' } });
              const at = f;
              getCtx().onAction(s.then === 'import-csv' ? { kind: 'import-csv', at } : s.then === 'attach' ? { kind: 'attach', at } : s.then === 'new-page' ? { kind: 'new-page', title: '', at } : s.then === 'inline-database' ? { kind: 'inline-database', at, layout: s.layout ?? 'table' } : { kind: 'sub-database', at });
              return;
            }
            const insert = s.label === 'Due date' ? `@${today()} ` : (s.insert ?? '');
            // Blocks start on their own line.
            const lineStart = view.state.doc.lineAt(f).from;
            const inline = s.label === 'Due date' || s.then === 'link';
            const pre = f > lineStart && !inline ? '\n' : '';
            view.dispatch({ changes: { from: f, to, insert: pre + insert }, selection: { anchor: f + pre.length + (s.cursor ?? insert.length) } });
            if (s.then === 'link') setTimeout(() => startCompletion(view), 0);
          },
        }),
      ),
    };
  };
}

const optionIcon = {
  render(c: Completion) {
    const o = c as Opt;
    const el = document.createElement('span');
    el.className = 'pg-opt-icon';
    if (o.svg) el.innerHTML = SVG[o.svg];
    else el.textContent = o.glyph ?? '';
    return el;
  },
  position: 20,
};

/* React wrapper ------------------------------------------------------- */

export interface EditorHandle {
  focus(): void;
  blur(): void;
  /** Insert at `at` (or the cursor). */
  insert(text: string, at?: number): void;
  /** Put a block (a Markdoc tag) on its own line at `at`, then leave the editor. */
  insertBlock(text: string, at?: number): void;
  setValue(text: string): void;
}

export interface EditorProps {
  pageId: string;
  value: string;
  titles: Map<string, PageSummary>;
  onChange(text: string): void;
  /** `full`: Ctrl/⌘ was held (open as a full page instead of the side peek). */
  onOpenLink(kind: LinkKind, id: string, full: boolean): void;
  /** The pointer rests on a link chip (`rect` is its box) or left it (`null`). */
  onHoverLink?(kind: LinkKind, id: string, rect: DOMRect | null): void;
  onAction(action: SlashAction): void;
  /** Files pasted or dropped: add them to the vault and return the text to insert. */
  onFiles(files: File[]): Promise<string>;
  placeholder?: string;
  /** View mode: the text can be read, selected and copied, not changed. */
  readOnly?: boolean;
}

/** Marks a change that comes from outside the editor (a save from elsewhere, a sync). */
const external = Annotation.define<boolean>();
const lockExt = (on: boolean): Extension => [EditorState.readOnly.of(on), EditorView.editable.of(!on)];

export const Editor = forwardRef<EditorHandle, EditorProps>(function Editor(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lock = useRef(new Compartment());
  const latest = useRef(props);
  latest.current = props;
  titleIndex = props.titles;
  blockHooks.openLink = (kind, id, full) => latest.current.onOpenLink(kind, id, full);

  useImperativeHandle(ref, () => ({
    focus: () => view.current?.focus(),
    blur: () => view.current?.contentDOM.blur(),
    insert: (text, at) => {
      const v = view.current;
      if (!v) return;
      const pos = Math.min(at ?? v.state.selection.main.from, v.state.doc.length);
      v.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length }, scrollIntoView: true });
      v.focus();
    },
    insertBlock: (text, at) => {
      const v = view.current;
      if (!v) return;
      const line = v.state.doc.lineAt(Math.min(at ?? v.state.selection.main.from, v.state.doc.length));
      // An empty line, or one left with only a list or checklist marker, is replaced; otherwise
      // the block goes on a new line below.
      const empty = /^\s*(?:[-*+]\s(?:\[[ xX]\]\s?)?|\d+\.\s)?\s*$/.test(line.text);
      const from = empty ? line.from : line.to;
      const insert = `${empty ? '' : '\n'}${text}\n`;
      v.dispatch({ changes: { from, to: empty ? Math.max(line.to, from) : from, insert }, selection: { anchor: Math.min(from + insert.length, v.state.doc.length + insert.length) } });
      v.contentDOM.blur();
    },
    setValue: (text) => {
      const v = view.current;
      if (v && v.state.doc.toString() !== text) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text }, annotations: external.of(true) });
    },
  }));

  useEffect(() => {
    if (!host.current) return;
    const ctx = (): Ctx => ({ pageId: latest.current.pageId, onAction: (a) => latest.current.onAction(a) });
    const takeFiles = (files: File[], at: number, v: EditorView) => {
      void latest.current.onFiles(files).then((text) => {
        if (!text) return;
        const pos = Math.min(at, v.state.doc.length);
        v.dispatch({ changes: { from: pos, insert: text }, selection: { anchor: pos + text.length } });
      });
    };
    const extensions: Extension[] = [
      history(),
      drawSelection(),
      dropCursor(),
      EditorView.lineWrapping,
      // The header's lookup: names, aliases and file extensions (`py`, `ts`, `sh`).
      markdown({ base: markdownLanguage, codeLanguages: (info) => findLanguage(info) }),
      syntaxHighlighting(highlight),
      syntaxHighlighting(codeStyle),
      previewPlugin,
      lock.current.of(lockExt(!!latest.current.readOnly)),
      // Widgets (checkboxes, table grids) write through dispatch, which readOnly alone allows.
      EditorState.transactionFilter.of((tr) => (tr.docChanged && tr.startState.readOnly && !tr.annotation(external) ? [] : tr)),
      focusField,
      selectionBar(focusField),
      sourceField,
      blockField,
      EditorView.focusChangeEffect.of((_s, focusing) => focusEffect.of(focusing)),
      search({ top: true }),
      highlightSelectionMatches(),
      autocompletion({ override: [linkSource(ctx), slashSource(ctx)], icons: false, addToOptions: [optionIcon], activateOnTyping: true }),
      keymap.of([...formatKeymap, indentWithTab, ...completionKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap]),
      EditorView.domEventHandlers({
        mousedown(e) {
          const link = (e.target as HTMLElement).closest<HTMLElement>('.pg-link');
          if (link?.dataset.href && /^(https?:|mailto:)/i.test(link.dataset.href)) {
            e.preventDefault();
            void openUrl(link.dataset.href);
            return true;
          }
          const chip = (e.target as HTMLElement).closest<HTMLElement>('.pg-chip');
          if (!chip?.dataset.id) return false;
          e.preventDefault();
          latest.current.onHoverLink?.(chip.dataset.link as LinkKind, chip.dataset.id, null);
          latest.current.onOpenLink(chip.dataset.link as LinkKind, chip.dataset.id, e.ctrlKey || e.metaKey);
          return true;
        },
        mouseover(e) {
          const chip = (e.target as HTMLElement).closest<HTMLElement>('.pg-chip');
          if (chip?.dataset.id) latest.current.onHoverLink?.(chip.dataset.link as LinkKind, chip.dataset.id, chip.getBoundingClientRect());
          return false;
        },
        mouseout(e) {
          const chip = (e.target as HTMLElement).closest<HTMLElement>('.pg-chip');
          if (chip?.dataset.id && !chip.contains(e.relatedTarget as Node | null)) latest.current.onHoverLink?.(chip.dataset.link as LinkKind, chip.dataset.id, null);
          return false;
        },
        paste(e, v) {
          const data = e.clipboardData;
          if (!data) return false;
          const files = [...data.files].length ? [...data.files] : [...data.items].filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter((f): f is File => !!f);
          if (!files.length) return false;
          e.preventDefault();
          takeFiles(files, v.state.selection.main.from, v);
          return true;
        },
        drop(e, v) {
          const files = [...(e.dataTransfer?.files ?? [])];
          if (!files.length) return false;
          e.preventDefault();
          const at = v.posAtCoords({ x: e.clientX, y: e.clientY }) ?? v.state.selection.main.from;
          takeFiles(files, at, v);
          return true;
        },
      }),
      EditorView.updateListener.of((u) => {
        if (!u.docChanged) return;
        latest.current.onChange(u.state.doc.toString());
        if (u.transactions.some((tr) => tr.isUserEvent('input'))) {
          const pos = u.state.selection.main.head;
          const l = u.state.doc.lineAt(pos);
          const before = l.text.slice(0, pos - l.from);
          if (/\[\[[^[\]\n|]*$/.test(before) || /(?:^|\s)\/[\w :-]{0,24}$/.test(before)) setTimeout(() => startCompletion(u.view), 0);
        }
      }),
      EditorView.contentAttributes.of({ 'aria-label': 'Page text', spellcheck: 'true' }),
    ];
    if (latest.current.placeholder) extensions.push(cmPlaceholder(latest.current.placeholder));
    const v = new EditorView({ parent: host.current, state: EditorState.create({ doc: latest.current.value, extensions }) });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
    // Created once per page; later values come through setValue.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    view.current?.dispatch({ effects: lock.current.reconfigure(lockExt(!!props.readOnly)) });
  }, [props.readOnly]);

  // Title links redraw when pages are added or renamed.
  useEffect(() => {
    const v = view.current;
    if (v) v.dispatch({ selection: v.state.selection });
  }, [props.titles]);

  return <div ref={host} className={props.readOnly ? 'page-cm is-locked' : 'page-cm'} />;
});
