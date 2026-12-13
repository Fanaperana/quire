// Before a vault is open: pick a known vault, open a folder, or create a new one.
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { ArchiveRestore, ArrowLeft, Copy, FolderOpen, KeyRound, Loader2, Lock, MonitorSmartphone, NotebookPen, Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Checkbox, Field, Input } from '@/components/ui';
import { api, type VaultInfo, type Workspace } from '@/lib/api';
import { useConfirm } from '@/lib/confirm';
import { useToast } from '@/lib/toast';
import { message, relative, shortPath } from '@/lib/utils';

type Step = { name: 'list' } | { name: 'unlock'; path: string; title: string } | { name: 'create' } | { name: 'recovery'; key: string; info: VaultInfo };

function Card({ children }: { children: ReactNode }) {
  return <div className="w-[420px] max-w-[calc(100vw-32px)] rounded-xl border border-border bg-card p-5 shadow-xs">{children}</div>;
}

function Brand() {
  return (
    <div className="mb-6 flex items-center gap-2.5">
      <span className="flex size-8 items-center justify-center rounded-lg bg-signal text-white dark:text-black">
        <NotebookPen className="size-4" />
      </span>
      <div className="leading-tight">
        <div className="font-heading text-[16px] font-bold">Quire</div>
        <div className="text-[12px] text-muted-foreground">Encrypted notes, docs and tasks</div>
      </div>
    </div>
  );
}

