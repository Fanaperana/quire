// One page: breadcrumbs, icon and title, properties (for a database row), the editor, then
// sub-pages, attachments and backlinks. A database page shows the database view instead.
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { PageContextMenu } from '@/components/page-menu';
import { ArrowUpRight, ChevronRight, ChevronsRight, Copy, Eye, FileText, History, Link2, Maximize2, MoreHorizontal, Paperclip, PenLine, Plus, Smile, Star, Trash2 } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AssetViewer } from '@/components/asset-viewer';
import { AttachmentList } from '@/components/attachments';
import { fileLink } from '@/components/file-menu';
import { Editor, type EditorHandle, type SlashAction } from '@/components/editor/cm-editor';
import type { LinkKind } from '@/components/editor/links';
import { IconPicker } from '@/components/icon-picker';
import { TagEditor } from '@/components/tag-editor';
import { CsvImportDialog, pickCsv } from '@/components/csv-import';
import { InlineDatabases } from '@/components/inline-database';
import { FloatingPreview, PageHover } from '@/components/page-preview';
import { PropEditor, PropRow } from '@/components/props';
import { Button, Empty, SectionLabel, Tip } from '@/components/ui';
import { HistoryDialog } from '@/components/history-dialog';
import { api, indexPdfText, type AssetInfo, type Page, type PageSummary, type PageLinks, type PageView, type PropValue, type SelectOption } from '@/lib/api';
import { PageIcon } from '@/lib/icons';
import { useConfirm } from '@/lib/confirm';
import { useApp } from '@/lib/store';
import { useViewOnly } from '@/lib/view-mode';
import { useToast } from '@/lib/toast';
import { cn, message, relative } from '@/lib/utils';
import { DatabaseView } from './database';

const SAVE_DELAY = 600;

export type PageMode = 'full' | 'peek';

/** `file`: an attachment to open at once, with `find` words to look for in it (from a search). */
export function PageScreen({ id, mode = 'full', file, find }: { id: string; mode?: PageMode; file?: string; find?: string }) {
  const { version, go, closePeek } = useApp();
  const [view, setView] = useState<PageView | null>(null);
  const [links, setLinks] = useState<{ id: string; links: PageLinks } | null>(null);
  const [missing, setMissing] = useState(false);

  // Backlinks and sub-pages scan the vault: they arrive after the page and never hold it up.
  useEffect(() => {
    let live = true;
    api.links(id).then((l) => live && setLinks({ id, links: l }), () => {});
    return () => {
      live = false;
    };
  }, [id, version]);

  useEffect(() => {
    let live = true;
    api.page(id).then(
      (v) => live && (setView(v), setMissing(false)),
      () => live && setMissing(true),
    );
    return () => {
      live = false;
    };
  }, [id, version]);

  if (missing)
    return (
      <Empty icon={FileText} title="This page is gone">
        It was deleted or moved to the trash.{' '}
        <button className="text-signal underline" onClick={() => (mode === 'peek' ? closePeek() : go({ name: 'home' }))}>
          {mode === 'peek' ? 'Close' : 'Go home'}
        </button>
      </Empty>
    );
  if (!view || view.page.id !== id) return <div className="p-6 text-[13px] text-faint">Loading…</div>;
  return <PageBody key={id} view={view} links={links?.id === id ? links.links : NO_LINKS} mode={mode} file={file} find={find} />;
}

