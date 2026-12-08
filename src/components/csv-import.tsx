// Import a CSV file: as a new database (pick the name column and each column's type) or into an
// existing database (map each CSV column to a column, the row name, or skip). A preview of the
// first rows shows what will come in.
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { FileSpreadsheet, Upload } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { KIND_ICON, KIND_LABEL } from '@/components/props';
import { Button, Dialog, Field, Input, Select } from '@/components/ui';
import { api, type CsvPreview, type Page, type PropKind } from '@/lib/api';
import { useApp } from '@/lib/store';
import { useToast } from '@/lib/toast';
import { cn, message } from '@/lib/utils';

const KINDS: PropKind[] = ['text', 'number', 'select', 'multi_select', 'status', 'date', 'checkbox', 'person', 'url'];

export async function pickCsv(): Promise<string | null> {
  const p = await openDialog({ title: 'Import a CSV file', filters: [{ name: 'CSV', extensions: ['csv', 'tsv', 'txt'] }] });
  return typeof p === 'string' ? p : null;
}

const fileTitle = (path: string) =>
  path
    .split(/[\\/]/)
    .pop()!
    .replace(/\.(csv|tsv|txt)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim() || 'Imported';

export type CsvTarget = { kind: 'new'; parent: string | null; onDone(id: string): void } | { kind: 'into'; db: Page; onDone(): void };

export function CsvImportDialog({ path, target, onClose }: { path: string | null; target: CsvTarget; onClose(): void }) {
  const { refresh } = useApp();
  const toast = useToast();
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [nameCol, setNameCol] = useState(0);
  const [kinds, setKinds] = useState<PropKind[]>([]);
  const [mapping, setMapping] = useState<(string | null)[]>([]);

  useEffect(() => {
    if (!path) return;
    setPreview(null);
    setError('');
    setBusy(false);
    setTitle(fileTitle(path));
    api.csvPreview(path).then(
      (p) => {
        setPreview(p);
        setKinds(p.kinds);
        // The first text column is the natural row name.
        const name = Math.max(0, p.kinds.findIndex((k) => k === 'text'));
        setNameCol(name);
        if (target.kind === 'into') {
          const used = new Set<string>();
          setMapping(
            p.headers.map((h, i) => {
              const col = target.db.schema.find((c) => c.name.trim().toLowerCase() === h.trim().toLowerCase() && !used.has(c.id));
              if (col) return (used.add(col.id), col.id);
              if (!used.has('title') && (/^(name|title)$/i.test(h) || i === name)) return (used.add('title'), 'title');
              return null;
            }),
          );
        }
      },
      (e) => setError(message(e)),
    );
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async () => {
    if (!path || !preview) return;
    setBusy(true);
    try {
      if (target.kind === 'new') {
        const r = await api.csvImportNew(path, target.parent, title, nameCol, kinds);
        toast(`Imported ${r.rows.toLocaleString()} rows`);
        refresh();
        target.onDone(r.id);
      } else {
        const r = await api.csvImportInto(path, target.db.id, mapping);
        toast(`Added ${r.rows.toLocaleString()} rows to ${target.db.title || 'the database'}`);
        refresh();
        target.onDone();
      }
      onClose();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  const shownCols = useMemo(() => (preview ? preview.headers.map((_, i) => i) : []), [preview]);
  const mapped = mapping.filter(Boolean).length;

  return (
    <Dialog open={!!path} onOpenChange={(o) => !o && onClose()} title={target.kind === 'new' ? 'Import CSV as a database' : `Import CSV into ${target.db.title || 'this database'}`} description={path ? path.split(/[\\/]/).pop() : undefined} width={760}>
      {error && <div className="mb-3 rounded-md bg-red-soft p-2 text-[12.5px] text-red">{error}</div>}
      {!preview ? (
        !error && <div className="flex h-40 items-center justify-center text-[13px] text-faint">Reading the file…</div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
            <FileSpreadsheet className="size-4 text-green" />
            {preview.total.toLocaleString()} rows · {preview.headers.length} columns · separated by “{preview.delimiter}”
          </div>
          {target.kind === 'new' && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Database name">
                <Input value={title} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <Field label="Row name column" hint="Shown as each row's title.">
                <Select value={String(nameCol)} onChange={(e) => setNameCol(Number(e.target.value))}>
                  {preview.headers.map((h, i) => (
                    <option key={i} value={String(i)}>
                      {h}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}
          <div className="max-h-[46vh] overflow-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-[12.5px]">
              <thead className="sticky top-0 z-10 bg-muted">
                <tr>
                  {shownCols.map((i) => (
                    <th key={i} className="min-w-36 border-b border-border p-1.5 text-left align-top font-medium [&:not(:first-child)]:border-l">
                      <div className="mb-1 truncate px-0.5 text-foreground" title={preview.headers[i]}>
                        {preview.headers[i]}
                      </div>
                      {target.kind === 'new' ? (
                        i === nameCol ? (
                          <div className="flex h-7 items-center px-1 text-[12px] text-signal">Row name</div>
                        ) : (
                          <Select aria-label={`Type of ${preview.headers[i]}`} className="h-7" value={kinds[i] ?? 'text'} onChange={(e) => setKinds(kinds.map((k, j) => (j === i ? (e.target.value as PropKind) : k)))}>
                            {KINDS.map((k) => (
                              <option key={k} value={k}>
                                {KIND_LABEL[k]}
                              </option>
                            ))}
                          </Select>
                        )
                      ) : (
                        <Select aria-label={`Column for ${preview.headers[i]}`} className="h-7" value={mapping[i] ?? ''} onChange={(e) => setMapping(mapping.map((m, j) => (j === i ? e.target.value || null : m === e.target.value && e.target.value ? null : m)))}>
                          <option value="">Skip</option>
                          <option value="title">Row name</option>
                          {target.db.schema.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({KIND_LABEL[c.kind]})
                            </option>
                          ))}
                        </Select>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.sample.map((r, ri) => (
                  <tr key={ri}>
                    {shownCols.map((i) => {
                      const skipped = target.kind === 'into' && !mapping[i];
                      return (
                        <td key={i} className={cn('max-w-56 truncate border-t border-border px-2 py-1 [&:not(:first-child)]:border-l', skipped && 'text-faint line-through', target.kind === 'new' && i === nameCol && 'font-medium')} title={r[i]}>
                          {r[i]}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.total > preview.sample.length && <p className="text-[11.5px] text-faint">Showing the first {preview.sample.length} rows.</p>}
          {target.kind === 'new' && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-faint">
              Types were guessed from the values:
              {preview.kinds.map((k, i) => {
                const I = KIND_ICON[k];
                return i === nameCol ? null : (
                  <span key={i} className="inline-flex items-center gap-1">
                    <I className="size-3" /> {preview.headers[i]}
                  </span>
                );
              })}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button size="md" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" size="md" disabled={busy || (target.kind === 'into' && !mapped)} onClick={() => void run()}>
              <Upload /> {busy ? 'Importing…' : `Import ${preview.total.toLocaleString()} rows`}
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}
