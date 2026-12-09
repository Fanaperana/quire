// The find bar: words, previous and next match, match case, whole words, and the match count.

import { ChevronDown, ChevronUp } from 'lucide-react';
import type { RefObject } from 'react';
import { cn } from '@/lib/utils';
import { Button, Input } from '../ui';
import type { Matches } from './use-pdf-viewer';

export interface FindState {
  open: boolean;
  query: string;
  caseSensitive: boolean;
  entireWord: boolean;
}

export type FindType = '' | 'again' | 'casesensitivitychange' | 'entirewordchange';

export function FindBar({
  input,
  find,
  matches,
  onChange,
  onRun,
}: {
  input: RefObject<HTMLInputElement | null>;
  find: FindState;
  matches: Matches;
  onChange(patch: Partial<FindState>): void;
  onRun(type: FindType, opts?: Partial<FindState> & { previous?: boolean }): void;
}) {
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3 text-[12.5px]" role="search">
      <Input
        ref={input}
        aria-label="Find text"
        placeholder="Find in the PDF…"
        value={find.query}
        onChange={(e) => {
          onChange({ query: e.target.value });
          onRun('', { query: e.target.value });
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onRun('again', { previous: e.shiftKey });
          }
        }}
        className={cn('h-7 w-64', matches.notFound && find.query && 'border-red')}
      />
      <Button variant="ghost" size="icon-sm" aria-label="Previous match" onClick={() => onRun('again', { previous: true })}>
        <ChevronUp />
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="Next match" onClick={() => onRun('again')}>
        <ChevronDown />
      </Button>
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={find.caseSensitive} onChange={(e) => (onChange({ caseSensitive: e.target.checked }), onRun('casesensitivitychange', { caseSensitive: e.target.checked }))} />
        Match case
      </label>
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={find.entireWord} onChange={(e) => (onChange({ entireWord: e.target.checked }), onRun('entirewordchange', { entireWord: e.target.checked }))} />
        Whole words
      </label>
      <span className="ml-auto tabular-nums text-muted-foreground" aria-live="polite">
        {!find.query ? '' : matches.total ? `${matches.current} of ${matches.total}` : matches.notFound ? 'Not found' : 'Searching…'}
      </span>
    </div>
  );
}
