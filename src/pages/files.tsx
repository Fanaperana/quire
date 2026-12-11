// Every attachment in the vault: filter by name, type and "not used", sort, open, and act on one
// with right-click or its "⋯" button. Files in the trash are on the Trash screen.
import { ArrowDown, ArrowUp, FileText, Files, ImagePlus, MoreHorizontal, Paperclip } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ActionContextMenu, ActionDropdown } from '@/components/action-menu';
import { AssetViewer, formatBytes } from '@/components/asset-viewer';
import { useFileActions } from '@/components/file-menu';
import { PageFrame } from '@/components/shell';
import { Button, Empty, Input, TagPill, Tip } from '@/components/ui';
import { api, type AssetInfo } from '@/lib/api';
import { useApp } from '@/lib/store';
import { cn, plural, relative } from '@/lib/utils';

type Kind = 'all' | 'image' | 'pdf' | 'other';
type Sort = 'name' | 'size' | 'added';

const KINDS: { id: Kind; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'image', label: 'Images' },
  { id: 'pdf', label: 'PDFs' },
  { id: 'other', label: 'Other' },
];

function kindOf(a: AssetInfo): Kind {
  if (a.mime.startsWith('image/')) return 'image';
  return a.mime === 'application/pdf' ? 'pdf' : 'other';
}

// Columns follow the list's own width (a container query), not the window's: with the side
// drawer open the list is narrow, and Added, then Page, give way so the name keeps its room.
const GRID = 'grid grid-cols-[minmax(0,1fr)_64px_28px] items-center gap-3 @lg:grid-cols-[minmax(0,1fr)_minmax(0,160px)_64px_28px] @3xl:grid-cols-[minmax(0,1fr)_minmax(0,220px)_110px_80px_32px]';
/** The Page column: from 32rem of list width. */
const WIDE = 'hidden @lg:block';
/** The Added column: from 48rem. */
const WIDER = 'hidden @3xl:block';

