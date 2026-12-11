// Results in the Ctrl/⌘ K palette: pages, or tasks for task queries (`is:task`, `due:`), and
// suggestions for the filter being typed (`tag:` lists tags, `in:` lists pages, ...). The query
// language itself is in crates/core/src/search.rs.

import { Command } from 'cmdk';
import { AlertCircle, CheckCircle2, Circle, FileText, Filter } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, type Hit, type Task } from '@/lib/api';
import { PageIcon } from '@/lib/icons';
import { useApp } from '@/lib/store';
import { cn, day } from '@/lib/utils';
import { taskLabel } from '@/pages/tasks';
import { useAllTags } from './tag-editor';
import { paletteGroupClass, paletteItemClass } from './shell';
import { Highlight } from './ui';

interface Results {
  pages: Hit[];
  tasks: { task: Task; score: number }[];
  error: string | null;
}

const FILTERS: { key: string; hint: string }[] = [
  { key: 'tag:', hint: 'pages or tasks with a tag (tag:fin* for a prefix)' },
  { key: 'title:', hint: 'words in the title' },
  { key: 'in:', hint: 'under a page' },
  { key: 'is:', hint: 'page, database, row, favorite, task, open, done, file' },
  { key: 'due:', hint: 'tasks due: today, <today, 2026-12, 2026-12-01..2026-12-31' },
  { key: 'created:', hint: 'made on, before (<) or after (>) a date' },
  { key: 'updated:', hint: 'edited on, before or after a date' },
];
const KINDS = ['page', 'database', 'row', 'favorite', 'task', 'open', 'done', 'file'];

/** What to look for inside a file opened from a hit: the first "phrase", or the first word. */
function findWords(q: string): string | undefined {
  const phrase = /"([^"]+)"/.exec(q)?.[1];
  if (phrase) return phrase;
  return q.split(/\s+/).find((w) => w.length > 1 && !w.includes(':') && !w.startsWith('-') && !w.startsWith('#'));
}

/** The word being typed (the last one, when the box does not end in a space). */
function lastToken(q: string): string {
  if (!q || /\s$/.test(q)) return '';
  const m = q.match(/(?:^|\s)(\S*)$/);
  return m?.[1] ?? '';
}

