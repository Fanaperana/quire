// The actions on an attachment wherever it is listed (a page's Attachments, the Files screen):
// open, save a copy, copy its link, go to its page, and move it to the trash (after a confirm).
import { ArrowUpRight, Download, Eye, Link2, Trash2 } from 'lucide-react';
import type { MenuAction } from '@/components/action-menu';
import { useSaveAsset } from '@/components/asset-viewer';
import type { AssetInfo } from '@/lib/api';
import { useConfirm } from '@/lib/confirm';
import { useApp } from '@/lib/store';
import { useToast } from '@/lib/toast';

/** The text that shows a file on a page: an image, or a link to any other file. */
export function fileLink(a: { id: string; name: string; mime: string }) {
  return a.mime.startsWith('image/') ? `![${a.name.replace(/[[\]]/g, '')}](asset:${a.id})` : `[[file:${a.id}|${a.name.replace(/[\]|]/g, ' ')}]]`;
}

/** Ask, then move the file to the trash. Resolves true when it was moved. */
export function useRemoveFile() {
  const { change } = useApp();
  const confirm = useConfirm();
  return async (a: AssetInfo) => {
    const ok = await confirm({
      title: `Remove "${a.name}"?`,
      body:
        a.used_on.length > 0
          ? `It is shown on ${a.used_on.length === 1 ? 'a page' : `${a.used_on.length} pages`}, and stops showing there. It goes to the trash, where you can restore it.`
          : 'It goes to the trash, where you can restore it.',
      action: 'Move to trash',
    });
    if (!ok) return false;
    return (await change({ op: 'trash_asset', asset: a.id }, 'Moved to trash')) !== undefined;
  };
}

export function useFileActions(a: AssetInfo, { onOpen, onRemoved, showPage }: { onOpen(): void; onRemoved?(): void; showPage?: boolean }): MenuAction[] {
  const { go } = useApp();
  const toast = useToast();
  const saveAsset = useSaveAsset();
  const remove = useRemoveFile();
  const page = a.page;
  return [
    { label: 'Open', icon: Eye, run: onOpen },
    { label: 'Save a decrypted copy', icon: Download, run: () => void saveAsset(a) },
    {
      label: 'Copy link for a page',
      icon: Link2,
      run: () => void navigator.clipboard.writeText(fileLink(a)).then(() => toast('Link copied. Paste it on any page.')),
    },
    ...(showPage && page ? [{ label: 'Go to its page', icon: ArrowUpRight, run: () => go({ name: 'page', id: page }) }] : []),
    { label: 'Remove', icon: Trash2, danger: true, run: () => void remove(a).then((ok) => ok && onRemoved?.()) },
  ];
}
