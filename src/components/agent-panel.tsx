// The Agent panel: a chat on the right that answers from the vault and writes pages, through
// Claude Code (default) or Ollama (Settings → Agents). The chat lives in memory only: it ends
// when the vault locks. Each change shows the page with Undo (a new page goes to the trash,
// after asking) or History (an edited page: the version before the agent is kept).
import { listen } from '@tauri-apps/api/event';
import { ArrowUp, Check, CircleAlert, FilePlus2, History, Loader2, RotateCcw, Sparkles, Square, Undo2, X } from 'lucide-react';
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { HistoryDialog } from '@/components/history-dialog';
import { Tip } from '@/components/ui';
import { api, type AgentEvent, type AgentPageRef, type AgentStatus, type Page } from '@/lib/api';
import { useConfirm } from '@/lib/confirm';
import { useApp } from '@/lib/store';
import { cn, message } from '@/lib/utils';

interface ToolStep {
  id: string;
  name: string;
  input: Record<string, unknown>;
  state: 'running' | 'ok' | 'failed';
  write: boolean;
  page: AgentPageRef | null;
  undone?: boolean;
}

type Part = { kind: 'text'; text: string } | { kind: 'tool'; step: ToolStep };

type Message = { role: 'user'; text: string } | { role: 'agent'; parts: Part[]; error?: string; done: boolean };

/** What a tool did, in words. */
function toolLabel(s: ToolStep, title: (id: string) => string): string {
  const q = (k: string) => (typeof s.input[k] === 'string' ? (s.input[k] as string) : '');
  switch (s.name) {
    case 'search_pages':
      return `Searched “${q('query')}”`;
    case 'list_pages':
      return 'Listed pages';
    case 'read_page':
      return `Read ${title(q('id')) || 'a page'}`;
    case 'list_tasks':
      return 'Listed tasks';
    case 'quire_guide':
      return 'Read the writing guide';
    case 'create_page':
      return `Created ${s.page?.title || q('title') || 'a page'}`;
    case 'update_page':
      return `Edited ${s.page?.title || title(q('id')) || 'a page'}`;
    case 'set_task':
      return 'Ticked a task';
    case 'add_row':
      return `Added a row${s.page?.title ? `: ${s.page.title}` : ''}`;
    case 'update_row':
      return `Updated a row${s.page?.title ? `: ${s.page.title}` : ''}`;
    case 'trash_page':
      return `Moved ${title(q('id')) || 'a page'} to the trash`;
    default:
      return s.name;
  }
}

/** Inline Markdown the agent uses: page links, **bold**, `code`. */
function Inline({ text, open }: { text: string; open(id: string): void }) {
  const out: ReactNode[] = [];
  // Bold may hold a link, and a link title may hold bold: `**[[page:a|A]]**`, `[[page:a|**A**]]`.
  const re = /\[\[page:([^|\]]+)\|([^\]]*)\]\]|\*\*((?:(?!\*\*).)+)\*\*|`([^`]+)`/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    if (m[1]) {
      const id = m[1];
      const label = (m[2] ?? '').replace(/\*\*|__|`/g, '').trim();
      out.push(
        <button key={m.index} onClick={() => open(id)} className="rounded-sm px-0.5 font-medium text-signal underline decoration-signal/30 underline-offset-2 hover:decoration-signal">
          {label || 'Untitled'}
        </button>,
      );
    } else if (m[3])
      out.push(
        <b key={m.index} className="font-semibold">
          <Inline text={m[3]} open={open} />
        </b>,
      );
    else if (m[4]) out.push(<code key={m.index} className="rounded bg-muted px-1 font-mono text-[12px]">{m[4]}</code>);
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

/** The agent's text: paragraphs, list items and headings, with inline Markdown. */
function Prose({ text, open }: { text: string; open(id: string): void }) {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5">
      {lines.map((raw, i) => {
        const line = raw.trimEnd();
        if (!line.trim()) return null;
        const item = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
        const head = /^#{1,4}\s+(.*)$/.exec(line);
        if (item)
          return (
            <div key={i} className="flex gap-2 pl-1">
              <span className="mt-[9px] size-1 shrink-0 rounded-full bg-faint" />
              <span className="min-w-0">
                <Inline text={item[1] ?? ''} open={open} />
              </span>
            </div>
          );
        if (head)
          return (
            <div key={i} className="pt-1 font-semibold">
              <Inline text={head[1] ?? ''} open={open} />
            </div>
          );
        return (
          <p key={i}>
            <Inline text={line} open={open} />
          </p>
        );
      })}
    </div>
  );
}

