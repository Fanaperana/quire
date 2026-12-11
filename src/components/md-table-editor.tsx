// A Markdown table drawn as an editable grid (like Notion's simple table): type in cells, add or
// remove rows and columns, or turn it into a database for typed columns. Edits are written back
// to the page's Markdown as you type (debounced); the editor keeps the same grid, so focus stays.
import { ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Database, MoreHorizontal, Plus, Trash2 } from 'lucide-react';
import { ActionContextMenu, type MenuAction } from '@/components/action-menu';
import { DropdownMenu } from 'radix-ui';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { parseTable, writeTable, type Grid } from '@/components/editor/md-table';
import { blockHooks } from '@/components/editor/blocks';
import type { LinkKind } from '@/components/editor/links';
import { renderCell } from '@/components/editor/markdoc';
import { Button } from '@/components/ui';
import { api } from '@/lib/api';
import { useApp } from '@/lib/store';
import { useConfirm } from '@/lib/confirm';
import { useToast } from '@/lib/toast';
import { cn, message } from '@/lib/utils';

const item = 'flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-hover [&_svg]:size-4 [&_svg]:text-muted-foreground';
const panel = 'z-50 w-48 rounded-lg border border-border bg-popover p-1 text-[13px] shadow-lg animate-in fade-in';