function useSuggestions(q: string): { label: string; hint?: string; value: string }[] {
  const { tree } = useApp();
  const tags = useAllTags();
  return useMemo(() => {
    const tok = lastToken(q);
    const neg = tok.startsWith('-') ? '-' : '';
    const t = tok.slice(neg.length).toLowerCase();
    const base = q.slice(0, q.length - tok.length);
    const done = (s: string) => `${base}${neg}${s}`;
    const quote = (s: string) => (/\s/.test(s) ? `"${s}"` : s);
    if (!t) return [];
    const colon = t.indexOf(':');
    if (colon < 0) return FILTERS.filter((f) => f.key.startsWith(t) && f.key !== t).map((f) => ({ label: neg + f.key, hint: f.hint, value: done(f.key) }));
    const key = t.slice(0, colon);
    const val = t.slice(colon + 1).replace(/^"/, '');
    if (key === 'tag')
      return tags
        // Search finds pages: a tag only files have would find nothing (Files filters those).
        .filter((x) => x.pages > 0 && x.name.startsWith(val) && x.name !== val)
        .slice(0, 6)
        .map((x) => ({ label: `${neg}tag:${x.name}`, hint: `${x.pages} page${x.pages === 1 ? '' : 's'}`, value: `${done(`tag:${x.name}`)} ` }));
    if (key === 'is') return KINDS.filter((k) => k.startsWith(val) && k !== val).map((k) => ({ label: `${neg}is:${k}`, value: `${done(`is:${k}`)} ` }));
    if (key === 'in' && val)
      return tree
        .filter((p) => p.title.toLowerCase().includes(val))
        .slice(0, 6)
        .map((p) => ({ label: `in:${p.title}`, value: `${done(`in:${quote(p.title.toLowerCase())}`)} ` }));
    if ((key === 'due' || key === 'created' || key === 'updated') && !val) {
      const month = new Date().toISOString().slice(0, 7);
      const opts = key === 'due' ? [['today', 'due today'], ['<today', 'overdue'], ['>today', 'later'], [month, 'this month']] : [['today', 'today'], ['>=yesterday', 'since yesterday'], [month, 'this month']];
      return opts.map(([v, hint]) => ({ label: `${key}:${v}`, hint, value: `${done(`${key}:${v}`)} ` }));
    }
    return [];
  }, [q, tags, tree]);
}

export function SearchResults({ q, setQ, close }: { q: string; setQ(v: string): void; close(): void }) {
  const { go, openPeek } = useApp();
  const [res, setRes] = useState<Results>({ pages: [], tasks: [], error: null });
  const [recent, setRecent] = useState<Hit[]>([]);
  const suggestions = useSuggestions(q);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      if (!q.trim()) {
        void api.recent(6).then((r) => live && setRecent(r.map((page) => ({ page, snippet: '', score: 0 }))), () => {});
        setRes({ pages: [], tasks: [], error: null });
        return;
      }
      void api.searchQuery(q, 12).then((r) => live && setRes(r), () => {});
    }, 80);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);

  // Words to mark in titles: the plain words of the query.
  const terms = q.split(/\s+/).filter((w) => w && !w.includes(':') && !w.startsWith('-') && !w.startsWith('#')).map((w) => w.replace(/"/g, ''));
  const pages = q.trim() ? res.pages : recent;

  return (
    <>
      {suggestions.length > 0 && (
        <Command.Group heading="Filters" className={paletteGroupClass}>
          {suggestions.map((s) => (
            <Command.Item key={s.value} value={`suggest-${s.value}`} onSelect={() => setQ(s.value)} className={paletteItemClass}>
              <Filter />
              <span className="font-mono text-[12.5px]">{s.label}</span>
              {s.hint && <span className="ml-auto truncate pl-3 text-[11.5px] text-faint">{s.hint}</span>}
            </Command.Item>
          ))}
        </Command.Group>
      )}
      {res.error && (
        <div className="mx-2 my-1 flex items-start gap-2 rounded-md bg-amber-soft px-2 py-1.5 text-[12.5px] text-amber" role="alert">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          {res.error}
        </div>
      )}
      {pages.length > 0 && (
        <Command.Group heading={q.trim() ? 'Pages' : 'Recent'} className={paletteGroupClass}>
          {pages.map((h) => (
            <Command.Item
              key={h.page.id}
              value={`page-${h.page.id}`}
              onSelect={() => {
                close();
                go(h.file ? { name: 'page', id: h.page.id, file: h.file.id, find: findWords(q) } : { name: 'page', id: h.page.id });
              }}
              className={`${paletteItemClass} !h-auto min-h-8 py-1`}
            >
              <PageIcon icon={h.page.icon} kind={h.page.kind} />
              <span className="min-w-0 flex-1">
                <Highlight className="block truncate" text={h.page.title || 'Untitled'} terms={terms} />
                {h.file && (
                  <span className="flex items-center gap-1 truncate text-[11.5px] text-muted-foreground">
                    <FileText className="size-3 shrink-0" /> {h.file.name}
                  </span>
                )}
                {h.snippet && <Highlight className="block truncate text-[11.5px] text-faint" text={h.snippet} terms={terms} />}
              </span>
              {h.page.tags.length > 0 && <span className="shrink-0 text-[11.5px] text-faint">{h.page.tags.slice(0, 2).map((t) => `#${t}`).join(' ')}</span>}
            </Command.Item>
          ))}
        </Command.Group>
      )}
      {res.tasks.length > 0 && (
        <Command.Group heading="Tasks" className={paletteGroupClass}>
          {res.tasks.map(({ task: t }) => (
            <Command.Item
              key={`${t.page}:${t.line ?? 'row'}`}
              value={`task-${t.page}-${t.line ?? 'row'}`}
              onSelect={() => {
                close();
                openPeek(t.page);
              }}
              className={paletteItemClass}
            >
              {t.done ? <CheckCircle2 className="text-signal" /> : <Circle className="text-muted-foreground" />}
              <Highlight className={cn('min-w-0 flex-1 truncate', t.done && 'text-faint line-through')} text={taskLabel(t.text) || 'Untitled'} terms={terms} />
              {t.due && <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{day(t.due)}</span>}
              <span className="w-32 shrink-0 truncate text-right text-[11.5px] text-faint">{t.page_title || 'Untitled'}</span>
            </Command.Item>
          ))}
        </Command.Group>
      )}
      {!q.trim() && (
        <Command.Group heading="Search filters" className={paletteGroupClass}>
          {FILTERS.map((f) => (
            <Command.Item key={f.key} value={`filter-${f.key}`} onSelect={() => setQ(f.key)} className={paletteItemClass}>
              <Filter />
              <span className="font-mono text-[12.5px]">{f.key}</span>
              <span className="ml-auto truncate pl-3 text-[11.5px] text-faint">{f.hint}</span>
            </Command.Item>
          ))}
        </Command.Group>
      )}
    </>
  );
}