function ToolRow({ step, title, open, onUndo, onHistory }: { step: ToolStep; title(id: string): string; open(id: string): void; onUndo(s: ToolStep): void; onHistory(id: string): void }) {
  const Icon = step.state === 'running' ? Loader2 : step.state === 'failed' ? CircleAlert : step.write ? FilePlus2 : Check;
  return (
    <div className={cn('flex min-h-6 items-center gap-1.5 rounded-md text-[12px]', step.write && step.state === 'ok' ? 'bg-muted/60 px-1.5 py-1' : 'text-faint')}>
      <Icon className={cn('size-3.5 shrink-0', step.state === 'running' && 'animate-spin', step.state === 'failed' && 'text-red', step.write && step.state === 'ok' && 'text-signal')} />
      {step.page && !step.undone ? (
        <button onClick={() => open(step.page!.id)} className="min-w-0 truncate text-left text-foreground hover:underline">
          {toolLabel(step, title)}
        </button>
      ) : (
        <span className={cn('min-w-0 truncate', step.undone && 'line-through')}>{toolLabel(step, title)}</span>
      )}
      <span className="flex-1" />
      {step.page && !step.undone && step.page.created && (
        <Tip label="Move this page to the trash">
          <button onClick={() => onUndo(step)} className="flex h-5 items-center gap-1 rounded px-1 text-muted-foreground hover:bg-hover hover:text-foreground">
            <Undo2 className="size-3" /> Undo
          </button>
        </Tip>
      )}
      {step.page && !step.undone && !step.page.created && (
        <Tip label="See and restore the version before this change">
          <button onClick={() => onHistory(step.page!.id)} className="flex h-5 items-center gap-1 rounded px-1 text-muted-foreground hover:bg-hover hover:text-foreground">
            <History className="size-3" /> History
          </button>
        </Tip>
      )}
    </div>
  );
}

const BACKEND_NAME = { claude_code: 'Claude Code', ollama: 'Ollama' } as const;

