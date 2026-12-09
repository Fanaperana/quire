// A database drawn inside a page (the `{% database id="…" /%}` block), into the editor's slots.
import { Database } from 'lucide-react';
import { useEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useSlots } from '@/components/editor/slots';
import { TableEditor, TableView } from '@/components/md-table-editor';
import { api, type PageView } from '@/lib/api';
import { useApp } from '@/lib/store';
import { DatabaseView } from '@/pages/database';

function InlineDatabase({ id }: { id: string }) {
  const { version } = useApp();
  const [view, setView] = useState<PageView | null>(null);
  const [missing, setMissing] = useState(false);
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
      <div className="flex h-10 items-center gap-2 rounded-lg border border-dashed border-border px-3 text-[13px] text-faint">
        <Database className="size-4" /> This database was deleted. Click this line and remove it.
      </div>
    );
  if (!view) return <div className="h-40 rounded-lg border border-border bg-muted/40" aria-busy />;
  if (view.page.kind !== 'database') return <div className="text-[13px] text-faint">That page is not a database.</div>;
  return <DatabaseView db={view.page} rows={view.rows} inline />;
}

/** Portals one live database into every inline-database block inside `root` (the page and the
 * peek each have an editor, and each draws only its own blocks). */
export function InlineDatabases({ root, pageId, readOnly }: { root: RefObject<HTMLElement | null>; pageId: string; readOnly?: boolean }) {
  const slots = useSlots().filter((s) => root.current?.contains(s.el));
  return (
    <>
      {slots.map((s) =>
        createPortal(
          // Keep keys and clicks inside the block away from CodeMirror.
          <div onKeyDown={(e) => e.stopPropagation()} onPaste={(e) => e.stopPropagation()}>
            {s.kind === 'table' && s.replace ? readOnly ? <TableView text={s.text ?? ''} /> : <TableEditor text={s.text ?? ''} replace={s.replace} pageId={pageId} /> : <InlineDatabase id={s.id} />}
          </div>,
          s.el,
          s.kind === 'table' ? s.id : `${s.id}-${slots.indexOf(s)}`,
        ),
      )}
    </>
  );
}
