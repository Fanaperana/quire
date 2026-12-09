// Reads the text layer of PDFs for search. pdf.js already runs in the window, so the text is read
// here and stored encrypted in the vault (asset_set_text); the Rust core never parses PDFs.
// Load this module with a dynamic import: it pulls in pdf.js.

import type { PDFDocumentProxy } from 'pdfjs-dist';
import { api } from '@/lib/api';
import { openPdf } from './pdfjs';

/** Matches the core's cap (MAX_TEXT_CHARS); reading stops there. */
const MAX_CHARS = 1_000_000;

/** The text of an open document: one line per text line, a blank line between pages. */
export async function documentText(doc: PDFDocumentProxy): Promise<string> {
  let out = '';
  for (let n = 1; n <= doc.numPages && out.length < MAX_CHARS; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    for (const item of content.items) {
      if (!('str' in item)) continue;
      out += item.str;
      if (item.hasEOL) out += '\n';
    }
    out += '\n\n';
    page.cleanup();
  }
  return out.slice(0, MAX_CHARS).trim();
}

/** Read and store the text of one attachment. A locked PDF is left for the viewer, which can
 * read it once the password is typed; a damaged one is stored as "no text" so it is not retried.
 * Any other failure (the worker stopped, say) is left for the next pass. */
async function indexOne({ id, blob }: { id: string; blob: string }): Promise<void> {
  const task = openPdf(await api.assetBytes(id));
  task.onPassword = () => void task.destroy();
  try {
    const doc = await task.promise;
    await api.setAssetText(id, blob, await documentText(doc));
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === 'InvalidPDFException' || name === 'FormatError') await api.setAssetText(id, blob, '').catch(() => {});
  } finally {
    void task.destroy();
  }
}

let running: Promise<void> | null = null;
let again = false;

/** Read the text of every PDF that has none yet, one at a time. Safe to call often: a call
 * during a run makes one more pass after it. */
export function indexPdfText(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      const unread = await api.assetsWithoutText().catch(() => []);
      for (const a of unread) await indexOne(a).catch(() => {});
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}
