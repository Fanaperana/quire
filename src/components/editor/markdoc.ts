// Markdoc blocks (`{% callout %}`, `{% grid %}`) and table cells rendered to HTML for the editor's
// block widgets. Text is escaped by Markdoc; only http(s) and mailto links keep their href. Page
// and file links become chips; vault images load from memory; web images wait for a click.
import Markdoc, { Tag, type Config, type Node, type RenderableTreeNode } from '@markdoc/markdoc';
import { assetUrl } from '@/lib/api';
import { LINK_RE } from './links';

const chip = (kind: string, id: string, label: string) => new Tag('span', { class: 'pg-chip', 'data-kind': kind === 'title' ? 'page' : kind, 'data-link': kind, 'data-id': id }, [label || 'Untitled']);

const config: Config = {
  tags: {
    callout: {
      render: 'div',
      attributes: { type: { type: String, default: 'note' }, title: { type: String } },
      transform(node: Node, cfg: Config) {
        return new Tag('div', { class: 'pg-callout-inner', 'data-type': String(node.attributes.type ?? 'note') }, node.transformChildren(cfg));
      },
    },
  },
  nodes: {
    link: {
      attributes: { href: { type: String } },
      transform(node: Node, cfg: Config) {
        const href = String(node.attributes.href ?? '');
        const kids = node.transformChildren(cfg);
        // `[[…]]` links, rewritten to `quire-<kind>:` before parsing.
        const own = /^quire-(page|file|title):(.*)$/.exec(href);
        if (own) return chip(own[1]!, decodeURIComponent(own[2]!), kids.map((k) => (typeof k === 'string' ? k : '')).join(''));
        const safe = /^(https?:|mailto:)/i.test(href);
        return new Tag(safe ? 'a' : 'span', safe ? { href, class: 'pg-link', 'data-href': href, title: href } : {}, kids);
      },
    },
    image: {
      attributes: { src: { type: String }, alt: { type: String } },
      transform(node: Node) {
        return imageTag(String(node.attributes.src ?? ''), String(node.attributes.alt ?? ''));
      },
    },
  },
};

/** `alt|300` → alt text and a width in pixels. */
export function splitAlt(raw: string): { alt: string; width: number | null } {
  const m = /^(.*?)\|\s*(\d{1,4})\s*$/.exec(raw);
  return m ? { alt: m[1]!, width: Number(m[2]) } : { alt: raw, width: null };
}

function imageTag(src: string, rawAlt: string) {
  const { alt, width } = splitAlt(rawAlt);
  const style = width ? `width:${width}px` : undefined;
  const asset = /^asset:([a-z0-9]+)$/.exec(src);
  if (asset) return new Tag('img', { class: 'pg-img', src: assetUrl(asset[1]!), alt, style });
  if (/^data:image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)[;,]/i.test(src)) return new Tag('img', { class: 'pg-img', src, alt, style });
  if (/^https?:/i.test(src)) return new Tag('span', { class: 'pg-remote', 'data-src': src, 'data-alt': alt, 'data-width': width ? String(width) : undefined }, []);
  return new Tag('span', { class: 'pg-img-missing' }, [`Image not found: ${alt || src}`]);
}

export const CALLOUT_TYPES = ['note', 'tip', 'warning', 'danger'] as const;

/** `{% callout ... %}` through `{% /callout %}`: start offset, end offset, attributes, inner text. */
export interface BlockMatch {
  from: number;
  to: number;
  type: string;
  title: string;
  inner: string;
}

const OPEN_RE = /^\{%\s*callout\b([^%]*)%\}\s*$/;
const CLOSE_RE = /^\{%\s*\/callout\s*%\}\s*$/;
const ATTR_RE = /(\w+)="([^"]*)"/g;

export function findBlocks(doc: string): BlockMatch[] {
  const out: BlockMatch[] = [];
  const lines = doc.split('\n');
  let pos = 0;
  let open: { from: number; attrs: string; innerFrom: number } | null = null;
  for (const line of lines) {
    const end = pos + line.length;
    if (!open) {
      const m = OPEN_RE.exec(line);
      if (m) open = { from: pos, attrs: m[1] ?? '', innerFrom: end + 1 };
    } else if (CLOSE_RE.test(line)) {
      const attrs = Object.fromEntries([...open.attrs.matchAll(ATTR_RE)].map((a) => [a[1], a[2]]));
      out.push({ from: open.from, to: end, type: attrs.type ?? 'note', title: attrs.title ?? '', inner: doc.slice(open.innerFrom, Math.max(open.innerFrom, pos - 1)) });
      open = null;
    }
    pos = end + 1;
  }
  return out;
}

