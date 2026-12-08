// pdf.js setup: the worker and the data files (CMaps for CJK text, the 14 standard fonts, wasm
// decoders, ICC profiles) ship with the app and load from its own origin, never from a CDN.
// vite.config.ts serves them at /pdfjs/ in dev and copies them into the build.

import * as pdfjsLib from 'pdfjs-dist';
import { AnnotationMode, GlobalWorkerOptions, PasswordResponses, getDocument, type PDFDocumentLoadingTask } from 'pdfjs-dist';

export { AnnotationMode, PasswordResponses };
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

/** pdf.js's viewer classes. They read the core library from `globalThis.pdfjsLib`, so it is set
 * first and the module is imported after. */
export function loadViewer() {
  (globalThis as { pdfjsLib?: typeof pdfjsLib }).pdfjsLib = pdfjsLib;
  return import('pdfjs-dist/web/pdf_viewer.mjs');
}

/** Open PDF bytes (the task's `destroy()` frees them). The bytes stay in memory; nothing is
 * written to disk. */
export function openPdf(data: ArrayBuffer): PDFDocumentLoadingTask {
  return getDocument({
    data: new Uint8Array(data),
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
    iccUrl: '/pdfjs/iccs/',
    // A PDF is untrusted input: no XFA forms (and no scripting manager in the viewer).
    enableXfa: false,
  });
}

/**
 * The viewer's labels (page aria-labels and the like) in English, without fetching locale files.
 * pdf.js's default loader fetches them over the network and falls back to English anyway.
 */
export const englishL10n = {
  getLanguage: () => 'en-US',
  getDirection: () => 'ltr' as const,
  get: async (_ids: unknown, _args?: unknown, fallback?: string) => fallback ?? '',
  translate: async () => {},
  translateOnce: async () => {},
  destroy: async () => {},
  pause: () => {},
  resume: () => {},
};
