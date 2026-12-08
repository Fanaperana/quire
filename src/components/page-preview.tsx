// A 320 px preview of a page: icon, title, where it lives, its properties (for a database row)
// and the first lines of its text. Shown when the pointer rests on a link to the page.
import { ArrowUpRight, Database, PanelRight } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { HoverPreview } from '@/components/shell';
import { PropValueView } from '@/components/props';
import { TagPill } from '@/components/ui';
import { plainText } from '@/components/editor/links';
import { api, type PageView } from '@/lib/api';
import { PageIcon } from '@/lib/icons';
import { useApp } from '@/lib/store';
import { modKey, relative } from '@/lib/utils';

export function PagePreview({ id }: { id: string }) {
  const { version } = useApp();
  const [view, setView] = useState<PageView | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let live = true;
    api.page(id).then(
      (v) => live && setView(v),
      () => live && setMissing(true),
    );
    return () => {
      live = false;
    };
  }, [id, version]);

  if (missing) return <div className="p-3 text-faint">This page was deleted.</div>;
  if (!view) return <div className="h-[132px] p-3 text-faint">Loading…</div>;
  const { page, path, database, rows } = view;
  const where = path.slice(0, -1).map((p) => p.title || 'Untitled');
  const text = plainText(page.body)
    .replace(/^\s*[-*+] \[[xX]\] /gm, '☑ ')
    .replace(/^\s*[-*+] \[ \] /gm, '☐ ')
    .replace(/^\s*[-*+] /gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .slice(0, 280);
  const props = database ? database.schema.filter((c) => page.props[c.id] != null && page.props[c.id] !== '').slice(0, 4) : [];
  return (
    <div className="space-y-2 p-3">
      <div className="flex items-start gap-2">
        <PageIcon icon={page.icon} kind={page.kind} className="mt-0.5 size-4" />
        <div className="min-w-0 flex-1">
          <div className="font-medium leading-snug">{page.title || 'Untitled'}</div>
          <div className="truncate text-[11.5px] text-faint">
            {where.length > 0 ? `${where.join(' / ')} · ` : ''}edited {relative(page.updated_at)}
          </div>
        </div>
      </div>
      {page.tags.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {page.tags.slice(0, 6).map((t) => (
            <TagPill key={t} tag={t} />
          ))}
        </div>
      )}
      {props.length > 0 && (
        <div className="space-y-1">
          {props.map((c) => (
            <div key={c.id} className="flex h-5 items-center gap-2 text-[12px]">
              <span className="w-20 shrink-0 truncate text-muted-foreground">{c.name}</span>
              <span className="flex min-w-0 overflow-hidden">
                <PropValueView def={c} value={page.props[c.id]} />
              </span>
            </div>
          ))}
        </div>
      )}
      {page.kind === 'database' ? (
        <p className="flex items-center gap-1.5 text-muted-foreground">
          <Database className="size-3.5" /> {rows.length === 1 ? '1 row' : `${rows.length} rows`}, {page.schema.length} columns
        </p>
      ) : (
        <p className="line-clamp-5 whitespace-pre-line text-muted-foreground">{text || 'Empty page'}</p>
      )}
      <div className="flex items-center gap-3 whitespace-nowrap border-t border-border pt-2 text-[11px] text-faint">
        <span className="flex items-center gap-1">
          <PanelRight className="size-3" /> Click: side peek
        </span>
        <span className="flex items-center gap-1">
          <ArrowUpRight className="size-3" /> {modKey}+click: full page
        </span>
      </div>
    </div>
  );
}

/** Wrap something that names a page to show its preview on hover. */
export function PageHover({ id, children, side = 'right' }: { id: string; children: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left' }) {
  return (
    <HoverPreview side={side} card={() => <PagePreview id={id} />}>
      {children}
    </HoverPreview>
  );
}

/** The preview card floating next to a link chip in the editor (plain DOM chips, no Radix trigger). */
export function FloatingPreview({ id, rect, onEnter, onLeave }: { id: string; rect: DOMRect; onEnter(): void; onLeave(): void }) {
  const width = 320;
  const left = Math.min(window.innerWidth - width - 12, Math.max(12, rect.left));
  const below = rect.bottom + 8 + 240 < window.innerHeight;
  const style = below ? { left, top: rect.bottom + 6, width } : { left, bottom: window.innerHeight - rect.top + 6, width };
  return (
    <div onMouseEnter={onEnter} onMouseLeave={onLeave} style={style} className="fixed z-50 overflow-hidden rounded-lg border border-border bg-popover text-[12.5px] shadow-xl animate-in fade-in zoom-in-95">
      <PagePreview id={id} />
    </div>
  );
}
