// Pictures in the page: `![alt](src)` images and SVG / HTML code fences drawn as a preview.
// - Images come from the vault (`asset:<id>`) or a `data:` URL at once. A web image (`https:`)
//   waits for a click, so opening a page never tells a server that you read it.
// - `![alt|300](…)` and a fence info `svg width=300` set the width; the corner handle drags it.
// - SVG draws in an <img> (no script runs there). HTML draws in a sandboxed frame without script,
//   with its own policy that loads nothing from the network.
import { StateEffect, StateField, type EditorState } from '@codemirror/state';
import { EditorView, WidgetType } from '@codemirror/view';
import { assetUrl } from '@/lib/api';
import { header, headButton } from './code-block';
import { splitAlt } from './markdoc';

/** `![alt](src)`: groups alt, src. The src is one word (a vault id, a URL, a data URL). */
export const IMG_RE = /!\[([^\]\n]*)\]\(([^()\s]+)\)/g;

/** Hosts whose images the user chose to load in this session. */
const allowedHosts = new Set<string>();

const hostOf = (src: string) => {
  try {
    return new URL(src).host;
  } catch {
    return src;
  }
};

/** Where an image's bytes come from, or null when the app will not load it. */
export function imageSrc(src: string): { url: string; remote: boolean } | null {
  const asset = /^asset:([a-z0-9]+)$/.exec(src);
  if (asset) return { url: assetUrl(asset[1]!), remote: false };
  if (/^data:image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)[;,]/i.test(src)) return { url: src, remote: false };
  if (/^https?:\/\//i.test(src)) return { url: src, remote: true };
  return null;
}

const MIN = 48;

/** A drag handle on `box`'s bottom-right corner. `apply` gets the new width when the drag ends. */
function resizable(box: HTMLElement, target: HTMLElement, view: EditorView, apply: (width: number) => void) {
  // Always drawn (View mode hides it with CSS), so a switch to Edit needs no redraw.
  const grip = document.createElement('span');
  grip.className = 'pg-grip';
  grip.title = 'Drag to resize';
  grip.setAttribute('aria-hidden', 'true');
  grip.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!view.state.facet(EditorView.editable)) return;
    const start = e.clientX;
    const from = target.getBoundingClientRect().width;
    const max = view.contentDOM.getBoundingClientRect().width - 8;
    let w = from;
    box.dataset.resizing = 'true';
    const move = (m: MouseEvent) => {
      w = Math.round(Math.max(MIN, Math.min(max, from + m.clientX - start)));
      target.style.width = `${w}px`;
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      delete box.dataset.resizing;
      if (Math.abs(w - from) >= 2) apply(w);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
  box.appendChild(grip);
}