export function TableEditor({ text, replace, pageId }: { text: string; replace(text: string | null): void; pageId: string }) {
  const { refresh } = useApp();
  const toast = useToast();
  const [g, setG] = useState<Grid>(() => parseTable(text));
  const timer = useRef<number | null>(null);
  const pending = useRef<Grid | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const n = g.header.length;

  const flush = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    if (next) replace(writeTable(next));
  };
  /** Cell typing is written ~300 ms after the last key (the page then saves on its own tick);
   * adding or removing rows and columns is written at once. */
  const change = (next: Grid, now = false) => {
    setG(next);
    pending.current = next;
    if (now) return flush();
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 300);
  };
  // Write anything still waiting when the grid goes away (page switch, lock).
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps
  // A change from outside the grid (undo, an agent, a sync) replaces what it shows, unless the
  // user has edits waiting to be written.
  useEffect(() => {
    if (!pending.current && text !== writeTable(g)) setG(parseTable(text));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const setCell = (r: number, c: number, v: string) => change(r < 0 ? { ...g, header: g.header.map((x, i) => (i === c ? v : x)) } : { ...g, rows: g.rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) });
  const addRow = (at = g.rows.length) => change({ ...g, rows: [...g.rows.slice(0, at), Array(n).fill(''), ...g.rows.slice(at)] }, true);
  const confirm = useConfirm();
  // Ctrl+Z in the page undoes these too; the confirm is for a misclick.
  const delRow = async (r: number) => {
    if (await confirm({ title: 'Delete this row?', body: 'The row and its cells go away. Ctrl+Z in the page brings it back.', action: 'Delete row' })) change({ ...g, rows: g.rows.filter((_, i) => i !== r) }, true);
  };
  const delTable = async () => {
    if (await confirm({ title: 'Delete this table?', body: 'The whole table goes away. Ctrl+Z in the page brings it back.', action: 'Delete table' })) replace(null);
  };
  const addCol = (at = n) => change({ header: [...g.header.slice(0, at), `Column ${n + 1}`, ...g.header.slice(at)], rows: g.rows.map((row) => [...row.slice(0, at), '', ...row.slice(at)]) }, true);
  const delCol = async (c: number) => {
    if (n <= 1) return delTable();
    if (!(await confirm({ title: `Delete the column "${g.header[c] ?? ''}"?`, body: 'The column and its cells go away. Ctrl+Z in the page brings it back.', action: 'Delete column' }))) return;
    change({ header: g.header.filter((_, i) => i !== c), rows: g.rows.map((row) => row.filter((_, i) => i !== c)) }, true);
  };

  /** Right-click on a cell: row actions (body cells) and column actions. */
  const cellActions = (r: number, c: number): MenuAction[] => [
    ...(r >= 0
      ? [
          { label: 'Insert row above', icon: ArrowUpToLine, run: () => addRow(r) },
          { label: 'Insert row below', icon: ArrowDownToLine, run: () => addRow(r + 1) },
        ]
      : []),
    { label: 'Insert column left', icon: ArrowLeftToLine, section: r >= 0, run: () => addCol(c) },
    { label: 'Insert column right', icon: ArrowRightToLine, run: () => addCol(c + 1) },
    ...(r >= 0 ? [{ label: 'Delete row', icon: Trash2, danger: true, run: () => void delRow(r) }] : []),
    { label: 'Delete column', icon: Trash2, danger: r < 0, run: () => void delCol(c) },
  ];

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>, r: number, c: number) => {
    e.stopPropagation();
    // Shift+Enter is a line break inside the cell; arrows move between rows only in one-line cells.
    if (e.key === 'Enter' && e.shiftKey) return;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.currentTarget.value.includes('\n')) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.currentTarget.blur();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (r === g.rows.length - 1) addRow();
      requestAnimationFrame(() => box.current?.querySelector<HTMLElement>(`[data-cell="${r + 1}-${c}"]`)?.focus());
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      box.current?.querySelector<HTMLElement>(`[data-cell="${r + (e.key === 'ArrowDown' ? 1 : -1)}-${c}"]`)?.focus();
    }
  };

  const toDatabase = async () => {
    try {
      const schema = g.header.slice(1).map((h, i) => ({ id: `c${i + 1}`, name: h.trim() || `Column ${i + 2}`, kind: 'text' as const, options: [] }));
      const r = await api.apply({ op: 'create_page', parent: pageId, kind: 'database', title: g.header[0]?.trim() || 'Table', schema });
      const id = r?.id;
      if (!id) return;
      for (const row of g.rows.filter((r) => r.some((c) => c.trim()))) {
        const props = Object.fromEntries(schema.map((s, i) => [s.id, row[i + 1]?.trim() || null]));
        await api.apply({ op: 'create_page', parent: id, title: row[0] ?? '', props });
      }
      await api.apply({ op: 'update_page', id, patch: { view: { layout: 'table' } } });
      replace(`{% database id="${id}" /%}`);
      refresh();
      toast('Turned into a database: change a column’s type from its header');
    } catch (e) {
      toast(message(e), 'error');
    }
  };

  return (
    <div
      ref={box}
      className="group/table relative my-1"
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget as Node | null)) flush();
      }}
    >
      {/* Floats above the table's top edge on hover, so it takes no space in the page. */}
      <div className="pointer-events-none absolute -top-7 right-7 z-10 flex h-7 items-center justify-end gap-1 opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100 group-hover/table:pointer-events-auto group-hover/table:opacity-100">
        <Button variant="ghost" size="sm" className="h-6" onClick={() => void toDatabase()}>
          <Database /> Turn into database
        </Button>
        <Button variant="ghost" size="sm" className="h-6 text-red hover:bg-red-soft" onClick={() => void delTable()} aria-label="Delete table">
          <Trash2 />
        </Button>
      </div>
      <div className="flex">
        <div className="min-w-0 flex-1 overflow-x-auto rounded-lg border border-border">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-muted/60">
                {g.header.map((h, c) => (
                  <ActionContextMenu key={c} actions={cellActions(-1, c)}>
                  <th className="group/th relative border-b border-border p-0 text-left font-medium [&:not(:first-child)]:border-l">
                    <Cell label={`Header ${c + 1}`} at={`-1-${c}`} value={h} onChange={(v) => setCell(-1, c, v)} onKey={(e) => onKey(e, -1, c)} className="font-medium text-muted-foreground" />
                    <DropdownMenu.Root>
                      <DropdownMenu.Trigger aria-label={`Column ${c + 1} actions`} className="absolute right-1 top-1.5 flex size-5 items-center justify-center rounded text-faint opacity-0 outline-none hover:bg-hover hover:text-foreground group-hover/th:opacity-100 data-[state=open]:opacity-100">
                        <MoreHorizontal className="size-3.5" />
                      </DropdownMenu.Trigger>
                      <DropdownMenu.Portal>
                        <DropdownMenu.Content align="end" sideOffset={4} className={panel}>
                          <DropdownMenu.Item className={item} onSelect={() => addCol(c)}>
                            <Plus /> Insert column left
                          </DropdownMenu.Item>
                          <DropdownMenu.Item className={item} onSelect={() => addCol(c + 1)}>
                            <Plus /> Insert column right
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator className="my-1 h-px bg-border" />
                          <DropdownMenu.Item className={cn(item, 'text-red [&_svg]:text-red')} onSelect={() => delCol(c)}>
                            <Trash2 /> Delete column
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Portal>
                    </DropdownMenu.Root>
                  </th>
                  </ActionContextMenu>
                ))}
              </tr>
            </thead>
            <tbody>
              {g.rows.map((row, r) => (
                <tr key={r} className="group/tr">
                  {row.map((v, c) => (
                    <ActionContextMenu key={c} actions={cellActions(r, c)}>
                    <td className="relative border-t border-border p-0 [&:not(:first-child)]:border-l">
                      <Cell label={`Row ${r + 1}, ${g.header[c] || `column ${c + 1}`}`} at={`${r}-${c}`} value={v} onChange={(x) => setCell(r, c, x)} onKey={(e) => onKey(e, r, c)} />
                      {c === n - 1 && (
                        <DropdownMenu.Root>
                          <DropdownMenu.Trigger aria-label={`Row ${r + 1} actions`} className="absolute right-1 top-1.5 flex size-5 items-center justify-center rounded text-faint opacity-0 outline-none hover:bg-hover hover:text-foreground group-hover/tr:opacity-100 data-[state=open]:opacity-100">
                            <MoreHorizontal className="size-3.5" />
                          </DropdownMenu.Trigger>
                          <DropdownMenu.Portal>
                            <DropdownMenu.Content align="end" sideOffset={4} className={panel}>
                              <DropdownMenu.Item className={item} onSelect={() => addRow(r)}>
                                <Plus /> Insert row above
                              </DropdownMenu.Item>
                              <DropdownMenu.Item className={item} onSelect={() => addRow(r + 1)}>
                                <Plus /> Insert row below
                              </DropdownMenu.Item>
                              <DropdownMenu.Separator className="my-1 h-px bg-border" />
                              <DropdownMenu.Item className={cn(item, 'text-red [&_svg]:text-red')} onSelect={() => delRow(r)}>
                                <Trash2 /> Delete row
                              </DropdownMenu.Item>
                            </DropdownMenu.Content>
                          </DropdownMenu.Portal>
                        </DropdownMenu.Root>
                      )}
                    </td>
                    </ActionContextMenu>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button aria-label="Add a column" title="Add a column" onClick={() => addCol()} className="ml-1 flex w-6 items-center justify-center rounded-md text-faint opacity-0 hover:bg-hover hover:text-foreground focus:opacity-100 group-hover/table:opacity-100">
          <Plus className="size-3.5" />
        </button>
      </div>
      <button onClick={() => addRow()} className="mt-1 flex h-6 w-full items-center justify-center gap-1 rounded-md text-[12px] text-faint opacity-0 hover:bg-hover hover:text-foreground focus:opacity-100 group-hover/table:opacity-100">
        <Plus className="size-3.5" /> Row
      </button>
    </div>
  );
}

/** A press on a page or file chip, or a web link, in a drawn cell opens it. Runs on mousedown so
 * the cell never takes focus (focus turns it into a text box). True when it opened something. */
function openCellLink(e: MouseEvent<HTMLElement>): boolean {
  const target = e.target as HTMLElement;
  const chip = target.closest<HTMLElement>('.pg-chip');
  if (chip?.dataset.id) {
    e.preventDefault();
    blockHooks.openLink(chip.dataset.link as LinkKind, chip.dataset.id, e.ctrlKey || e.metaKey);
    return true;
  }
  const a = target.closest<HTMLAnchorElement>('a[href]');
  if (a && /^(https?:|mailto:)/i.test(a.getAttribute('href') ?? '')) {
    e.preventDefault();
    void import('@tauri-apps/plugin-opener').then((m) => m.openUrl(a.href));
    return true;
  }
  return false;
}

/** Links in a drawn cell open on press; the click that follows must not start editing. */
const isLink = (t: EventTarget) => !!(t as HTMLElement).closest('.pg-chip[data-id], a[href]');

/** One cell: its Markdown drawn (bold, code, links, lists) until it gets focus, then a text box. */
function Cell({ label, at, value, onChange, onKey, className }: { label: string; at: string; value: string; onChange(v: string): void; onKey(e: KeyboardEvent<HTMLTextAreaElement>): void; className?: string }) {
  const [editing, setEditing] = useState(false);
  const html = useMemo(() => (value.trim() ? renderCell(value) : ''), [value]);
  if (editing)
    return (
      <textarea
        autoFocus
        aria-label={label}
        data-cell={at}
        value={value}
        rows={Math.max(1, value.split('\n').length)}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKey}
        onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
        onBlur={() => setEditing(false)}
        className={cn('block min-h-8 w-full min-w-0 resize-none bg-card px-2 py-1.5 text-[13px] leading-[1.45] outline-none ring-1 ring-inset ring-ring', className)}
      />
    );
  return (
    <div
      role="textbox"
      tabIndex={0}
      aria-label={label}
      data-cell={at}
      onMouseDown={(e) => void openCellLink(e)}
      onFocus={() => setEditing(true)}
      onClick={(e) => !isLink(e.target) && setEditing(true)}
      className={cn('pg-cell outline-none', className)}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** The same table in View mode: text only, no inputs or menus. */
export function TableView({ text }: { text: string }) {
  const g = parseTable(text);
  return (
    <div className="overflow-x-auto rounded-lg border border-border" onMouseDown={(e) => void openCellLink(e)}>
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="bg-muted/60">
            {g.header.map((h, c) => (
              <th key={c} className="border-b border-border p-0 text-left font-medium text-muted-foreground [&:not(:first-child)]:border-l">
                <div className="pg-cell" dangerouslySetInnerHTML={{ __html: renderCell(h) }} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {g.rows.map((row, r) => (
            <tr key={r}>
              {row.map((v, c) => (
                <td key={c} className="border-t border-border p-0 align-top [&:not(:first-child)]:border-l">
                  <div className="pg-cell cursor-auto" dangerouslySetInnerHTML={{ __html: renderCell(v) }} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