export function AgentPanel({ open, onClose }: { open: boolean; onClose(): void }) {
  const { route, byId, go, change } = useApp();
  const confirm = useConfirm();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [model, setModel] = useState('');
  const [history, setHistory] = useState<Page | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  const title = useCallback((id: string) => byId.get(id)?.title ?? '', [byId]);
  const openPage = useCallback((id: string) => go({ name: 'page', id }), [go]);

  useEffect(() => {
    if (!open) return;
    void api.agentStatus().then(setStatus, () => setStatus(null));
    void api.settings().then((s) => setModel(s.agent_backend === 'ollama' ? s.ollama_model : s.claude_model), () => {});
    input.current?.focus();
  }, [open]);

  // Each event updates the last (agent) message.
  useEffect(() => {
    const off = listen<AgentEvent>('agent', ({ payload: ev }) => {
      setMessages((ms) => {
        const last = ms[ms.length - 1];
        if (!last || last.role !== 'agent' || last.done) return ms;
        const parts = [...last.parts];
        if (ev.kind === 'text') {
          const tail = parts[parts.length - 1];
          if (tail?.kind === 'text') parts[parts.length - 1] = { kind: 'text', text: tail.text + ev.text };
          else parts.push({ kind: 'text', text: ev.text });
        } else if (ev.kind === 'tool') {
          parts.push({ kind: 'tool', step: { id: ev.id, name: ev.name, input: ev.input ?? {}, state: 'running', write: false, page: null } });
        } else if (ev.kind === 'tool_done') {
          const i = parts.findIndex((p) => p.kind === 'tool' && p.step.id === ev.id);
          if (i >= 0) {
            const p = parts[i] as { kind: 'tool'; step: ToolStep };
            parts[i] = { kind: 'tool', step: { ...p.step, state: ev.ok ? 'ok' : 'failed', write: ev.write, page: ev.page } };
          }
        } else {
          setBusy(false);
          // Steps still running when the turn ended did not finish.
          const closed = parts.map((p) => (p.kind === 'tool' && p.step.state === 'running' ? { kind: 'tool' as const, step: { ...p.step, state: 'failed' as const } } : p));
          return [...ms.slice(0, -1), { ...last, parts: closed, done: true, error: ev.error ?? undefined }];
        }
        return [...ms.slice(0, -1), { ...last, parts }];
      });
    });
    return () => void off.then((f) => f());
  }, []);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const send = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    setDraft('');
    setBusy(true);
    setMessages((ms) => [...ms, { role: 'user', text }, { role: 'agent', parts: [], done: false }]);
    try {
      await api.agentSend(text, route.name === 'page' ? route.id : null);
    } catch (err) {
      setBusy(false);
      setMessages((ms) => [...ms.slice(0, -1), { role: 'agent', parts: [], done: true, error: message(err) }]);
    }
  };

  const newChat = () => {
    void api.agentReset();
    setMessages([]);
    setBusy(false);
    input.current?.focus();
  };

  const undo = async (s: ToolStep) => {
    if (!s.page) return;
    const ok = await confirm({ title: `Move “${s.page.title || 'Untitled'}” to the trash?`, body: 'The agent made this page. You can restore it from the trash.', action: 'Move to trash' });
    if (!ok) return;
    const r = await change({ op: 'trash_page', id: s.page.id }, 'Moved to the trash');
    if (r === undefined) return;
    setMessages((ms) => ms.map((m) => (m.role === 'agent' ? { ...m, parts: m.parts.map((p) => (p.kind === 'tool' && p.step.id === s.id ? { kind: 'tool', step: { ...p.step, undone: true } } : p)) } : m)));
  };

  const showHistory = (id: string) => void api.page(id).then((v) => setHistory(v.page), () => {});

  const backend = status?.backend ?? 'claude_code';
  const missing = !status ? null : backend === 'claude_code' && !status.claude ? 'Claude Code is not installed. Install it from claude.com/code and sign in once with `claude`, or pick Ollama in Settings → Agents.' : backend === 'ollama' && !status.ollama ? 'Ollama does not answer. Start Ollama, or check its address in Settings → Agents.' : backend === 'ollama' && !model ? 'Pick an Ollama model in Settings → Agents.' : null;

  return (
    <aside aria-label="Agent" hidden={!open} className="flex h-full w-[380px] shrink-0 flex-col border-l border-border bg-background">
      <header className="flex h-11 shrink-0 items-center gap-1.5 border-b border-border px-3">
        <Sparkles className="size-4 text-signal" />
        <span className="text-[13px] font-medium">Agent</span>
        <button onClick={() => go({ name: 'settings', tab: 'agents' })} className="truncate rounded px-1 text-[11.5px] text-faint hover:bg-hover hover:text-foreground">
          {BACKEND_NAME[backend]}
          {model ? ` · ${model}` : ''}
        </button>
        <span className="flex-1" />
        <Tip label="New chat">
          <button aria-label="New chat" onClick={newChat} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground">
            <RotateCcw className="size-3.5" />
          </button>
        </Tip>
        <Tip label="Close (Ctrl+J)">
          <button aria-label="Close the agent" onClick={onClose} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground">
            <X className="size-4" />
          </button>
        </Tip>
      </header>

      <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3 text-[13px] leading-relaxed">
        {messages.length === 0 && (
          <div className="space-y-2 pt-6 text-center text-[12.5px] text-faint">
            <Sparkles className="mx-auto size-5" />
            <div>Ask about your notes, or ask for a new page.</div>
            <div className="flex flex-col items-center gap-1 pt-2">
              {['What did I write this week?', 'Summarise the open page', 'Make a page with my open tasks'].map((s) => (
                <button key={s} onClick={() => (setDraft(s), input.current?.focus())} className="rounded-md border border-border px-2 py-1 text-muted-foreground hover:bg-hover hover:text-foreground">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === 'user' ? (
            <div key={i} className="ml-8 whitespace-pre-wrap rounded-lg bg-muted px-2.5 py-1.5">
              {m.text}
            </div>
          ) : (
            <div key={i} className="space-y-1.5">
              {m.parts.map((p, j) => (
                <Fragment key={j}>{p.kind === 'text' ? <Prose text={p.text} open={openPage} /> : <ToolRow step={p.step} title={title} open={openPage} onUndo={(s) => void undo(s)} onHistory={showHistory} />}</Fragment>
              ))}
              {!m.done && m.parts.length === 0 && <Loader2 className="size-3.5 animate-spin text-faint" />}
              {m.error && (
                <div className="flex gap-1.5 rounded-md bg-red/10 px-2 py-1.5 text-[12px] text-red">
                  <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                  <span className="min-w-0 break-words">{m.error}</span>
                </div>
              )}
            </div>
          ),
        )}
      </div>

      <div className="shrink-0 border-t border-border p-2">
        {missing && <div className="mb-2 rounded-md bg-amber/10 px-2 py-1.5 text-[12px] text-amber">{missing}</div>}
        <div className="flex items-end gap-1.5 rounded-lg border border-border px-2 py-1.5 focus-within:border-signal/50">
          <textarea
            ref={input}
            aria-label="Message the agent"
            rows={Math.min(6, Math.max(1, draft.split('\n').length))}
            value={draft}
            placeholder={route.name === 'page' ? 'Ask about this page or your notes…' : 'Ask about your notes…'}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            className="max-h-36 min-h-6 flex-1 resize-none bg-transparent text-[13px] leading-6 outline-none placeholder:text-faint"
          />
          {busy ? (
            <Tip label="Stop">
              <button aria-label="Stop" onClick={() => void api.agentStop()} className="flex size-6 items-center justify-center rounded-md bg-foreground text-background">
                <Square className="size-3 fill-current" />
              </button>
            </Tip>
          ) : (
            <button aria-label="Send" disabled={!draft.trim()} onClick={() => void send()} className="flex size-6 items-center justify-center rounded-md bg-signal text-white disabled:opacity-40">
              <ArrowUp className="size-3.5" />
            </button>
          )}
        </div>
        <div className="mt-1.5 px-1 text-[11px] text-faint">{backend === 'ollama' ? 'Ollama runs on this PC: your notes stay here.' : 'Claude Code sends the notes it reads to Anthropic. It can only use Quire, nothing else on this PC.'}</div>
      </div>
      {history && <HistoryDialog page={history} open onOpenChange={(o) => !o && setHistory(null)} />}
    </aside>
  );
}
