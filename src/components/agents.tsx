// Settings → Agents: the local MCP server and the tokens that let agents read or write pages.
import { Bot, Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Button, Dialog, Field, Input, Pill, Select, Switch } from '@/components/ui';
import { api, type AppSettings, type McpInfo, type PageSummary, type TokenInfo } from '@/lib/api';
import { useApp } from '@/lib/store';
import { useToast } from '@/lib/toast';
import { message, relative } from '@/lib/utils';

/** Pages in tree order with their depth, for the scope picker. */
function ordered(tree: PageSummary[]) {
  const kids = new Map<string | null, PageSummary[]>();
  for (const p of tree) kids.set(p.parent, [...(kids.get(p.parent) ?? []), p]);
  const out: { page: PageSummary; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const p of kids.get(parent) ?? []) {
      out.push({ page: p, depth });
      walk(p.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function AgentsSection({ settings, save }: { settings: AppSettings | null; save(s: AppSettings): Promise<void> }) {
  const { tree, byId } = useApp();
  const toast = useToast();
  const [info, setInfo] = useState<McpInfo | null>(null);
  const [tokens, setTokens] = useState<TokenInfo[]>([]);
  const [creating, setCreating] = useState(false);
  const [made, setMade] = useState<{ info: TokenInfo; secret: string } | null>(null);
  const [revoke, setRevoke] = useState<TokenInfo | null>(null);

  const load = () => {
    void api.mcpInfo().then(setInfo, () => {});
    void api.tokens().then(setTokens, () => {});
  };
  useEffect(load, [settings?.mcp_enabled, settings?.mcp_port]);

  const scopeText = (t: TokenInfo) => (t.scope.root ? `${byId.get(t.scope.root)?.title || 'a page'} and below` : 'Whole vault');

  return (
    <>
      <div className="flex h-10 items-center gap-3 text-[13px]">
        <span className="flex-1">
          Let agents (Claude Code, Claude Desktop, other MCP clients on this computer) read and write pages
          {info && settings?.mcp_enabled && <span className="block font-mono text-[11.5px] text-faint">{info.url}</span>}
        </span>
        <Switch label="MCP server" checked={!!settings?.mcp_enabled} disabled={!settings} onChange={(v) => settings && void save({ ...settings, mcp_enabled: v }).then(load)} />
      </div>
      {info?.error && <div className="mb-2 rounded-md bg-red-soft p-2 text-[12.5px] text-red">{info.error}</div>}
      <div className="mt-2 flex h-6 items-center text-[11.5px] font-medium text-faint">
        <span className="flex-1">Access tokens</span>
        <Button size="sm" className="h-6" onClick={() => setCreating(true)}>
          <Plus /> New token…
        </Button>
      </div>
      {tokens.length === 0 ? (
        <p className="py-2 text-[12.5px] text-muted-foreground">No tokens. An agent needs a token to connect; each token sees only the pages you choose.</p>
      ) : (
        <div className="space-y-px">
          {tokens.map((t) => (
            <div key={t.id} className="flex h-9 items-center gap-2 rounded-md px-1 text-[13px] hover:bg-hover">
              <Bot className="size-4 shrink-0 text-purple" />
              <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
              <span className="max-w-48 truncate text-[12px] text-muted-foreground">{scopeText(t)}</span>
              <Pill tone={t.scope.write ? 'amber' : 'blue'}>{t.scope.write ? 'read-write' : 'read-only'}</Pill>
              <span className="shrink-0 whitespace-nowrap text-right text-[11.5px] text-faint">{t.last_used ? `used ${relative(t.last_used)}` : 'never used'}</span>
              <Button variant="ghost" size="icon-sm" aria-label={`Revoke ${t.name}`} onClick={() => setRevoke(t)}>
                <Trash2 />
              </Button>
            </div>
          ))}
        </div>
      )}
      <CreateToken
        open={creating}
        pages={ordered(tree)}
        onClose={() => setCreating(false)}
        onMade={(r) => {
          setCreating(false);
          setMade(r);
          load();
        }}
      />
      <Dialog open={!!made} onOpenChange={(o) => !o && setMade(null)} title="Token created" description="Copy it now: it is shown once. Anyone with it can use the access you chose while the vault is unlocked." width={560}>
        {made && info && (
          <div className="space-y-3">
            <Copyable label="Token" text={made.secret} />
            <Copyable label="Add to Claude Code" text={`claude mcp add --transport http quire ${info.url} --header "Authorization: Bearer ${made.secret}"`} />
            <div className="flex justify-end">
              <Button variant="primary" size="md" onClick={() => setMade(null)}>
                Done
              </Button>
            </div>
          </div>
        )}
      </Dialog>
      <Dialog open={!!revoke} onOpenChange={(o) => !o && setRevoke(null)} title={`Revoke "${revoke?.name ?? ''}"?`}>
        <p className="mb-4 text-[13px] text-muted-foreground">An agent using this token loses access at its next request.</p>
        <div className="flex justify-end gap-2">
          <Button size="md" onClick={() => setRevoke(null)}>
            Cancel
          </Button>
          <Button
            size="md"
            className="bg-red text-white hover:brightness-95"
            onClick={() => {
              const t = revoke;
              setRevoke(null);
              if (t) void api.revokeToken(t.id).then(() => (toast('Token revoked'), load()), (e) => toast(message(e), 'error'));
            }}
          >
            Revoke
          </Button>
        </div>
      </Dialog>
    </>
  );
}

function Copyable({ label, text }: { label: string; text: string }) {
  const toast = useToast();
  return (
    <Field label={label}>
      <div className="flex items-start gap-1.5 rounded-md border border-border bg-muted p-2">
        <code className="min-w-0 flex-1 select-all break-all font-mono text-[12px]">{text}</code>
        <Button variant="ghost" size="icon-sm" aria-label={`Copy ${label.toLowerCase()}`} onClick={() => void navigator.clipboard.writeText(text).then(() => toast('Copied'))}>
          <Copy />
        </Button>
      </div>
    </Field>
  );
}

function CreateToken({ open, pages, onClose, onMade }: { open: boolean; pages: { page: PageSummary; depth: number }[]; onClose(): void; onMade(r: { info: TokenInfo; secret: string }): void }) {
  const [name, setName] = useState('Claude');
  const [root, setRoot] = useState('');
  const [write, setWrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (open) (setName('Claude'), setRoot(''), setWrite(false), setError(''), setBusy(false));
  }, [open]);
  const options = useMemo(() => pages.map(({ page, depth }) => ({ id: page.id, label: `${'  '.repeat(depth)}${page.title || 'Untitled'}` })), [pages]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Give the token a name.');
    setBusy(true);
    try {
      onMade(await api.createToken(name.trim(), root || null, write));
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="New access token" description="The agent sees only what you allow here.">
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <Field label="Name" hint="Shown in the activity log next to every change the agent makes.">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Pages">
          <Select value={root} onChange={(e) => setRoot(e.target.value)}>
            <option value="">The whole vault</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label} (and below)
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Access">
          <Select value={write ? 'write' : 'read'} onChange={(e) => setWrite(e.target.value === 'write')}>
            <option value="read">Read only: search, read pages and tasks</option>
            <option value="write">Read and write: also create and edit pages, rows and tasks</option>
          </Select>
        </Field>
        <div className="min-h-5 text-[12px] text-red">{error}</div>
        <div className="flex justify-end gap-2">
          <Button size="md" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="md" disabled={busy}>
            <KeyRound /> Create token
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
