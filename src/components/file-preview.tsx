// One preview for any attachment, in the file drawer and the full viewer: images, PDF pages,
// video and audio, and text of every kind (plain, JSON pretty-printed, CSV as a table, Markdown
// drawn, code and markup as source). Bytes come from memory, decrypted by the app; HTML and
// SVG source never runs. Anything else gets a card with "Save a copy…".
import { Download, File } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { renderInner } from '@/components/editor/markdoc';
import { Button } from '@/components/ui';
import { api, assetUrl, type AssetInfo } from '@/lib/api';
import { cn } from '@/lib/utils';

const PdfPages = lazy(() => import('@/components/pdf/pdf-pages').then((m) => ({ default: m.PdfPages })));

/** Text past this is cut, with a note: a preview, not an editor. */
const MAX_TEXT = 2 * 1024 * 1024;
const MAX_ROWS = 500;

const TEXT_EXT = new Set(
  'txt text log md markdown json jsonc json5 ndjson csv tsv yaml yml toml ini cfg conf xml html htm css scss less js mjs cjs jsx ts tsx py rb go rs java kt swift c h cc cpp hpp cs php sh bash zsh ps1 bat sql graphql gql lua r dart vue svelte tex rst org env gitignore dockerfile makefile srt vtt diff patch'.split(' '),
);
const TEXT_MIME = /^(text\/|application\/(json|ld\+json|xml|x-yaml|yaml|toml|javascript|x-sh|x-httpd-php|sql|graphql))/;

export type PreviewKind = 'image' | 'pdf' | 'video' | 'audio' | 'json' | 'csv' | 'markdown' | 'text' | 'none';

function ext(name: string) {
  const base = name.toLowerCase().split(/[\\/]/).pop() ?? '';
  return base.includes('.') ? base.slice(base.lastIndexOf('.') + 1) : base;
}

export function previewKind(a: { name: string; mime: string }): PreviewKind {
  const e = ext(a.name);
  if (a.mime.startsWith('image/')) return 'image';
  if (a.mime === 'application/pdf' || e === 'pdf') return 'pdf';
  if (a.mime.startsWith('video/')) return 'video';
  if (a.mime.startsWith('audio/')) return 'audio';
  if (e === 'json' || e === 'jsonc' || e === 'json5' || a.mime.includes('json')) return 'json';
  if (e === 'csv' || e === 'tsv' || a.mime === 'text/csv' || a.mime === 'text/tab-separated-values') return 'csv';
  if (e === 'md' || e === 'markdown' || a.mime === 'text/markdown') return 'markdown';
  if (TEXT_EXT.has(e) || TEXT_MIME.test(a.mime)) return 'text';
  return 'none';
}

/** The file as text, or null when it looks binary (NUL bytes or many invalid characters). */
function decode(bytes: ArrayBuffer): { text: string; cut: boolean } | null {
  const view = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, MAX_TEXT));
  const head = view.subarray(0, 8192);
  if (head.includes(0)) return null;
  const text = new TextDecoder('utf-8').decode(view);
  const bad = (text.slice(0, 8192).match(/�/g) ?? []).length;
  if (bad > 16) return null;
  return { text, cut: bytes.byteLength > MAX_TEXT };
}

/** RFC 4180-ish: quoted fields, doubled quotes, newlines inside quotes. */
function parseCsv(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length && rows.length <= MAX_ROWS; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') (cell += '"', i++);
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === sep) (row.push(cell), (cell = ''));
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) (row.push(cell), rows.push(row));
  return rows;
}