export function FilesScreen() {
  const { version } = useApp();
  const [files, setFiles] = useState<AssetInfo[] | null>(null);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [unused, setUnused] = useState(false);
  const [sort, setSort] = useState<{ by: Sort; desc: boolean }>({ by: 'added', desc: true });
  const [viewing, setViewing] = useState<AssetInfo | null>(null);
  const load = () => void api.files(false).then(setFiles, () => setFiles([]));
  useEffect(load, [version]);

  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    // `tag:x` or `#x`: files with a tag that starts with x. Other words: name, page or tag.
    const fits = (a: AssetInfo, w: string) => {
      const tag = /^(?:tag:|#)(.*)$/.exec(w);
      if (tag) return a.tags.some((t) => t.startsWith(tag[1]!));
      return a.name.toLowerCase().includes(w) || (a.page_title ?? '').toLowerCase().includes(w) || a.tags.some((t) => t.includes(w));
    };
    const list = (files ?? []).filter((a) => (kind === 'all' || kindOf(a) === kind) && (!unused || a.used_on.length === 0) && words.every((w) => fits(a, w)));
    const cmp = (a: AssetInfo, b: AssetInfo) => (sort.by === 'name' ? a.name.localeCompare(b.name) : sort.by === 'size' ? a.size - b.size : a.created_at.localeCompare(b.created_at));
    return list.sort((a, b) => (sort.desc ? -cmp(a, b) : cmp(a, b)));
  }, [files, q, kind, unused, sort]);
  const unusedCount = (files ?? []).filter((a) => a.used_on.length === 0).length;
  const total = shown.reduce((n, a) => n + a.size, 0);

  const head = (by: Sort, label: string, end?: boolean) => (
    <button onClick={() => setSort((s) => ({ by, desc: s.by === by ? !s.desc : by !== 'name' }))} className={cn('flex items-center gap-1 hover:text-foreground', end && 'justify-end', sort.by === by && 'text-foreground')}>
      {label}
      {sort.by === by && (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
    </button>
  );

  return (
    <PageFrame
      title="Files"
      actions={
        <>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name, page or #tag…" className="h-7 w-56" aria-label="Filter files" />
          {KINDS.map((k) => (
            <Button key={k.id} size="sm" variant={kind === k.id ? 'subtle' : 'ghost'} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>
              {k.label}
            </Button>
          ))}
          <div className="mx-0.5 h-4 w-px bg-border" />
          <Tip label="Files that no page shows">
            <Button size="sm" variant={unused ? 'subtle' : 'ghost'} aria-pressed={unused} onClick={() => setUnused((u) => !u)}>
              Not used <span className="tabular-nums text-faint">{unusedCount}</span>
            </Button>
          </Tip>
        </>
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {files === null ? (
          <div className="text-[13px] text-faint">Loading…</div>
        ) : files.length === 0 ? (
          <Empty icon={Files} title="No files yet">
            Drop a file on a page, or use Attach files in its menu. Files are encrypted like pages.
          </Empty>
        ) : (
          <div className="@container mx-auto max-w-[1000px]">
            <div className={cn(GRID, 'h-8 border-b border-border px-2 text-[11.5px] font-medium text-faint')}>
              {head('name', 'Name')}
              <span className={WIDE}>Page</span>
              <span className={WIDER}>{head('added', 'Added')}</span>
              {head('size', 'Size', true)}
              <span />
            </div>
            {shown.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-faint">No files match. Try another filter.</div>
            ) : (
              <div className="space-y-px py-1">
                {shown.map((a) => (
                  <FileRow key={a.id} a={a} onOpen={() => setViewing(a)} onRemoved={load} />
                ))}
              </div>
            )}
            <div className="border-t border-border px-2 pt-2 text-[11.5px] text-faint">
              {plural(shown.length, 'file')} · {formatBytes(total)}
            </div>
          </div>
        )}
      </div>
      <AssetViewer asset={viewing} onClose={() => setViewing(null)} />
    </PageFrame>
  );
}

function FileRow({ a, onOpen, onRemoved }: { a: AssetInfo; onOpen(): void; onRemoved(): void }) {
  const { go, peekFile, openFilePeek } = useApp();
  const actions = useFileActions(a, { onOpen, onRemoved, showPage: true });
  const peeked = peekFile === a.id;
  const page = a.page;
  const Icon = kindOf(a) === 'image' ? ImagePlus : kindOf(a) === 'pdf' ? FileText : Paperclip;
  return (
    <ActionContextMenu actions={actions}>
      {/* One click: the side drawer. Double-click: the full viewer, as before. */}
      <div className={cn(GRID, 'group h-8 cursor-default rounded-md px-2 text-[13px] hover:bg-hover', peeked && 'bg-hover')} aria-current={peeked || undefined} onClick={() => openFilePeek(a.id)} onDoubleClick={onOpen}>
        <button className="flex min-w-0 items-center gap-2 overflow-hidden text-left">
          <Icon className={cn('size-4 shrink-0', kindOf(a) === 'image' ? 'text-blue' : kindOf(a) === 'pdf' ? 'text-red' : 'text-green')} />
          {/* The name keeps room first; tags give theirs up as the column narrows. */}
          <span className="min-w-[4.5rem] shrink truncate">{a.name}</span>
          {a.tags.length > 0 && (
            <span className="flex min-w-0 shrink-[4] gap-1 overflow-hidden">
              {a.tags.slice(0, 3).map((t) => (
                <TagPill key={t} tag={t} />
              ))}
            </span>
          )}
          {a.used_on.length === 0 && <span className="shrink-0 rounded bg-muted px-1.5 py-px text-[11px] text-faint">Not used</span>}
        </button>
        {page ? (
          <button
            onClick={(e) => {
              e.stopPropagation();
              go({ name: 'page', id: page });
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            className={cn(WIDE, 'min-w-0 truncate text-left text-muted-foreground hover:text-foreground hover:underline')}>
            {a.page_title || 'Untitled'}
          </button>
        ) : (
          <span className={cn(WIDE, 'text-faint')}>No page</span>
        )}
        <Tip label={new Date(a.created_at).toLocaleString()}>
          <span className={cn(WIDER, 'truncate text-[12px] text-muted-foreground')}>{relative(a.created_at)}</span>
        </Tip>
        <span className="text-right text-[12px] tabular-nums text-faint">{formatBytes(a.size)}</span>
        <span className="contents" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <ActionDropdown actions={actions} label={`Actions for ${a.name}`} align="end" className="flex size-6 items-center justify-center rounded text-faint opacity-0 hover:bg-hover hover:text-foreground focus:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100">
            <MoreHorizontal className="size-4" />
          </ActionDropdown>
        </span>
      </div>
    </ActionContextMenu>
  );
}