/** `{% grid %}` … `{% /grid %}` with `{% column %}` … `{% /column %}` blocks inside. */
export interface GridMatch {
  from: number;
  to: number;
  columns: string[];
}

const GRID_OPEN = /^\{%\s*grid\b[^%]*%\}\s*$/;
const GRID_CLOSE = /^\{%\s*\/grid\s*%\}\s*$/;
const COL_OPEN = /^\{%\s*column\b[^%]*%\}\s*$/;
const COL_CLOSE = /^\{%\s*\/column\s*%\}\s*$/;

export function findGrids(doc: string): GridMatch[] {
  const out: GridMatch[] = [];
  let pos = 0;
  let grid: { from: number; columns: string[] } | null = null;
  let col: string[] | null = null;
  for (const line of doc.split('\n')) {
    const end = pos + line.length;
    if (!grid) {
      if (GRID_OPEN.test(line)) grid = { from: pos, columns: [] };
    } else if (col) {
      if (COL_CLOSE.test(line)) {
        grid.columns.push(col.join('\n'));
        col = null;
      } else col.push(line);
    } else if (COL_OPEN.test(line)) col = [];
    else if (GRID_CLOSE.test(line)) {
      out.push({ from: grid.from, to: end, columns: grid.columns });
      grid = null;
    }
    pos = end + 1;
  }
  return out;
}

const DB_RE = /^\{%\s*database\s+id="([a-z0-9]+)"\s*\/%\}\s*$/;

/** `{% database id="…" /%}` lines: an inline database. */
export function findDatabases(doc: string): { from: number; to: number; id: string }[] {
  const out: { from: number; to: number; id: string }[] = [];
  let pos = 0;
  for (const line of doc.split('\n')) {
    const m = DB_RE.exec(line);
    if (m) out.push({ from: pos, to: pos + line.length, id: m[1]! });
    pos += line.length + 1;
  }
  return out;
}

/** `[[page:id|label]]` and friends become `[label](quire-page:id)` so Markdoc keeps them as links. */
function ownLinks(source: string) {
  return source.replace(LINK_RE, (_m, kind: string | undefined, id: string | undefined, label: string | undefined, title: string | undefined) => {
    const k = kind ?? 'title';
    const key = encodeURIComponent((id ?? title ?? '').trim());
    const text = (label ?? title ?? '').replace(/[[\]]/g, '').trim() || (k === 'file' ? 'File' : 'Untitled');
    return `[${text}](quire-${k}:${key})`;
  });
}

/** Marks Markdoc does not know, drawn after it has escaped the text: `<u>underline</u>`,
 * `==highlight==`, and dates kept on one line. Only text between tags changes, never code, tag
 * attributes (an image's data: URL can hold `==`) or text that spans a tag. */
export function inlineExtras(html: string): string {
  return html
    .split(/(<code[\s\S]*?<\/code>|<pre[\s\S]*?<\/pre>|<[^>]*>)/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(/&lt;u&gt;(.+?)&lt;\/u&gt;/g, '<u class="pg-u">$1</u>')
            .replace(/(^|[^=\\])==(?=[^\s=])(.+?)(?<=[^\s=])==(?!=)/g, '$1<mark class="pg-hl">$2</mark>')
            .replace(/\b(\d{4}-\d{2}-\d{2})\b/g, '<span class="pg-nowrap">$1</span>'),
    )
    .join('');
}

export function renderInner(source: string): string {
  const tree = Markdoc.transform(Markdoc.parse(ownLinks(source)), config) as RenderableTreeNode;
  return inlineExtras(Markdoc.renderers.html(tree));
}

/** One table cell: inline Markdown, with `<br>` as a line break (so a cell can hold a list). */
export function renderCell(text: string): string {
  const html = renderInner(text.replace(/<br\s*\/?>/gi, '\n'));
  // A single paragraph needs no <p> margins.
  const one = /^<article><p>([\s\S]*)<\/p><\/article>$/.exec(html.trim());
  return one && !one[1]!.includes('<p>') ? one[1]! : html;
}
