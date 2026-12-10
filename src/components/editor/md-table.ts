// Markdown (GFM) tables: find them in a page, read them into cells, and write cells back.

export interface TableBlock {
  from: number;
  to: number;
  text: string;
}

const ROW = /^\s*\|.*\|\s*$/;
const SEP = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/** Tables outside code fences: a header row, a `| --- |` row, then body rows. */
export function findTables(doc: string): TableBlock[] {
  const lines = doc.split('\n');
  const out: TableBlock[] = [];
  const starts: number[] = [];
  let pos = 0;
  for (const l of lines) {
    starts.push(pos);
    pos += l.length + 1;
  }
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.trimStart().startsWith('```')) fence = !fence;
    if (fence) continue;
    if (ROW.test(l) && SEP.test(lines[i + 1] ?? '')) {
      let j = i + 2;
      while (j < lines.length && ROW.test(lines[j]!)) j++;
      const from = starts[i]!;
      const to = starts[j - 1]! + lines[j - 1]!.length;
      out.push({ from, to, text: doc.slice(from, to) });
      i = j - 1;
    }
  }
  return out;
}

/** Split one table row into cells (`\|` stays a literal pipe). */
function cells(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!;
    if (c === '\\' && inner[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (c === '|') {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  out.push(cur.trim());
  // `<br>` is a line break inside a cell (Markdown tables keep each row on one line).
  return out.map((c) => c.replace(/<br\s*\/?>/gi, '\n'));
}

export interface Grid {
  header: string[];
  rows: string[][];
}

export function parseTable(text: string): Grid {
  const lines = text.split('\n').filter((l) => l.trim());
  const header = cells(lines[0] ?? '| |');
  const rows = lines.slice(2).map(cells);
  const n = Math.max(header.length, ...rows.map((r) => r.length), 1);
  const pad = (r: string[]) => [...r, ...Array(Math.max(0, n - r.length)).fill('')].slice(0, n);
  return { header: pad(header), rows: rows.map(pad) };
}

const esc = (s: string) => s.replace(/\r?\n/g, '<br>').replace(/\|/g, '\\|');

export function writeTable(g: Grid): string {
  const n = Math.max(g.header.length, 1);
  const line = (r: string[]) => `| ${Array.from({ length: n }, (_, i) => esc(r[i] ?? '')).join(' | ')} |`;
  return [line(g.header), `| ${Array(n).fill('---').join(' | ')} |`, ...g.rows.map(line)].join('\n');
}
