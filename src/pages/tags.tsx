// Tags: pick one or more tags to see every page and file that has all of them (and checklist
// tasks with those #tags). Rename or remove a tag across the vault.
import { FileText, MoreHorizontal, Paperclip, Pencil, Tag, Trash2, X } from 'lucide-react';
import { ActionContextMenu, ActionDropdown, type MenuAction } from '@/components/action-menu';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { PageContextMenu } from '@/components/page-menu';
import { PageHover } from '@/components/page-preview';
import { PageFrame } from '@/components/shell';
import { Button, Dialog, Empty, Field, Input, SectionLabel, TagPill } from '@/components/ui';
import { useAllTags } from '@/components/tag-editor';
import { api, type AssetInfo, type PageSummary } from '@/lib/api';
import { PageIcon } from '@/lib/icons';
import { useApp } from '@/lib/store';
import { cn, plural, relative } from '@/lib/utils';
import { TaskRow, useTasks } from './tasks';

export function TagsScreen({ selected }: { selected: string[] }) {
  const { go, version, byId, openPeek, openFilePeek, change } = useApp();
  const all = useAllTags();
  const tasks = useTasks();
  const [pages, setPages] = useState<PageSummary[] | null>(null);
  const [files, setFiles] = useState<AssetInfo[]>([]);
  const [q, setQ] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const tagActions = (name: string): MenuAction[] => [
    { label: 'Rename…', icon: Pencil, run: () => setRenaming(name) },
    { label: 'Remove from everything…', icon: Trash2, danger: true, run: () => setRemoving(name) },
  ];

  useEffect(() => {
    let live = true;
    if (!selected.length) {
      setPages(null);
      setFiles([]);
      return;
    }
    void api.pagesWithTags(selected).then((p) => live && setPages(p), () => live && setPages([]));
    void api.files(false).then((f) => live && setFiles(f.filter((a) => selected.every((t) => a.tags.includes(t)))), () => live && setFiles([]));
    return () => {
      live = false;
    };
  }, [selected, version]);

  const toggle = (t: string) => go({ name: 'tags', tags: selected.includes(t) ? selected.filter((x) => x !== t) : [...selected, t] });
  const shownTags = all.filter((t) => !q.trim() || t.name.includes(q.trim().toLowerCase().replace(/^#/, '')));
  const taggedTasks = useMemo(() => (tasks ?? []).filter((t) => selected.length && selected.every((s) => t.tags.includes(s)) && !t.done), [tasks, selected]);
  const where = (p: PageSummary) => (p.parent ? byId.get(p.parent)?.title : null);

  return (
    <PageFrame title="Tags" actions={<Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a tag…" className="h-7 w-48" aria-label="Find a tag" />}>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <div className="mx-auto max-w-[900px] space-y-5">
          {all.length === 0 ? (
            <Empty icon={Tag} title="No tags yet">
              Open a page and press <b>Add tag</b> under its title. Tags let you group pages from anywhere in the tree.
            </Empty>
          ) : (
            <section>
              <SectionLabel right={<span className="tabular-nums">{all.length}</span>}>{selected.length ? 'Showing pages with all of' : 'Pick a tag'}</SectionLabel>
              <div className="flex flex-wrap gap-1.5">
                {shownTags.map((t) => {
                  const on = selected.includes(t.name);
                  return (
                    <ActionContextMenu key={t.name} actions={tagActions(t.name)}>
                    <span className={cn('group inline-flex items-center rounded-md border', on ? 'border-signal/50 bg-signal-soft' : 'border-border bg-card')}>
                      <button onClick={() => toggle(t.name)} aria-pressed={on} className="flex h-7 items-center gap-1.5 pl-1.5 pr-1 text-[12.5px]">
                        <TagPill tag={t.name} />
                        <span className="tabular-nums text-faint">{t.pages + t.files}</span>
                      </button>
                      <ActionDropdown actions={tagActions(t.name)} label={`Actions for #${t.name}`} className="mr-0.5 flex size-5 items-center justify-center rounded text-faint opacity-0 outline-none hover:bg-hover hover:text-foreground focus:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100">
                        <MoreHorizontal className="size-3.5" />
                      </ActionDropdown>
                    </span>
                    </ActionContextMenu>
                  );
                })}
                {!shownTags.length && <span className="text-[13px] text-faint">No tag matches.</span>}
              </div>
              {selected.length > 0 && (
                <button onClick={() => go({ name: 'tags', tags: [] })} className="mt-2 flex h-6 items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground">
                  <X className="size-3.5" /> Clear the selection
                </button>
              )}
            </section>
          )}

          {selected.length > 0 && (
            <section>
              <SectionLabel right={<span className="tabular-nums">{pages?.length ?? ''}</span>}>
                Pages tagged {selected.map((t) => `#${t}`).join(' + ')}
              </SectionLabel>
              {pages === null ? (
                <div className="h-16 text-[13px] text-faint">Loading…</div>
              ) : pages.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-[13px] text-muted-foreground">No page has all of these tags.</div>
              ) : (
                <div className="divide-y divide-border rounded-lg border border-border">
                  {pages.map((p) => (
                    <PageHover key={p.id} id={p.id}>
                      <PageContextMenu page={p}>
                      <button onClick={(e) => (e.ctrlKey || e.metaKey ? go({ name: 'page', id: p.id }) : openPeek(p.id))} className="flex h-10 w-full items-center gap-2 px-3 text-left text-[13px] hover:bg-hover">
                        <PageIcon icon={p.icon} kind={p.kind} className="size-4" />
                        <span className="min-w-0 truncate font-medium">{p.title || 'Untitled'}</span>
                        {where(p) && <span className="min-w-0 shrink truncate text-[12px] text-faint">in {where(p)}</span>}
                        <span className="ml-auto flex shrink-0 items-center gap-1">
                          {p.tags
                            .filter((t) => !selected.includes(t))
                            .slice(0, 3)
                            .map((t) => (
                              <TagPill key={t} tag={t} />
                            ))}
                        </span>
                        <span className="w-20 shrink-0 text-right text-[11.5px] text-faint">{relative(p.updated_at)}</span>
                      </button>
                      </PageContextMenu>
                    </PageHover>
                  ))}
                </div>
              )}
            </section>
          )}

          {files.length > 0 && (
            <section>
              <SectionLabel right={<span className="tabular-nums">{files.length}</span>}>Files tagged {selected.map((t) => `#${t}`).join(' + ')}</SectionLabel>
              <div className="divide-y divide-border rounded-lg border border-border">
                {files.map((a) => (
                  <button key={a.id} onClick={() => openFilePeek(a.id)} className="flex h-10 w-full items-center gap-2 px-3 text-left text-[13px] hover:bg-hover">
                    {a.mime === 'application/pdf' ? <FileText className="size-4 shrink-0 text-red" /> : <Paperclip className="size-4 shrink-0 text-green" />}
                    <span className="min-w-0 truncate font-medium">{a.name}</span>
                    {a.page_title && <span className="min-w-0 shrink truncate text-[12px] text-faint">on {a.page_title}</span>}
                    <span className="ml-auto flex shrink-0 items-center gap-1">
                      {a.tags
                        .filter((t) => !selected.includes(t))
                        .slice(0, 3)
                        .map((t) => (
                          <TagPill key={t} tag={t} />
                        ))}
                    </span>
                    <span className="w-20 shrink-0 text-right text-[11.5px] text-faint">{relative(a.created_at)}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {taggedTasks.length > 0 && (
            <section>
              <SectionLabel right={<span className="tabular-nums">{taggedTasks.length}</span>}>Open tasks with {selected.map((t) => `#${t}`).join(' + ')}</SectionLabel>
              <div className="space-y-px">
                {taggedTasks.map((t) => (
                  <TaskRow key={`${t.page}:${t.line ?? 'row'}`} t={t} />
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
      <RenameTag
        from={renaming}
        onClose={() => setRenaming(null)}
        onDone={(to) => {
          if (renaming && selected.includes(renaming)) go({ name: 'tags', tags: selected.map((t) => (t === renaming ? to : t)) });
        }}
      />
      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={`Remove #${removing ?? ''} from every page and file?`}>
        <p className="mb-4 text-[13px] text-muted-foreground">
          The pages and files stay; only the tag goes. {plural(all.find((t) => t.name === removing)?.pages ?? 0, 'page')} and {plural(all.find((t) => t.name === removing)?.files ?? 0, 'file')} have it. Checklist <code className="font-mono text-[12px]">#tags</code> in page text are not touched.
        </p>
        <div className="flex justify-end gap-2">
          <Button size="md" onClick={() => setRemoving(null)}>
            Cancel
          </Button>
          <Button
            size="md"
            className="bg-red text-white hover:brightness-95"
            onClick={() => {
              const name = removing;
              setRemoving(null);
              if (name) void change({ op: 'remove_tag', name }, `Removed #${name}`).then(() => go({ name: 'tags', tags: selected.filter((t) => t !== name) }));
            }}
          >
            Remove tag
          </Button>
        </div>
      </Dialog>
    </PageFrame>
  );
}

function RenameTag({ from, onClose, onDone }: { from: string | null; onClose(): void; onDone(to: string): void }) {
  const { change } = useApp();
  const [to, setTo] = useState('');
  useEffect(() => setTo(from ?? ''), [from]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!from || !to.trim()) return;
    const r = await change({ op: 'rename_tag', from, to }, 'Tag renamed');
    if (r !== undefined) {
      onDone(to.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-'));
      onClose();
    }
  };
  return (
    <Dialog open={!!from} onOpenChange={(o) => !o && onClose()} title={`Rename #${from ?? ''}`} description="Every page and file with this tag gets the new name. If the new name is already a tag, the two merge.">
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <Field label="New name">
          <Input autoFocus value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button size="md" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="md" disabled={!to.trim() || to.trim() === from}>
            Rename
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

