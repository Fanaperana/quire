// Fenced code blocks: token colours for every language `@codemirror/language-data` knows, the
// header (language name and a copy button) drawn in place of the opening fence, and the same
// colours for code inside rendered blocks (callouts), which CodeMirror does not parse.
import { HighlightStyle, LanguageDescription } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { EditorView, WidgetType } from '@codemirror/view';
import { highlightCode, tags as t } from '@lezer/highlight';

export const codeStyle = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.modifier, t.self], color: 'var(--purple)' },
  { tag: [t.string, t.special(t.string), t.character, t.regexp, t.docString], color: 'var(--green)' },
  // Not t.escape: Markdown's `\*` uses it too, and the page text must stay plain.
  { tag: t.special(t.regexp), color: 'var(--amber)' },
  { tag: [t.number, t.integer, t.float, t.bool, t.null, t.atom, t.unit, t.constant(t.variableName)], color: 'var(--amber)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.function(t.definition(t.variableName)), t.macroName], color: 'var(--blue)' },
  { tag: [t.typeName, t.className, t.namespace, t.standard(t.typeName), t.definition(t.typeName)], color: 'var(--pink)' },
  { tag: [t.tagName, t.angleBracket], color: 'var(--red)' },
  { tag: [t.attributeName, t.labelName, t.annotation], color: 'var(--amber)' },
  { tag: [t.propertyName, t.definition(t.propertyName)], color: 'var(--signal)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--faint)', fontStyle: 'italic' },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket, t.derefOperator], color: 'var(--muted-foreground)' },
  { tag: t.invalid, color: 'var(--red)', textDecoration: 'underline wavy' },
  { tag: t.inserted, color: 'var(--green)' },
  { tag: t.deleted, color: 'var(--red)' },
  { tag: t.changed, color: 'var(--amber)' },
]);

/** The language an info string names (`ts`, `rust`, `py`…), or null for plain text. */
export function findLanguage(info: string): LanguageDescription | null {
  const name = info.trim().split(/\s+/)[0] ?? '';
  if (!name) return null;
  return LanguageDescription.matchLanguageName(languages, name, true) ?? languages.find((l) => l.extensions.includes(name.toLowerCase())) ?? null;
}

/** What the header shows: the language's own name, else what the user typed. */
export function languageLabel(info: string): string {
  const word = info.trim().split(/\s+/)[0] ?? '';
  if (/^(svg|html)$/i.test(word)) return word.toUpperCase();
  return findLanguage(word)?.name ?? (word || 'Plain text');
}

const COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';

/** The Clipboard API, else the older copy command (some webviews refuse the first). */
async function copyText(text: string): Promise<boolean> {
  try {
    // It can wait forever while the window lacks focus: give it a second.
    await Promise.race([navigator.clipboard.writeText(text), new Promise((_, no) => setTimeout(no, 1000))]);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

/** A small header button that must not move the cursor or open the fences. */
export function headButton(label: string, html: string, run: (e: MouseEvent) => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pg-code-copy';
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.innerHTML = html;
  btn.addEventListener('mousedown', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    run(e);
  });
  return btn;
}

/** The header row: language name on the left, then `extra` (a Preview/Source switch), then copy. */
export function header(info: string, code: () => string, extra?: HTMLElement): HTMLElement {
  const el = document.createElement('span');
  el.className = 'pg-code-head';
  const label = document.createElement('span');
  label.className = 'pg-code-lang';
  label.textContent = languageLabel(info);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pg-code-copy';
  btn.setAttribute('aria-label', 'Copy code');
  btn.title = 'Copy code';
  btn.innerHTML = COPY;
  let timer = 0;
  btn.addEventListener('mousedown', (e) => {
    // Keep the cursor where it is: a click on copy must not open the fences for editing.
    e.preventDefault();
    e.stopPropagation();
  });
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    void copyText(code()).then((ok) => {
      btn.innerHTML = ok ? `${CHECK}<span>Copied</span>` : '<span>Copy failed</span>';
      btn.dataset.done = String(ok);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        btn.innerHTML = COPY;
        delete btn.dataset.done;
      }, 1400);
    });
  });
  if (extra) el.append(label, extra, btn);
  else el.append(label, btn);
  return el;
}

export class CodeHeadWidget extends WidgetType {
  constructor(
    readonly info: string,
    readonly code: string,
    /** Where the cursor goes when the header (not the copy button) is clicked. */
    readonly at: number,
    /** For an SVG or HTML fence shown as source: the switch back to its preview. */
    readonly toggle?: (view: EditorView) => HTMLElement,
  ) {
    super();
  }
  eq(o: CodeHeadWidget) {
    return o.info === this.info && o.code === this.code && o.at === this.at && !!o.toggle === !!this.toggle;
  }
  toDOM(view: EditorView) {
    const el = header(this.info, () => this.code, this.toggle?.(view));
    el.addEventListener('mousedown', (e) => {
      if (!view.state.facet(EditorView.editable)) return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.at } });
      view.focus();
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

/** Colour `<pre data-language>` blocks inside rendered HTML (a callout) and give each a header. */
export function decoratePre(root: HTMLElement) {
  for (const pre of root.querySelectorAll<HTMLPreElement>('pre')) {
    const info = pre.dataset.language ?? '';
    const text = pre.textContent ?? '';
    const box = document.createElement('div');
    box.className = 'pg-pre';
    pre.replaceWith(box);
    box.append(header(info, () => text), pre);
    const lang = findLanguage(info);
    if (!lang) continue;
    void lang.load().then((support) => {
      const tree = support.language.parser.parse(text);
      const out = document.createDocumentFragment();
      highlightCode(
        text,
        tree,
        codeStyle,
        (s, cls) => {
          if (!cls) return void out.append(s);
          const span = document.createElement('span');
          span.className = cls;
          span.textContent = s;
          out.append(span);
        },
        () => out.append('\n'),
      );
      pre.replaceChildren(out);
    });
  }
}
