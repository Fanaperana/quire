// Rendered Markdoc blocks: callouts and grids (columns side by side). Each draws as HTML until
// the cursor enters it; then its source shows. Links, images and code inside them work too.
import { EditorView, WidgetType } from '@codemirror/view';
import { decoratePre } from './code-block';
import { SVG, type LinkKind } from './links';
import { renderInner } from './markdoc';
import { decorateRemote } from './media';

/** Set by the editor: open a page or file link clicked inside a rendered block. */
export const blockHooks = { openLink: (_kind: LinkKind, _id: string, _full: boolean) => {} };

/** Fill rendered HTML: coloured code, web-image stand-ins, and link clicks. */
function fill(content: HTMLElement, html: string) {
  content.innerHTML = html;
  decoratePre(content);
  decorateRemote(content);
}

/** A click inside a block: links open; anywhere else (while editable) puts the cursor in the source. */
function onPress(el: HTMLElement, view: EditorView, at: () => number) {
  el.addEventListener('mousedown', (e) => {
    const target = e.target as HTMLElement;
    const chip = target.closest<HTMLElement>('.pg-chip');
    if (chip?.dataset.id) {
      e.preventDefault();
      blockHooks.openLink(chip.dataset.link as LinkKind, chip.dataset.id, e.ctrlKey || e.metaKey);
      return;
    }
    if (target.closest('a, button, .pg-remote-card') || !view.state.facet(EditorView.editable)) return;
    e.preventDefault();
    view.dispatch({ selection: { anchor: Math.min(at(), view.state.doc.length) } });
    view.focus();
  });
  el.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a.pg-link');
    if (!a) return;
    // The editor's own handler opens web links in the browser; rendered blocks do it here.
    e.preventDefault();
    void import('@tauri-apps/plugin-opener').then((m) => m.openUrl(a.href));
  });
}

export class CalloutWidget extends WidgetType {
  constructor(
    readonly type: string,
    readonly title: string,
    readonly inner: string,
    readonly at: number,
  ) {
    super();
  }
  eq(o: CalloutWidget) {
    return o.type === this.type && o.title === this.title && o.inner === this.inner && o.at === this.at;
  }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'pg-callout pg-block';
    el.dataset.type = this.type;
    const icon = this.type === 'tip' ? SVG.tip : this.type === 'warning' || this.type === 'danger' ? SVG.warning : SVG.info;
    const body = document.createElement('div');
    body.className = 'min-w-0 flex-1';
    if (this.title) {
      const h = document.createElement('div');
      h.className = 'pg-callout-title';
      h.textContent = this.title;
      body.appendChild(h);
    }
    const content = document.createElement('div');
    fill(content, renderInner(this.inner));
    body.appendChild(content);
    el.innerHTML = icon;
    el.appendChild(body);
    onPress(el, view, () => this.at + 1);
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

export class GridWidget extends WidgetType {
  constructor(
    readonly columns: string[],
    readonly at: number,
  ) {
    super();
  }
  eq(o: GridWidget) {
    return o.at === this.at && o.columns.length === this.columns.length && o.columns.every((c, i) => c === this.columns[i]);
  }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'pg-grid pg-block';
    el.style.setProperty('--cols', String(Math.max(1, this.columns.length)));
    if (!this.columns.length) {
      const empty = document.createElement('div');
      empty.className = 'pg-grid-empty';
      empty.textContent = 'Empty grid: add {% column %} … {% /column %} blocks inside it.';
      el.appendChild(empty);
    }
    for (const col of this.columns) {
      const c = document.createElement('div');
      c.className = 'pg-grid-col';
      fill(c, col.trim() ? renderInner(col) : '<p class="pg-grid-blank">Empty column</p>');
      el.appendChild(c);
    }
    onPress(el, view, () => this.at + 1);
    return el;
  }
  ignoreEvent() {
    return true;
  }
}
