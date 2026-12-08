// Settings: the vault, security (passphrase, auto-lock), appearance, and the activity log.
import { Activity, FolderOpen, HardDrive, KeyRound, Lock, Monitor, Palette, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { AgentsSection } from '@/components/agents';
import { formatBytes } from '@/components/asset-viewer';
import { PageFrame } from '@/components/shell';
import { Button, Dialog, Field, Input, Prop, Select } from '@/components/ui';
import { api, type AppSettings, type AuditEntry } from '@/lib/api';
import { setTheme, storedTheme, type Theme } from '@/lib/theme';
import { useApp } from '@/lib/store';
import { useToast } from '@/lib/toast';
import { day, message, relative } from '@/lib/utils';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-card p-4">
      <h2 className="mb-2 font-heading text-[13px] font-bold">{title}</h2>
      {children}
    </section>
  );
}

const OPS: Record<string, string> = {
  'page.create': 'Created a page',
  'page.update': 'Edited a page',
  'page.move': 'Moved a page',
  'page.duplicate': 'Duplicated a page',
  'page.trash': 'Moved a page to the trash',
  'page.restore': 'Restored a page',
  'page.purge': 'Deleted a page for good',
  'task.set': 'Ticked a task',
  'asset.add': 'Attached a file',
  'asset.export': 'Saved a decrypted copy',
  'passphrase.change': 'Changed the passphrase',
  'token.create': 'Created an agent token',
  'token.revoke': 'Revoked an agent token',
};

export function SettingsScreen() {
  const { info, version, lock } = useApp();
  const toast = useToast();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [theme, setThemeState] = useState<Theme>(storedTheme());
  const [passOpen, setPassOpen] = useState(false);

  useEffect(() => {
    void api.settings().then(setSettings, () => {});
  }, []);
  useEffect(() => {
    void api.audit(30).then(setAudit, () => {});
  }, [version]);

  const save = async (s: AppSettings) => {
    setSettings(s);
    try {
      await api.setSettings(s);
    } catch (e) {
      toast(message(e), 'error');
    }
  };

  return (
    <PageFrame title="Settings">
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-[720px] space-y-4">
          <Section title="Vault">
            <Prop icon={HardDrive} label="Name">
              {info.name}
            </Prop>
            <Prop icon={FolderOpen} label="Folder">
              <span className="truncate font-mono text-[12px]" title={info.dir}>
                {info.dir}
              </span>
            </Prop>
            <Prop icon={Activity} label="Contents">
              <span className="tabular-nums">
                {info.pages} pages · {info.attachments} attachments · {formatBytes(info.disk_bytes)} on disk
              </span>
            </Prop>
            <Prop icon={Monitor} label="This device">
              <span className="font-mono text-[12px]">{info.device}</span>
            </Prop>
            <Prop icon={ShieldCheck} label="Encryption">
              <span className="text-muted-foreground">XChaCha20-Poly1305 per page, key wrapped with Argon2id</span>
            </Prop>
            {info.warnings.map((w) => (
              <div key={w} className="mt-2 flex items-start gap-2 rounded-md bg-amber-soft p-2 text-[12.5px] text-amber">
                <TriangleAlert className="mt-px size-4 shrink-0" /> {w}
              </div>
            ))}
          </Section>

          <Section title="Security">
            <div className="flex h-10 items-center gap-3 text-[13px]">
              <span className="flex-1">Passphrase</span>
              <Button size="sm" onClick={() => setPassOpen(true)}>
                <KeyRound /> Change…
              </Button>
            </div>
            <div className="flex h-10 items-center gap-3 text-[13px]">
              <span className="flex-1">Lock when idle for</span>
              <Select
                aria-label="Auto-lock"
                className="w-48"
                value={settings?.auto_lock_minutes ?? 15}
                disabled={!settings}
                onChange={(e) => settings && void save({ ...settings, auto_lock_minutes: Number(e.target.value) })}
              >
                {[5, 15, 30, 60, 240].map((m) => (
                  <option key={m} value={m}>
                    {m < 60 ? `${m} minutes` : `${m / 60} hour${m > 60 ? 's' : ''}`}
                  </option>
                ))}
                <option value={0}>Never</option>
              </Select>
            </div>
            <div className="flex h-10 items-center gap-3 text-[13px]">
              <span className="flex-1">Lock the vault now</span>
              <Button size="sm" onClick={lock}>
                <Lock /> Lock now
              </Button>
            </div>
          </Section>

          <Section title="Agents (MCP)">
            <AgentsSection settings={settings} save={save} />
          </Section>

          <Section title="Appearance">
            <div className="flex h-10 items-center gap-3 text-[13px]">
              <Palette className="size-4 text-muted-foreground" />
              <span className="flex-1">Theme</span>
              <Select
                aria-label="Theme"
                className="w-48"
                value={theme}
                onChange={(e) => {
                  const t = e.target.value as Theme;
                  setTheme(t);
                  setThemeState(t);
                }}
              >
                <option value="system">Match the system</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </Select>
            </div>
          </Section>

          <Section title="Activity on this device">
            {audit.length === 0 ? (
              <div className="text-[13px] text-faint">Nothing yet.</div>
            ) : (
              <div className="space-y-px">
                {audit.map((a, i) => (
                  <div key={i} className="flex h-7 items-center gap-2 text-[12.5px]">
                    <span className="min-w-0 flex-1 truncate">
                      {OPS[a.op] ?? a.op}
                      {a.by && <span className="ml-1.5 text-purple">by {a.by.replace(/^agent:/, '')}</span>}
                    </span>
                    <span className="shrink-0 text-faint" title={day(a.at)}>
                      {relative(a.at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <p className="mt-2 text-[11.5px] text-faint">Kept encrypted in the vault folder on this device only. It records what happened, never page text.</p>
          </Section>
        </div>
      </div>
      <ChangePassphrase open={passOpen} onClose={() => setPassOpen(false)} />
    </PageFrame>
  );
}

function ChangePassphrase({ open, onClose }: { open: boolean; onClose(): void }) {
  const toast = useToast();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) (setCur(''), setNext(''), setAgain(''), setError(''), setBusy(false));
  }, [open]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 8) return setError('Use 8 or more characters.');
    if (next !== again) return setError('The new passphrases do not match.');
    setBusy(true);
    setError('');
    try {
      await api.changePassphrase(cur, next);
      toast('Passphrase changed');
      onClose();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="Change the passphrase" description="Your recovery key keeps working.">
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <Field label="Current passphrase or recovery key">
          <Input type="password" autoFocus value={cur} onChange={(e) => setCur(e.target.value)} />
        </Field>
        <Field label="New passphrase">
          <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="New passphrase again">
          <Input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" />
        </Field>
        <div className="min-h-5 text-[12px] text-red">{error}</div>
        <div className="flex justify-end gap-2">
          <Button size="md" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="md" disabled={busy || !cur}>
            {busy ? 'Changing…' : 'Change passphrase'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