export class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly rawAlt: string,
  ) {
    super();
  }
  eq(o: ImageWidget) {
    return o.src === this.src && o.rawAlt === this.rawAlt;
  }
  toDOM(view: EditorView) {
    const { alt, width } = splitAlt(this.rawAlt);
    const box = document.createElement('span');
    box.className = 'pg-imgbox';
    const source = imageSrc(this.src);
    const missing = (why: string) => {
      const s = document.createElement('span');
      s.className = 'pg-img-missing';
      s.textContent = why;
      box.replaceChildren(s);
    };
    const draw = (url: string) => {
      const img = document.createElement('img');
      img.className = 'pg-img';
      img.src = url;
      img.alt = alt;
      img.draggable = false;
      if (width) img.style.width = `${width}px`;
      img.onerror = () => missing(`Image not found: ${alt || this.src}`);
      box.replaceChildren(img);
      // Write the new width into the alt text: `![alt|300](…)`.
      resizable(box, img, view, (w) => {
        const at = view.posAtDOM(box);
        const line = view.state.doc.lineAt(at);
        for (const m of line.text.matchAll(IMG_RE)) {
          const a = line.from + m.index!;
          if (a !== at) continue;
          const altFrom = a + 2;
          view.dispatch({ changes: { from: altFrom, to: altFrom + m[1]!.length, insert: `${alt}|${w}` } });
          return;
        }
      });
    };
    if (!source) missing(`Image not found: ${alt || this.src}`);
    else if (!source.remote || allowedHosts.has(hostOf(source.url))) draw(source.url);
    else box.replaceChildren(remoteCard(source.url, alt, () => draw(source.url)));
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

/** The stand-in for a web image: its host and a button that loads it (and the host's other images). */
export function remoteCard(url: string, alt: string, load: () => void): HTMLElement {
  const card = document.createElement('span');
  card.className = 'pg-remote-card';
  const text = document.createElement('span');
  text.textContent = `${alt || 'Image'} · ${hostOf(url)}`;
  const btn = headButton('Load image from the web', '<span>Load image</span>', () => {
    allowedHosts.add(hostOf(url));
    load();
  });
  card.append(text, btn);
  return card;
}

/** Fill web-image stand-ins inside rendered HTML (callouts, grid columns, table cells). */
export function decorateRemote(root: HTMLElement) {
  for (const el of root.querySelectorAll<HTMLElement>('.pg-remote')) {
    const url = el.dataset.src ?? '';
    const draw = () => {
      const img = document.createElement('img');
      img.className = 'pg-img';
      img.src = url;
      img.alt = el.dataset.alt ?? '';
      if (el.dataset.width) img.style.width = `${el.dataset.width}px`;
      el.replaceChildren(img);
    };
    if (allowedHosts.has(hostOf(url))) draw();
    else el.replaceChildren(remoteCard(url, el.dataset.alt ?? '', draw));
  }
}

/* SVG and HTML fences ------------------------------------------------------ */

export interface Fence {
  from: number;
  to: number;
  info: string;
  code: string;
  kind: 'svg' | 'html';
  width: number | null;
}

/** Closed ``` / ~~~ fences whose info starts with `svg` or `html`. */
export function findPreviewFences(doc: string): Fence[] {
  const out: Fence[] = [];
  const lines = doc.split('\n');
  let pos = 0;
  let open: { from: number; mark: string; info: string; body: string[] } | null = null;
  for (const line of lines) {
    const end = pos + line.length;
    if (!open) {
      const m = /^ {0,3}(`{3,}|~{3,})\s*([^`]*)$/.exec(line);
      if (m) open = { from: pos, mark: m[1]!, info: m[2]!.trim(), body: [] };
    } else if (new RegExp(`^ {0,3}${open.mark[0] === '`' ? '`' : '~'}{${open.mark.length},}\\s*$`).test(line)) {
      const kind = open.info.split(/\s+/)[0]?.toLowerCase();
      if (kind === 'svg' || kind === 'html') {
        const w = /\bwidth=(\d{1,4})\b/.exec(open.info);
        out.push({ from: open.from, to: end, info: open.info, code: open.body.join('\n'), kind, width: w ? Number(w[1]) : null });
      }
      open = null;
    } else open.body.push(line);
    pos = end + 1;
  }
  return out;
}

/** Fences the user switched to "Source" (by their start; moves with the text). */
const toggleSource = StateEffect.define<number>();
export const sourceField = StateField.define<number[]>({
  create: () => [],
  update(v, tr) {
    let next = tr.docChanged ? v.map((p) => tr.changes.mapPos(p)) : v;
    for (const e of tr.effects) if (e.is(toggleSource)) next = next.includes(e.value) ? next.filter((p) => p !== e.value) : [...next, e.value];
    return next;
  },
});

export const showsSource = (state: EditorState, from: number) => state.field(sourceField, false)?.includes(from) ?? false;

const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>';
const CODE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/></svg>';

/** The Preview / Source switch for a fence that starts at `from`. */
export function modeSwitch(view: EditorView, from: number, source: boolean): HTMLElement {
  const wrap = document.createElement('span');
  wrap.className = 'pg-mode';
  wrap.setAttribute('role', 'radiogroup');
  wrap.setAttribute('aria-label', 'Show as');
  const opt = (label: string, icon: string, on: boolean) => {
    const b = headButton(label, `${icon}<span>${label}</span>`, () => {
      if (!on) view.dispatch({ effects: toggleSource.of(from) });
    });
    b.className = 'pg-mode-opt';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(on));
    return b;
  };
  wrap.append(opt('Preview', EYE, !source), opt('Source', CODE, source));
  return wrap;
}

