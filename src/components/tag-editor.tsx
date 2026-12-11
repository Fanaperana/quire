// A page's tags: pills (click one to see every page with it), × to remove, and "Add tag" with
// suggestions from the tags already in the vault.
import { Plus, Tag } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useEffect, useMemo, useState } from 'react';
import { TagPill } from '@/components/ui';
import { api, type TagCount } from '@/lib/api';
import { useConfirm } from '@/lib/confirm';
import { useApp } from '@/lib/store';
import { cn } from '@/lib/utils';

/** Same rules as the core (`tags::normalize`), to show what will be saved. */
export function normalizeTag(t: string) {
  return t
    .trim()
    .replace(/^#+/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_/-]/gu, '')
    .replace(/^[-/]+|[-/]+$/g, '')
    .slice(0, 40);
}

export function useAllTags() {
  const { version } = useApp();
  const [tags, setTags] = useState<TagCount[]>([]);
  useEffect(() => {
    let live = true;
    void api.tags().then((t) => live && setTags(t), () => {});
    return () => {
      live = false;
    };
  }, [version]);
  return tags;
}

export function TagEditor({ tags, onChange, className, readOnly, on = 'page' }: { tags: string[]; onChange(tags: string[]): void; className?: string; readOnly?: boolean; /** What carries the tags, for the remove question. */ on?: 'page' | 'file' }) {
  const { go } = useApp();
  const confirm = useConfirm();
  const removeTag = async (t: string) => {
    if (await confirm({ title: `Remove #${t} from this ${on}?`, body: `Only this ${on} loses the tag. You can add it again.`, action: 'Remove tag' })) onChange(tags.filter((x) => x !== t));
  };
  const all = useAllTags();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const norm = normalizeTag(q);
  const suggestions = useMemo(() => all.filter((t) => !tags.includes(t.name) && (!norm || t.name.includes(norm))).slice(0, 8), [all, tags, norm]);
  const canCreate = !!norm && !tags.includes(norm) && !all.some((t) => t.name === norm);
  const items: { name: string; create?: boolean; pages?: number }[] = [...suggestions.map((t) => ({ name: t.name, pages: t.pages + t.files })), ...(canCreate ? [{ name: norm, create: true }] : [])];

  const add = (name: string) => {
    if (!name || tags.includes(name)) return;
    onChange([...tags, name]);
    setQ('');
    setHi(0);
  };

  if (readOnly) {
    if (!tags.length) return null;
    return (
      <div className={cn('flex min-h-7 flex-wrap items-center gap-1', className)}>
        <Tag className="mr-0.5 size-3.5 shrink-0 text-faint" aria-hidden />
        {tags.map((t) => (
          <TagPill key={t} tag={t} onClick={() => go({ name: 'tags', tags: [t] })} />
        ))}
      </div>
    );
  }
  return (
    <div className={cn('flex min-h-7 flex-wrap items-center gap-1', className)}>
      <Tag className="mr-0.5 size-3.5 shrink-0 text-faint" aria-hidden />
      {tags.map((t) => (
        <TagPill key={t} tag={t} onClick={() => go({ name: 'tags', tags: [t] })} onRemove={() => void removeTag(t)} />
      ))}
      <Popover.Root
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) (setQ(''), setHi(0));
        }}
      >
        <Popover.Trigger className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[12.5px] text-faint outline-none hover:bg-hover hover:text-muted-foreground data-[state=open]:bg-hover">
          <Plus className="size-3.5" /> {tags.length ? 'Tag' : 'Add tag'}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="start" sideOffset={4} className="z-50 w-64 rounded-lg border border-border bg-popover p-1 text-[13px] shadow-lg animate-in fade-in zoom-in-95">
            <input
              autoFocus
              aria-label="Tag name"
              value={q}
              onChange={(e) => (setQ(e.target.value), setHi(0))}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') (e.preventDefault(), setHi((h) => Math.min(h + 1, items.length - 1)));
                else if (e.key === 'ArrowUp') (e.preventDefault(), setHi((h) => Math.max(h - 1, 0)));
                else if (e.key === 'Enter') {
                  e.preventDefault();
                  const it = items[hi];
                  if (it) add(it.name);
                } else if (e.key === 'Backspace' && !q && tags.length) void removeTag(tags[tags.length - 1]!);
              }}
              placeholder="Find or create a tag…"
              className="mb-1 h-8 w-full rounded-md border border-input bg-card px-2 outline-none placeholder:text-faint focus:border-ring"
            />
            <div className="max-h-64 overflow-auto">
              {items.map((it, i) => (
                <button
                  key={`${it.name}-${it.create ? 'new' : 'old'}`}
                  onMouseEnter={() => setHi(i)}
                  onClick={() => add(it.name)}
                  className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left', i === hi && 'bg-hover')}
                >
                  {it.create && <span className="text-muted-foreground">Create</span>}
                  <TagPill tag={it.name} />
                  {it.pages !== undefined && <span className="ml-auto text-[11.5px] tabular-nums text-faint">{it.pages}</span>}
                </button>
              ))}
              {!items.length && <div className="px-2 py-2 text-faint">{q ? 'Use letters, digits, - _ or /.' : 'No other tags yet. Type to create one.'}</div>}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