function Breadcrumbs({ path }: { path: PageSummary[] }) {
  const { go } = useApp();
  return (
    <nav className="flex min-w-0 items-center gap-0.5 text-[13px]" aria-label="Breadcrumbs">
      {path.map((p, i) => (
        <span key={p.id} className="flex min-w-0 items-center gap-0.5">
          {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-faint" />}
          <button
            onClick={() => go({ name: 'page', id: p.id })}
            className={cn('flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 hover:bg-hover', i === path.length - 1 ? 'font-medium text-foreground' : 'text-muted-foreground')}
          >
            <PageIcon icon={p.icon} kind={p.kind} className="size-3.5" />
            <span className="max-w-48 truncate">{p.title || 'Untitled'}</span>
          </button>
        </span>
      ))}
    </nav>
  );
}

const NO_LINKS: PageLinks = { backlinks: [], children: [] };
/** Backlinks shown before "Show all": a page linked from thousands of pages opens at once. */
const LINKS_SHOWN = 50;

function PageBody({ view, links, mode, file, find }: { view: PageView; links: PageLinks; mode: PageMode; file?: string; find?: string }) {
  const { page } = view;
  const { change, go, tree, newPage, refresh, openPeek, closePeek } = useApp();
  const peek = mode === 'peek';
  const root = useRef<HTMLDivElement>(null);
  const [allLinks, setAllLinks] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [hover, setHover] = useState<{ id: string; rect: DOMRect } | null>(null);
  const hideTimer = useRef<number | null>(null);
  /** Open a page linked from this one: in the side peek, or full page with Ctrl/⌘. */
  const openPage = (id: string, full = false) => {
    setHover(null);
    if (full) go({ name: 'page', id });
    else openPeek(id);
  };
  const clickPage = (id: string) => (e: { ctrlKey: boolean; metaKey: boolean }) => openPage(id, e.ctrlKey || e.metaKey);
  const toast = useToast();
  const editor = useRef<EditorHandle>(null);
  const [title, setTitle] = useState(page.title);
  const [viewOnly, setViewOnly] = useViewOnly(page.id);
  // A page with no title (a new one) opens with the cursor in its title, so typing names it.
  const titleRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!page.title) titleRef.current?.focus();
  }, [page.id]); // once per page opened, not on each title change
  const [status, setStatus] = useState<'saved' | 'saving' | 'dirty'>('saved');
  const pending = useRef<{ body?: string; title?: string }>({});
  const timer = useRef<number | null>(null);
  const lastBody = useRef(page.body);
  /** The page text as last saved: the attachments' "Not used" mark follows it. */
  const [savedBody, setSavedBody] = useState(page.body);
  const [assets, setAssets] = useState<AssetInfo[]>([]);
  const [viewing, setViewing] = useState<AssetInfo | null>(null);
  const [csv, setCsv] = useState<{ path: string; at: number } | null>(null);

  const titles = useMemo(() => new Map(tree.map((p) => [p.title.toLowerCase(), p])), [tree]);

  const flush = useCallback(async () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    const patch = pending.current;
    if (patch.body === undefined && patch.title === undefined) return;
    pending.current = {};
    setStatus('saving');
    try {
      await api.apply({ op: 'update_page', id: page.id, patch });
      if (patch.body !== undefined) {
        lastBody.current = patch.body;
        setSavedBody(patch.body);
      }
      setStatus(Object.keys(pending.current).length ? 'dirty' : 'saved');
      if (patch.title !== undefined) refresh();
    } catch (e) {
      // Keep the edit so the next keystroke retries it.
      pending.current = { ...patch, ...pending.current };
      setStatus('dirty');
      toast(message(e), 'error');
    }
  }, [page.id, refresh, toast]);

  const queue = useCallback(
    (p: { body?: string; title?: string }) => {
      pending.current = { ...pending.current, ...p };
      setStatus('dirty');
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), SAVE_DELAY);
    },
    [flush],
  );

  // Save on leave (page switch, lock, close).
  useEffect(() => {
    const onHide = () => void flush();
    window.addEventListener('beforeunload', onHide);
    return () => {
      window.removeEventListener('beforeunload', onHide);
      void flush();
    };
  }, [flush]);

  // A change from elsewhere (a task ticked in Tasks, a sync) reaches an idle editor.
  useEffect(() => {
    if (pending.current.body === undefined && page.body !== lastBody.current) {
      lastBody.current = page.body;
      setSavedBody(page.body);
      editor.current?.setValue(page.body);
    }
  }, [page.body]);

  // The same for the title (a restore, an agent): unless a title edit is still waiting to save.
  useEffect(() => {
    if (pending.current.title === undefined) setTitle(page.title);
  }, [page.title]);

  const loadAssets = useCallback(() => void api.assets(page.id).then(setAssets, () => {}), [page.id]);
  useEffect(loadAssets, [loadAssets]);
  // Opened from a search hit inside a file: show that file, looking for the words.
  const [viewingFind, setViewingFind] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!file) return;
    void api.assets(page.id).then((list) => {
      const a = list.find((x) => x.id === file);
      if (a) (setViewingFind(find), setViewing(a));
    });
  }, [file, find, page.id]);

  const addFiles = async (files: File[]): Promise<string> => {
    const parts: string[] = [];
    for (const f of files) {
      try {
        const a = await api.addAssetBytes(page.id, f);
        parts.push(fileLink(a));
      } catch (e) {
        toast(message(e), 'error');
      }
    }
    loadAssets();
    indexPdfText();
    return parts.join('\n');
  };

  const attach = async (at?: number) => {
    const picked = await openDialog({ multiple: true, title: 'Attach files' });
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
    if (!paths.length) return;
    try {
      const added = await api.addAssetPaths(page.id, paths);
      const text = added.map(fileLink).join('\n');
      editor.current?.insert(text + '\n', at);
      loadAssets();
      indexPdfText();
      toast(added.length === 1 ? 'File attached and encrypted' : `${added.length} files attached and encrypted`);
    } catch (e) {
      toast(message(e), 'error');
    }
  };

  const onAction = (a: SlashAction) =>
    runAction(a).catch((e: unknown) => {
      toast(message(e), 'error');
    });

  const runAction = async (a: SlashAction) => {
    if (a.kind === 'attach') return void attach(a.at);
    if (a.kind === 'import-csv') {
      const path = await pickCsv();
      if (path) setCsv({ path, at: a.at });
      return;
    }
    if (a.kind === 'inline-database') {
      const title = { table: 'Table', board: 'Board', list: 'List', calendar: 'Calendar' }[a.layout];
      const r = await change({ op: 'create_page', parent: page.id, kind: 'database', title });
      if (r?.id) {
        await api.apply({ op: 'update_page', id: r.id, patch: { view: { layout: a.layout } } });
        editor.current?.insertBlock(`{% database id="${r.id}" /%}`, a.at);
        await flush();
      }
      return;
    }
    const kind = a.kind === 'sub-database' ? 'database' : 'page';
    const title = a.kind === 'new-page' ? a.title : 'Projects';
    const r = await change({ op: 'create_page', parent: page.id, kind, title });
    if (r?.id) {
      editor.current?.insert(`[[page:${r.id}|${title || 'Untitled'}]]`, a.at);
      await flush();
      if (!title || kind === 'database') go({ name: 'page', id: r.id });
    }
  };

  const onHoverLink = (kind: LinkKind, target: string, rect: DOMRect | null) => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    const id = kind === 'page' ? target : kind === 'title' ? titles.get(target.toLowerCase())?.id : undefined;
    if (rect && id) {
      hideTimer.current = window.setTimeout(() => setHover({ id, rect }), 350);
    } else {
      hideTimer.current = window.setTimeout(() => setHover(null), 200);
    }
  };

  const openLink = async (kind: LinkKind, target: string, full = false) => {
    if (kind === 'page') return openPage(target, full);
    if (kind === 'file') {
      const a = assets.find((x) => x.id === target) ?? (await api.assets(null)).find((x) => x.id === target);
      if (!a) toast('That attachment is not in the vault any more.', 'error');
      else if (a.deleted_at) toast(`"${a.name}" is in the trash. Restore it from the Trash to open it.`, 'error');
      else setViewing(a);
      return;
    }
    const found = titles.get(target.toLowerCase());
    if (found) return openPage(found.id, full);
    await flush();
    await newPage(page.parent, 'page', target);
  };

  const setProp = (key: string, value: PropValue) => void change({ op: 'update_page', id: page.id, patch: { props: { [key]: value } } });
  const setOptions = (db: Page, colId: string, options: SelectOption[]) =>
    void change({ op: 'update_page', id: db.id, patch: { schema: db.schema.map((c) => (c.id === colId ? { ...c, options } : c)) } });

  const isDb = page.kind === 'database';
  // Databases shown inline in the text are not listed again as sub-pages.
  const subPages = links.children.filter((c) => !page.body.includes(`id="${c.id}"`));

  return (
    <div ref={root} className="flex h-full min-w-0 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        {peek && (
          <>
            <Tip label="Close (Esc)">
              <Button variant="ghost" size="icon" aria-label="Close the peek" onClick={closePeek}>
                <ChevronsRight />
              </Button>
            </Tip>
            <Button size="sm" onClick={() => go({ name: 'page', id: page.id })}>
              <Maximize2 /> Open as full page
            </Button>
            <span className="mx-1 h-4 w-px shrink-0 bg-border" />
          </>
        )}
        {!peek && <Breadcrumbs path={view.path} />}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <span className="whitespace-nowrap text-right text-[11.5px] text-faint" aria-live="polite">
            {status === 'saving' ? 'Saving…' : status === 'dirty' ? 'Edited' : `${relative(page.updated_at)}`}
          </span>
          {!isDb && <ModeSwitch viewOnly={viewOnly} keys={!peek} onChange={(v) => void flush().then(() => setViewOnly(v))} />}
          <Tip label={page.favorite ? 'Remove from favorites' : 'Add to favorites'}>
            <Button variant="ghost" size="icon" aria-label="Favorite" aria-pressed={page.favorite} onClick={() => void change({ op: 'update_page', id: page.id, patch: { favorite: !page.favorite } })}>
              <Star className={cn(page.favorite && 'fill-amber text-amber')} />
            </Button>
          </Tip>
          <PageMenu
            page={page}
            peek={peek}
            onAttach={() => void attach()}
            onHistory={() => {
              // Save typing first: a restore must not be overwritten by an edit still waiting.
              void flush().then(() => setHistoryOpen(true));
            }}
          />
          <HistoryDialog page={page} open={historyOpen} onOpenChange={setHistoryOpen} />
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn('mx-auto pb-10', peek ? 'max-w-none px-10 pt-6' : 'px-12 pt-10', !peek && (isDb ? 'max-w-none' : 'max-w-[var(--page-width,820px)]'))}>
          <div className="group mb-1 flex h-7 items-center gap-1">
            {viewOnly && !isDb ? (
              page.icon && <PageIcon icon={page.icon} kind={page.kind} className="mx-1.5 size-7" />
            ) : (
            <IconPicker value={page.icon} onChange={(icon) => void change({ op: 'update_page', id: page.id, patch: { icon } })}>
              <button className={cn('flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] text-faint hover:bg-hover hover:text-muted-foreground', page.icon ? '' : 'opacity-0 group-hover:opacity-100 focus:opacity-100')}>
                {page.icon ? <PageIcon icon={page.icon} kind={page.kind} className="size-7" /> : <><Smile className="size-3.5" /> Add icon</>}
              </button>
            </IconPicker>
            )}
          </div>
          <textarea
            ref={titleRef}
            readOnly={viewOnly && !isDb}
            aria-label="Page title"
            value={title}
            rows={1}
            placeholder="Untitled"
            onChange={(e) => {
              const v = e.target.value.replace(/\n/g, '');
              setTitle(v);
              queue({ title: v });
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (!isDb) editor.current?.focus();
              }
            }}
            onBlur={() => void flush()}
            className="mb-3 block w-full resize-none overflow-hidden bg-transparent font-heading text-[26px] font-bold leading-tight outline-none placeholder:text-faint [field-sizing:content]"
          />
          <TagEditor className="-mt-1 mb-3" readOnly={viewOnly && !isDb} tags={page.tags} onChange={(tags) => void change({ op: 'update_page', id: page.id, patch: { tags } })} />
          {view.database && (
            <div className="mb-4 border-b border-border pb-3">
              {view.database.schema.map((def) => (
                <PropRow key={def.id} def={def}>
                  <PropEditor def={def} value={page.props[def.id]} onChange={(v) => setProp(def.id, v)} onOptions={(o) => setOptions(view.database!, def.id, o)} />
                </PropRow>
              ))}
              <button onClick={() => go({ name: 'page', id: view.database!.id })} className="mt-1 flex h-7 items-center gap-1.5 rounded-md px-1 text-[12px] text-faint hover:text-muted-foreground">
                <ArrowUpRight className="size-3.5" /> In {view.database.title || 'Untitled'}
              </button>
            </div>
          )}
          {isDb ? (
            <DatabaseView db={page} rows={view.rows} />
          ) : (
            <Editor
              ref={editor}
              pageId={page.id}
              value={page.body}
              titles={titles}
              onChange={(body) => queue({ body })}
              onOpenLink={(k, i, full) => void openLink(k, i, full)}
              onHoverLink={onHoverLink}
              onAction={(a) => void onAction(a)}
              onFiles={addFiles}
              placeholder="Write, press / for blocks, [[ to link a page…"
              readOnly={viewOnly}
            />
          )}
          {!isDb && (
            <div className="mt-6 space-y-5">
              {subPages.length > 0 && (
                <section>
                  <SectionLabel>Sub-pages</SectionLabel>
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-1.5">
                    {subPages.map((c) => (
                      <PageHover key={c.id} id={c.id} side="top">
                        <PageContextMenu page={c}>
                        <button onClick={clickPage(c.id)} className="flex h-9 items-center gap-2 rounded-md border border-border bg-card px-2.5 text-left text-[13px] hover:bg-hover">
                          <PageIcon icon={c.icon} kind={c.kind} className="size-4" />
                          <span className="truncate">{c.title || 'Untitled'}</span>
                        </button>
                        </PageContextMenu>
                      </PageHover>
                    ))}
                    <button onClick={() => void flush().then(() => newPage(page.id))} className="flex h-9 items-center gap-2 rounded-md px-2.5 text-[13px] text-faint hover:bg-hover hover:text-muted-foreground">
                      <Plus className="size-4" /> Add a page
                    </button>
                  </div>
                </section>
              )}
              <AttachmentList pageId={page.id} body={savedBody} assets={assets} onOpen={setViewing} onRemoved={loadAssets} />
              {links.backlinks.length > 0 && (
                <section>
                  <SectionLabel right={<span className="tabular-nums">{links.backlinks.length}</span>}>Linked from</SectionLabel>
                  <div className="space-y-px">
                    {(allLinks ? links.backlinks : links.backlinks.slice(0, LINKS_SHOWN)).map((b) => (
                      <PageHover key={b.id} id={b.id}>
                        <PageContextMenu page={b}>
                        <button onClick={clickPage(b.id)} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-hover">
                          <Link2 className="size-4 text-faint" />
                          <PageIcon icon={b.icon} kind={b.kind} className="size-4" />
                          <span className="truncate">{b.title || 'Untitled'}</span>
                        </button>
                        </PageContextMenu>
                      </PageHover>
                    ))}
                    {!allLinks && links.backlinks.length > LINKS_SHOWN && (
                      <button onClick={() => setAllLinks(true)} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-faint hover:bg-hover hover:text-muted-foreground">
                        Show all {links.backlinks.length.toLocaleString()}
                      </button>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </div>
      <AssetViewer asset={viewing} find={viewingFind} onClose={() => (setViewing(null), setViewingFind(undefined))} />
      <InlineDatabases root={root} pageId={page.id} readOnly={viewOnly && !isDb} />
      {csv && (
        <CsvImportDialog
          path={csv.path}
          onClose={() => setCsv(null)}
          target={{
            kind: 'new',
            parent: page.id,
            onDone: (id) => {
              editor.current?.insertBlock(`{% database id="${id}" /%}`, csv.at);
              void flush();
            },
          }}
        />
      )}
      {hover && (
        <FloatingPreview
          id={hover.id}
          rect={hover.rect}
          onEnter={() => hideTimer.current && window.clearTimeout(hideTimer.current)}
          onLeave={() => setHover(null)}
        />
      )}
    </div>
  );
}

function PageMenu({ page, peek, onAttach, onHistory }: { page: Page; peek: boolean; onAttach(): void; onHistory(): void }) {
  const { change, go, openPeek, closePeek } = useApp();
  const confirm = useConfirm();
  const trash = async () => {
    if (!(await confirm({ title: `Move "${page.title || 'Untitled'}" to the trash?`, body: 'It goes to the trash with its sub-pages and attachments. You can restore it from there.', action: 'Move to trash' }))) return;
    await change({ op: 'trash_page', id: page.id }, 'Moved to trash');
    if (peek) closePeek();
    else go(page.parent ? { name: 'page', id: page.parent } : { name: 'home' });
  };
  const item = 'flex h-8 cursor-default items-center gap-2 rounded-md px-2 outline-none data-[highlighted]:bg-hover [&_svg]:size-4 [&_svg]:text-muted-foreground';
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon" aria-label="Page actions">
          <MoreHorizontal />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className="z-50 w-56 rounded-lg border border-border bg-popover p-1 text-[13px] shadow-lg animate-in fade-in">
          {page.kind === 'page' && (
            <DropdownMenu.Item className={item} onSelect={onAttach}>
              <Paperclip /> Attach files…
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Item
            className={item}
            onSelect={() =>
              void change({ op: 'duplicate_page', id: page.id }, 'Duplicated').then((r) => {
                if (r?.id) (peek ? openPeek(r.id) : go({ name: 'page', id: r.id }));
              })
            }
          >
            <Copy /> Duplicate
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={onHistory}>
            <History /> Version history…
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item className={cn(item, 'text-red [&_svg]:text-red')} onSelect={() => void trash()}>
            <Trash2 /> Move to trash
          </DropdownMenu.Item>
          <div className="mt-1 border-t border-border px-2 pb-1 pt-1.5 text-[11.5px] leading-snug text-faint">
            Created {relative(page.created_at)}
            <br />
            Edited {relative(page.updated_at)}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Edit or View for one page (Ctrl+E). View blocks changes to the title, tags, icon and text. */
/** `keys`: this page owns Ctrl+E (the full page does; a peek beside it does not). */
function ModeSwitch({ viewOnly, keys, onChange }: { viewOnly: boolean; keys: boolean; onChange(viewOnly: boolean): void }) {
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    if (!keys) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        latest.current(!viewOnly);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewOnly, keys]);
  const seg = 'flex h-6 items-center gap-1 rounded-[5px] px-2 text-[12px] [&_svg]:size-3.5';
  return (
    <div role="radiogroup" aria-label="Page mode" className="mr-1 flex items-center rounded-md border border-border p-0.5">
      <Tip label="Edit (Ctrl+E)">
        <button role="radio" aria-checked={!viewOnly} onClick={() => onChange(false)} className={cn(seg, !viewOnly ? 'bg-hover text-foreground' : 'text-faint hover:text-muted-foreground')}>
          <PenLine /> Edit
        </button>
      </Tip>
      <Tip label="View only (Ctrl+E)">
        <button role="radio" aria-checked={viewOnly} onClick={() => onChange(true)} className={cn(seg, viewOnly ? 'bg-signal-soft text-signal' : 'text-faint hover:text-muted-foreground')}>
          <Eye /> View
        </button>
      </Tip>
    </div>
  );
}