/** Text shown in the HTML frame: a policy that loads nothing, then the user's HTML. */
function frameDoc(code: string) {
  const policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>html,body{margin:0;padding:8px;font:14px system-ui,sans-serif;color:#222;background:#fff}</style></head><body>${code}</body></html>`;
}

export class FencePreviewWidget extends WidgetType {
  private observer: ResizeObserver | null = null;
  constructor(readonly f: Fence) {
    super();
  }
  eq(o: FencePreviewWidget) {
    return o.f.code === this.f.code && o.f.info === this.f.info && o.f.from === this.f.from;
  }
  toDOM(view: EditorView) {
    const f = this.f;
    const el = document.createElement('div');
    el.className = 'pg-fence pg-block';
    el.dataset.kind = f.kind;
    el.appendChild(header(f.info, () => f.code, modeSwitch(view, f.from, false)));
    const stage = document.createElement('div');
    stage.className = 'pg-fence-stage';
    const frame = document.createElement('div');
    frame.className = 'pg-fence-box';
    // An SVG with only a viewBox has no size of its own: it fills the row until resized.
    const sized = f.kind === 'svg' && /<svg\b[^>]*\swidth\s*=/i.test(f.code);
    if (f.width) frame.style.width = `${f.width}px`;
    else if (f.kind === 'svg' && !sized) frame.style.width = '100%';
    if (f.kind === 'svg') {
      const img = document.createElement('img');
      img.alt = 'SVG preview';
      img.draggable = false;
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(f.code)}`;
      img.onerror = () => {
        frame.textContent = f.code.trim() ? 'This SVG does not draw. Switch to Source to fix it.' : 'Empty SVG.';
        frame.classList.add('pg-fence-error');
      };
      frame.appendChild(img);
    } else {
      const iframe = document.createElement('iframe');
      // allow-same-origin lets the app read the height; with no allow-scripts nothing runs.
      iframe.setAttribute('sandbox', 'allow-same-origin');
      iframe.setAttribute('referrerpolicy', 'no-referrer');
      iframe.title = 'HTML preview';
      iframe.srcdoc = frameDoc(f.code);
      const fit = () => {
        const d = iframe.contentDocument?.documentElement;
        // + the frame's 2 px border (the box sizes include it).
        if (d) iframe.style.height = `${Math.min(Math.max(d.scrollHeight, 40), 2000) + 2}px`;
        view.requestMeasure();
      };
      iframe.addEventListener('load', () => {
        fit();
        const body = iframe.contentDocument?.body;
        if (body) {
          this.observer = new ResizeObserver(fit);
          this.observer.observe(body);
        }
      });
      frame.appendChild(iframe);
    }
    stage.appendChild(frame);
    el.appendChild(stage);
    // Drag the corner to set `width=N` in the info string.
    resizable(frame, frame, view, (w) => {
      const line = view.state.doc.lineAt(Math.min(f.from, view.state.doc.length));
      const info = /\bwidth=\d+/.test(line.text) ? line.text.replace(/\bwidth=\d+/, `width=${w}`) : `${line.text.trimEnd()} width=${w}`;
      view.dispatch({ changes: { from: line.from, to: line.to, insert: info } });
    });
    // A click on the drawing opens the source for editing, like a callout.
    stage.addEventListener('mousedown', (e) => {
      if (!view.state.facet(EditorView.editable) || (e.target as HTMLElement).closest('.pg-grip')) return;
      e.preventDefault();
      const next = view.state.doc.lineAt(Math.min(f.from, view.state.doc.length)).to + 1;
      view.dispatch({ selection: { anchor: Math.min(next, view.state.doc.length) } });
      view.focus();
    });
    return el;
  }
  destroy() {
    this.observer?.disconnect();
  }
  get estimatedHeight() {
    return 200;
  }
  ignoreEvent() {
    return true;
  }
}
