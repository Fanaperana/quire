// Print a PDF: each page is drawn at 150 dpi into an image (in memory, as a blob URL), the images
// go into a print-only block, and the system print dialog opens. Everything is removed after.

import type { PDFDocumentProxy } from 'pdfjs-dist';

const DPI = 150;

export async function printPdf(doc: PDFDocumentProxy, progress: (done: number) => void): Promise<void> {
  const urls: string[] = [];
  const root = document.createElement('div');
  root.id = 'pdf-print';
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: DPI / 72 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      await page.render({ canvas, viewport, intent: 'print' }).promise;
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
      canvas.width = canvas.height = 0;
      if (!blob) throw new Error(`Page ${n} could not be prepared for printing.`);
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const img = document.createElement('img');
      img.src = url;
      img.alt = '';
      root.append(img);
      progress(n);
    }
    await Promise.all([...root.querySelectorAll('img')].map((i) => i.decode().catch(() => {})));
    document.body.append(root);
    document.body.classList.add('printing-pdf');
    window.print();
  } finally {
    // print() returns when the dialog closes (it blocks), so cleaning up here is safe.
    document.body.classList.remove('printing-pdf');
    root.remove();
    for (const u of urls) URL.revokeObjectURL(u);
  }
}