export function LockScreen({ onOpen }: { onOpen(info: VaultInfo): void }) {
  const [step, setStep] = useState<Step>({ name: 'list' });
  const [list, setList] = useState<Workspace[] | null>(null);
  const [restoring, setRestoring] = useState(false);
  const toast = useToast();
  const confirm = useConfirm();
  const forget = async (w: Workspace) => {
    if (await confirm({ title: `Remove "${w.name}" from this list?`, body: 'The vault folder and its files are not touched. Use Open folder to add it back.', action: 'Remove from list' })) await api.forgetWorkspace(w.path).then(load);
  };

  const load = () => void api.workspaces().then(setList, (e) => toast(message(e), 'error'));
  useEffect(load, [toast]);

  // A single known vault opens straight to its passphrase.
  const auto = useRef(false);
  useEffect(() => {
    if (auto.current || !list) return;
    auto.current = true;
    const live = list.filter((w) => w.exists);
    if (live.length === 1) setStep({ name: 'unlock', path: live[0]!.path, title: live[0]!.name });
  }, [list]);

  const pickFolder = async () => {
    const dir = await openDialog({ directory: true, title: 'Open a Quire vault folder' });
    if (typeof dir === 'string') setStep({ name: 'unlock', path: dir, title: shortPath(dir, 2) });
  };

  const restore = async () => {
    const file = await openDialog({ title: 'Choose a Quire backup', filters: [{ name: 'Quire backup', extensions: ['zip'] }] });
    if (typeof file !== 'string') return;
    const parent = await openDialog({ directory: true, title: 'Choose where to put the restored vault' });
    if (typeof parent !== 'string') return;
    setRestoring(true);
    try {
      const r = await api.restoreBackup(file, parent);
      toast(`Restored into ${shortPath(r.path, 2)}. Unlock it with the passphrase it had.`);
      load();
      setStep({ name: 'unlock', path: r.path, title: r.name });
    } catch (e) {
      toast(message(e), 'error');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="flex h-full flex-col items-center justify-center bg-background p-6">
      <Brand />
      {step.name === 'list' && (
        <Card>
          <div className="mb-3 font-heading text-[14px] font-bold">Open a vault</div>
          {list === null ? (
            <div className="h-24 text-[13px] text-faint">Loading…</div>
          ) : list.length === 0 ? (
            <p className="mb-4 text-[13px] text-muted-foreground">A vault is an encrypted folder for your pages and files. Create one to start.</p>
          ) : (
            <div className="mb-4 max-h-72 space-y-px overflow-auto">
              {list.map((w) => (
                <div key={w.path} className="group flex items-center gap-1">
                  <button
                    disabled={!w.exists}
                    onClick={() => setStep({ name: 'unlock', path: w.path, title: w.name })}
                    className="flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-left hover:bg-hover disabled:opacity-50"
                    title={w.path}
                  >
                    <Lock className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="truncate text-[13px] font-medium">{w.name}</div>
                      <div className="truncate text-[11.5px] text-faint">{w.exists ? `${shortPath(w.path)} · ${relative(w.last_opened)}` : 'Folder not found'}</div>
                    </div>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Forget ${w.name}`}
                    title="Remove from this list (the folder is not touched)"
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100"
                    onClick={() => void forget(w)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
          )}
          <div className="flex gap-2">
            <Button variant="primary" size="md" className="flex-1" onClick={() => setStep({ name: 'create' })}>
              <Plus /> New vault
            </Button>
            <Button size="md" className="flex-1" onClick={() => void pickFolder()}>
              <FolderOpen /> Open folder…
            </Button>
          </div>
          <Button variant="ghost" size="sm" className="mt-2 w-full text-muted-foreground" disabled={restoring} onClick={() => void restore()}>
            {restoring ? <Loader2 className="animate-spin" /> : <ArchiveRestore />} {restoring ? 'Restoring…' : 'Restore a backup…'}
          </Button>
        </Card>
      )}
      {step.name === 'unlock' && <Unlock path={step.path} title={step.title} onBack={() => setStep({ name: 'list' })} onOpen={onOpen} />}
      {step.name === 'create' && <Create onBack={() => setStep({ name: 'list' })} onCreated={(key, info) => setStep({ name: 'recovery', key, info })} />}
      {step.name === 'recovery' && <Recovery recoveryKey={step.key} onDone={() => onOpen(step.info)} />}
    </div>
  );
}

function Back({ onClick }: { onClick(): void }) {
  return (
    <Button variant="ghost" size="sm" className="-ml-2 mb-2" onClick={onClick}>
      <ArrowLeft /> Back
    </Button>
  );
}

function Unlock({ path, title, onBack, onOpen }: { path: string; title: string; onBack(): void; onOpen(info: VaultInfo): void }) {
  const [secret, setSecret] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Unlock with Windows is set up for this vault: one click instead of the passphrase.
  const [byWindows, setByWindows] = useState(false);
  useEffect(() => {
    void api.windowsUnlockPaths().then((p) => setByWindows(p.includes(path)), () => setByWindows(false));
  }, [path]);
  const withWindows = async () => {
    setBusy(true);
    setError('');
    try {
      onOpen(await api.unlockWithWindows(path));
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!secret) return;
    setBusy(true);
    setError('');
    try {
      onOpen(await api.unlock(path, secret, recovery));
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };
  return (
    <Card>
      <Back onClick={onBack} />
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <div>
          <div className="font-heading text-[14px] font-bold">{title}</div>
          <div className="truncate text-[12px] text-faint" title={path}>
            {shortPath(path)}
          </div>
        </div>
        <Field label={recovery ? 'Recovery key' : 'Passphrase'}>
          <Input autoFocus type={recovery ? 'text' : 'password'} value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={recovery ? 'XXXX-XXXX-…' : ''} aria-invalid={!!error} />
        </Field>
        <div className="h-5 text-[12px] text-red">{error}</div>
        <Button type="submit" variant="primary" size="md" className="w-full" disabled={busy || !secret}>
          <KeyRound /> {busy ? 'Unlocking…' : 'Unlock'}
        </Button>
        {byWindows && (
          <Button type="button" size="md" className="w-full" disabled={busy} onClick={() => void withWindows()}>
            <MonitorSmartphone /> Unlock with Windows
          </Button>
        )}
        <button
          type="button"
          className="w-full text-center text-[12px] text-muted-foreground hover:text-foreground"
          onClick={() => {
            setRecovery(!recovery);
            setSecret('');
            setError('');
          }}
        >
          {recovery ? 'Use the passphrase instead' : 'Forgot the passphrase? Use the recovery key'}
        </button>
      </form>
    </Card>
  );
}

function Create({ onBack, onCreated }: { onBack(): void; onCreated(key: string, info: VaultInfo): void }) {
  const [name, setName] = useState('Personal');
  const [path, setPath] = useState('');
  const [touched, setTouched] = useState(false);
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [example, setExample] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (touched) return;
    const t = setTimeout(() => void api.defaultVaultDir(name || 'Vault').then(setPath, () => {}), 150);
    return () => clearTimeout(t);
  }, [name, touched]);

  const problem = !name.trim() ? 'Give the vault a name.' : pass.length < 8 ? 'Use 8 or more characters; a few random words work well.' : pass !== again ? 'The passphrases do not match.' : '';

  const choose = async () => {
    const dir = await openDialog({ directory: true, title: 'Choose an empty folder for the vault' });
    if (typeof dir === 'string') {
      setPath(dir);
      setTouched(true);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      const r = await api.create(path, name.trim(), pass, example);
      onCreated(r.recovery_key, r.info);
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <Card>
      <Back onClick={onBack} />
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <div className="font-heading text-[14px] font-bold">New vault</div>
        <Field label="Name">
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Folder" hint="An empty or new folder. Everything inside is encrypted.">
          <div className="flex gap-1.5">
            <Input value={path} onChange={(e) => (setPath(e.target.value), setTouched(true))} className="min-w-0 flex-1" title={path} />
            <Button size="md" onClick={() => void choose()}>
              Choose…
            </Button>
          </div>
        </Field>
        <Field label="Passphrase">
          <Input type="password" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Passphrase again">
          <Input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" />
        </Field>
        <label className="flex cursor-pointer items-start gap-2 text-[13px]">
          <Checkbox checked={example} onCheckedChange={setExample} className="mt-0.5" aria-label="Add an example workspace" />
          <span>
            Add an example workspace
            <span className="block text-[12px] text-faint">A project with a database, board, calendar, meeting notes and tasks. Delete it any time.</span>
          </span>
        </label>
        <div className="min-h-5 text-[12px] text-red">{error}</div>
        <Button type="submit" variant="primary" size="md" className="w-full" disabled={busy || !path}>
          {busy ? 'Creating…' : 'Create vault'}
        </Button>
      </form>
    </Card>
  );
}

function Recovery({ recoveryKey, onDone }: { recoveryKey: string; onDone(): void }) {
  const [saved, setSaved] = useState(false);
  const toast = useToast();
  return (
    <Card>
      <div className="mb-1 font-heading text-[14px] font-bold">Your recovery key</div>
      <p className="mb-3 text-[13px] text-muted-foreground">If you forget the passphrase, this key is the only way back in. It is shown once. Write it down or keep it in a password manager.</p>
      <div className="mb-2 flex items-center gap-2 rounded-lg border border-border bg-muted p-3">
        <code className="flex-1 select-all break-all font-mono text-[14px] font-bold tracking-wide">{recoveryKey}</code>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Copy recovery key"
          onClick={() => void navigator.clipboard.writeText(recoveryKey).then(() => toast('Copied. Clear your clipboard once it is saved.'))}
        >
          <Copy />
        </Button>
      </div>
      <div className="mb-4 flex items-start gap-2 rounded-md bg-amber-soft p-2 text-[12.5px] text-amber">
        <TriangleAlert className="mt-px size-4 shrink-0" /> Without the passphrase or this key, nobody can open the vault, and there is no reset.
      </div>
      <label className="mb-3 flex items-center gap-2 text-[13px]">
        <Checkbox checked={saved} onCheckedChange={setSaved} aria-label="I saved the recovery key" />I saved the recovery key
      </label>
      <Button variant="primary" size="md" className="w-full" disabled={!saved} onClick={onDone}>
        Open the vault
      </Button>
    </Card>
  );
}
