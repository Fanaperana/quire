// Link syntax shared by the editor, the read view and the core:
// `[[page:<id>|<label>]]`, `[[file:<id>|<name>]]` (an attachment) and Obsidian-style `[[Title]]`.

export type LinkKind = 'page' | 'file' | 'title';

/** `[[page:id|label]]`, `[[file:id|name]]` or `[[Title]]`. Groups: kind, id, label | title. */
export const LINK_RE = /\[\[(?:(page|file):([^|\]\s]+)(?:\|([^\]\n]*))?|([^[\]|\n:]+))\]\]/g;

/** `![alt](asset:<id>)`: an image stored in the vault. */
export const IMAGE_RE = /!\[([^\]\n]*)\]\(asset:([a-z0-9]+)\)/g;

export interface LinkMatch {
  kind: LinkKind;
  id: string;
  label: string;
  from: number;
  to: number;
}

export function* links(text: string, offset = 0): Generator<LinkMatch> {
  for (const m of text.matchAll(LINK_RE)) {
    const from = offset + m.index!;
    const to = from + m[0].length;
    if (m[4]) yield { kind: 'title', id: m[4].trim(), label: m[4].trim(), from, to };
    else yield { kind: m[1] as 'page' | 'file', id: m[2]!, label: m[3] ?? '', from, to };
  }
}

/** Lucide paths as SVG strings, for CodeMirror widgets (plain DOM, no React). */
export const SVG = {
  page: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"/></svg>',
  title: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
  tip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>',
  warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
};

/** Page text with links reduced to their labels, for previews and snippets. */
export function plainText(body: string) {
  return body
    .replace(LINK_RE, (_m, _k, _i, label: string | undefined, title: string | undefined) => label ?? title ?? '')
    .replace(IMAGE_RE, '')
    .replace(/\{%[^%]*%\}/g, '')
    .replace(/[#*`>_~]/g, '')
    .trim();
}