function TextPreview({ asset, kind, big }: { asset: AssetInfo; kind: 'json' | 'csv' | 'markdown' | 'text'; big?: boolean }) {
  const [state, setState] = useState<{ text: string; cut: boolean } | null | 'binary' | 'error'>(null);
  useEffect(() => {
    let live = true;
    setState(null);
    void api.assetBytes(asset.id).then(
      (b) => live && setState(decode(b) ?? 'binary'),
      () => live && setState('error'),
    );
    return () => {
      live = false;
    };
  }, [asset.id]);

  const shown = useMemo(() => {
    if (!state || typeof state === 'string') return null;
    if (kind === 'json') {
      try {
        return { kind: 'code' as const, text: JSON.stringify(JSON.parse(state.text), null, 2) };
      } catch {
        return { kind: 'code' as const, text: state.text };
      }
    }
    if (kind === 'csv') return { kind: 'table' as const, rows: parseCsv(state.text, ext(asset.name) === 'tsv' ? '\t' : state.text.split('\n', 1)[0]!.includes(';') && !state.text.split('\n', 1)[0]!.includes(',') ? ';' : ',') };
    if (kind === 'markdown') return { kind: 'html' as const, html: renderInner(state.text) };
    return { kind: 'code' as const, text: state.text };
  }, [state, kind, asset.name]);

  if (state === null) return <p className="py-8 text-center text-[13px] text-faint">Loading…</p>;
  if (state === 'error') return <p className="py-8 text-center text-[13px] text-muted-foreground">This file cannot be read.</p>;
  if (state === 'binary') return <NoPreview asset={asset} why="This file is not text." />;
  const note = state.cut && <p className="mt-2 text-center text-[12px] text-faint">Showing the first 2 MB. Save a copy to see all of it.</p>;
  if (shown?.kind === 'table') {
    const [head, ...rows] = shown.rows;
    return (
      <div className={cn('overflow-auto rounded-md border border-border bg-card', big && 'max-h-[60vh]')}>
        <table className="w-max min-w-full border-collapse text-[12.5px]">
          {head && (
            <thead className="sticky top-0 bg-muted">
              <tr>
                {head.map((h, i) => (
                  <th key={i} className="border-b border-border px-2 py-1.5 text-left font-medium text-muted-foreground [&:not(:first-child)]:border-l">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="even:bg-muted/30">
                {r.map((c, j) => (
                  <td key={j} className="max-w-[24em] border-t border-border px-2 py-1 align-top [&:not(:first-child)]:border-l">
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {shown.rows.length > MAX_ROWS && <p className="p-2 text-center text-[12px] text-faint">Showing the first {MAX_ROWS} rows.</p>}
      </div>
    );
  }
  if (shown?.kind === 'html')
    return (
      <>
        <div className="page-prose rounded-md border border-border bg-background px-5 py-4" dangerouslySetInnerHTML={{ __html: shown.html }} />
        {note}
      </>
    );
  // A final newline ends the last line; it does not start an empty one.
  const lines = (shown?.text ?? '').replace(/\r?\n$/, '').split(/\r?\n/);
  return (
    <>
      <pre className={cn('overflow-auto rounded-md border border-border bg-card py-2 font-mono text-[12px] leading-[1.55]', big && 'max-h-[60vh]')}>
        <code className="grid grid-cols-[auto_1fr]">
          {lines.map((l, i) => (
            <span key={i} className="contents">
              <span className="select-none pl-2 pr-3 text-right text-faint tabular-nums">{i + 1}</span>
              <span className="whitespace-pre-wrap break-words pr-3">{l || ' '}</span>
            </span>
          ))}
        </code>
      </pre>
      {note}
    </>
  );
}

function NoPreview({ asset, why, onSave }: { asset: AssetInfo; why?: string; onSave?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 py-12 text-center text-[13px] text-muted-foreground">
      <File className="size-8 text-faint" strokeWidth={1.5} />
      {why ?? `No preview for ${asset.mime || 'this kind of file'}.`}
      {onSave && (
        <Button size="sm" onClick={onSave}>
          <Download /> Save a copy…
        </Button>
      )}
    </div>
  );
}

/** `big`: the full viewer (taller limits). `root`: the scroll box, so PDF pages draw on scroll. */
export function FilePreview({ asset, root, big, onSave }: { asset: AssetInfo; root?: HTMLElement | null; big?: boolean; onSave?: () => void }) {
  const kind = previewKind(asset);
  switch (kind) {
    case 'image':
      return <img src={assetUrl(asset.id)} alt={asset.name} className={cn('mx-auto max-w-full rounded-sm object-contain shadow-sm', big && 'max-h-[60vh]')} />;
    case 'pdf':
      return (
        <Suspense fallback={<p className="py-8 text-center text-[13px] text-faint">Loading…</p>}>
          <PdfPages assetId={asset.id} root={root ?? null} />
        </Suspense>
      );
    case 'video':
      return <video src={assetUrl(asset.id)} controls preload="metadata" className={cn('mx-auto w-full rounded-md bg-black', big && 'max-h-[60vh]')} />;
    case 'audio':
      return (
        <div className="py-8">
          <audio src={assetUrl(asset.id)} controls preload="metadata" className="w-full" />
        </div>
      );
    case 'none':
      return <NoPreview asset={asset} onSave={onSave} />;
    default:
      return <TextPreview asset={asset} kind={kind} big={big} />;
  }
}
