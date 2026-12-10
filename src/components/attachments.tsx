// A page's Attachments list: each file opens on click, has the file actions on right-click and
// on its "⋯" button, and says "Not used" when no page shows it. Images show a small picture.
import { ImagePlus, MoreHorizontal, Paperclip } from 'lucide-react';
import { ActionContextMenu, ActionDropdown } from '@/components/action-menu';
import { formatBytes } from '@/components/asset-viewer';
import { useFileActions } from '@/components/file-menu';
import { SectionLabel, Tip } from '@/components/ui';
import { useState } from 'react';
import { assetUrl, type AssetInfo } from '@/lib/api';

/** Does this page text show the file? */
export function linksTo(body: string, id: string) {
  return body.includes(`asset:${id}`) || body.includes(`file:${id}`);
}

/** `body`: the page text as last saved, so the "Not used" mark follows edits on this page. */
export function AttachmentList({ pageId, body, assets, onOpen, onRemoved }: { pageId: string; body: string; assets: AssetInfo[]; onOpen(a: AssetInfo): void; onRemoved(): void }) {
  if (assets.length === 0) return null;
  return (
    <section>
      <SectionLabel right={<span className="tabular-nums">{assets.length}</span>}>Attachments</SectionLabel>
      <div className="space-y-px">
        {assets.map((a) => (
          <Row key={a.id} a={a} used={linksTo(body, a.id) || a.used_on.some((p) => p !== pageId)} onOpen={() => onOpen(a)} onRemoved={onRemoved} />
        ))}
      </div>
    </section>
  );
}

function Row({ a, used, onOpen, onRemoved }: { a: AssetInfo; used: boolean; onOpen(): void; onRemoved(): void }) {
  const actions = useFileActions(a, { onOpen, onRemoved });
  return (
    <ActionContextMenu actions={actions}>
      <div className="group flex h-8 items-center rounded-md hover:bg-hover">
        <button onClick={onOpen} className="flex h-full min-w-0 flex-1 items-center gap-2 px-2 text-left text-[13px]">
          {a.mime.startsWith('image/') ? <Thumb a={a} /> : <Paperclip className="size-4 shrink-0 text-green" />}
          <span className="min-w-0 truncate">{a.name}</span>
          {!used && (
            <Tip label="No page shows this file. Remove it, or copy its link onto a page.">
              <span className="shrink-0 rounded bg-muted px-1.5 py-px text-[11px] text-faint">Not used</span>
            </Tip>
          )}
          <span className="ml-auto shrink-0 text-[11.5px] tabular-nums text-faint">{formatBytes(a.size)}</span>
        </button>
        <ActionDropdown actions={actions} label={`Actions for ${a.name}`} align="end" className="mr-1 flex size-6 shrink-0 items-center justify-center rounded text-faint opacity-0 hover:bg-hover hover:text-foreground focus:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100">
          <MoreHorizontal className="size-4" />
        </ActionDropdown>
      </div>
    </ActionContextMenu>
  );
}

/** A small picture of an image file (decrypted in memory); the icon if it does not draw. */
function Thumb({ a }: { a: AssetInfo }) {
  const [broken, setBroken] = useState(false);
  if (broken) return <ImagePlus className="size-4 shrink-0 text-blue" />;
  return <img src={assetUrl(a.id)} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} className="size-6 shrink-0 rounded border border-border bg-muted object-cover" />;
}
