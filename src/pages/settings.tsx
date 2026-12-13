// Settings, in tabs: the vault, security (passphrase, auto-lock), appearance, agents (MCP) and the activity log.
import { Activity, ArchiveRestore, Bot, Info, FolderOpen, HardDrive, KeyRound, Lock, Monitor, Palette, ShieldCheck, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { AboutSection } from '@/components/about-settings';
import { AgentsSection } from '@/components/agents';
import { AgentChatSettings } from '@/components/agent-settings';
import { BackgroundSettings } from '@/components/background-settings';
import { AppearanceSettings } from '@/components/appearance-settings';
import { TextColorSettings } from '@/components/text-color-settings';
import { BackupSection, ExportSection } from '@/components/backup-settings';
import { ActivityView } from '@/pages/activity';
import { formatBytes } from '@/components/asset-viewer';
import { PageFrame } from '@/components/shell';
import { Button, Dialog, Field, Input, Prop, Select } from '@/components/ui';
import { api, type AppSettings } from '@/lib/api';
import { useApp } from '@/lib/store';
import { useToast } from '@/lib/toast';
import { cn, message, plural } from '@/lib/utils';

function Section({ children }: { children: ReactNode }) {
  return <section className="rounded-lg border border-border bg-card p-4">{children}</section>;
}


export type SettingsTab = 'vault' | 'backup' | 'security' | 'appearance' | 'agents' | 'activity' | 'about';

const TABS: { id: SettingsTab; label: string; icon: LucideIcon; hint: string }[] = [
  { id: 'vault', label: 'Vault', icon: HardDrive, hint: 'Name, folder, contents' },
  { id: 'backup', label: 'Backup', icon: ArchiveRestore, hint: 'Copies of this vault, and an export any app can read' },
  { id: 'security', label: 'Security', icon: ShieldCheck, hint: 'Passphrase and auto-lock' },
  { id: 'appearance', label: 'Appearance', icon: Palette, hint: 'Theme, colours and scale for this device' },
  { id: 'agents', label: 'Agents', icon: Bot, hint: 'The Agent panel, the MCP server and tokens, and running in the background' },
  { id: 'activity', label: 'Activity', icon: Activity, hint: 'What happened in this vault on this device. Kept encrypted in the vault folder, never synced, and never page text.' },
  { id: 'about', label: 'About', icon: Info, hint: 'Version and updates' },
];

export function SettingsScreen({ tab = 'vault' }: { tab?: SettingsTab }) {
  const { info, lock, go } = useApp();
  const toast = useToast();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [passOpen, setPassOpen] = useState(false);

  useEffect(() => {
    void api.settings().then(setSettings, () => {});
  }, []);

  const save = async (s: AppSettings) => {
    setSettings(s);
    try {
      await api.setSettings(s);
    } catch (e) {
      toast(message(e), 'error');
    }
  };

  const current = TABS.find((t) => t.id === tab) ?? TABS[0]!;

  return (
    <PageFrame title="Settings">
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Settings sections" className="w-52 shrink-0 space-y-px border-r border-border px-2 py-4">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={t.id === current.id}
              onClick={() => go({ name: 'settings', tab: t.id })}
              className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-muted-foreground hover:bg-hover hover:text-foreground', t.id === current.id && 'bg-hover font-medium text-foreground')}
            >
              <t.icon className="size-4 shrink-0" />
              <span className="truncate">{t.label}</span>
            </button>
          ))}
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto px-8 py-5" role="tabpanel" aria-label={current.label}>
          <div className="mx-auto max-w-[720px]">
            <h2 className="font-heading text-[16px] font-bold">{current.label}</h2>
            <p className="mb-4 text-[12.5px] text-muted-foreground">{current.hint}</p>

            {current.id === 'vault' && (
              <Section>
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
                    {plural(info.pages, 'page')} · {plural(info.attachments, 'attachment')} · {formatBytes(info.disk_bytes)} on disk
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
            )}

            {current.id === 'backup' && (
              <div className="space-y-3">
                <Section>
                  <BackupSection />
                </Section>
                <Section>
                  <ExportSection />
                </Section>
              </div>
            )}

            {current.id === 'about' && (
              <Section>
                <AboutSection />
              </Section>
            )}

            {current.id === 'security' && (
              <Section>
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
            )}

            {current.id === 'appearance' && (
              <div className="space-y-3">
                <Section>
                  <AppearanceSettings />
                </Section>
                <Section>
                  <TextColorSettings />
                </Section>
              </div>
            )}

            {current.id === 'agents' && (
              <div className="space-y-3">
                <Section>
                  <AgentsSection settings={settings} save={save} />
                </Section>
                <Section>
                  <AgentChatSettings settings={settings} save={save} />
                </Section>
                <Section>
                  <BackgroundSettings settings={settings} save={save} />
                </Section>
              </div>
            )}

            {current.id === 'activity' && <ActivityView />}
          </div>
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
