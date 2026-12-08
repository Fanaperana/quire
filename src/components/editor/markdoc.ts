// Markdoc blocks (`{% callout %}`) rendered to HTML for the editor's block widgets.
// Text is escaped by Markdoc; only http(s) and mailto links keep their href.
import Markdoc, { Tag, type Config, type Node, type RenderableTreeNode } from '@markdoc/markdoc';

const config: Config = {
  tags: {
    callout: {
      render: 'callout',
      attributes: { type: { type: String, default: 'note' }, title: { type: String } },
    },
  },
  nodes: {
    link: {
      attributes: { href: { type: String } },
      transform(node: Node, cfg: Config) {
        const href = String(node.attributes.href ?? '');
        const safe = /^(https?:|mailto:)/i.test(href);
        return new Tag(safe ? 'a' : 'span', safe ? { href, target: '_blank', rel: 'noreferrer noopener' } : {}, node.transformChildren(cfg));
      },
    },
  },
};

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

export function renderInner(source: string): string {
  const tree = Markdoc.transform(Markdoc.parse(source), config) as RenderableTreeNode;
  return Markdoc.renderers.html(tree);
}
