// Settings → Agents → In the background: keep Quire running in the tray when the window
// closes, start it at Windows sign-in, keep the vault key under Windows so agents reach the
// vault without the passphrase, and lock with Windows.
import { useEffect, useState, type ReactNode } from 'react';
import { SectionLabel, Switch } from '@/components/ui';
import { api, type AppSettings, type BackgroundState } from '@/lib/api';
import { useToast } from '@/lib/toast';
import { message } from '@/lib/utils';

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-3 py-1 text-[13px]">
      <div className="min-w-0 flex-1">
        <div>{label}</div>
        {hint && <div className="text-[11.5px] text-faint">{hint}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

export function BackgroundSettings({ settings, save }: { settings: AppSettings | null; save(s: AppSettings): Promise<void> | void }) {
  const toast = useToast();
  const [bg, setBg] = useState<BackgroundState | null>(null);
  const load = () => void api.backgroundState().then(setBg, () => setBg(null));
  useEffect(load, []);
  const run = async (f: () => Promise<unknown>) => {
    try {
      await f();
    } catch (err) {
      toast(message(err), 'error');
    }
    load();
  };

  return (
    <div>
      <SectionLabel>In the background</SectionLabel>
      {bg?.tray !== false && (
        <Row label="Keep running when the window closes" hint="Quire stays in the tray, so agents can still connect. Quit from the tray icon.">
          <Switch label="Keep running when the window closes" checked={settings?.keep_in_tray ?? false} disabled={!settings} onChange={(keep_in_tray) => settings && void save({ ...settings, keep_in_tray })} />
        </Row>
      )}
      <Row label="Start when I sign in to Windows" hint="Starts in the tray, with no window.">
        <Switch label="Start when I sign in to Windows" checked={bg?.start_at_login ?? false} disabled={!bg} onChange={(on) => void run(() => api.setStartAtLogin(on))} />
      </Row>
      {bg?.supported && (
        <Row
          label="Unlock with Windows"
          hint={
            <>
              Keeps this vault's key on this PC, protected by your Windows account, so Quire opens the vault without the passphrase: at start, for an agent with a valid token, and after Windows unlocks. Lock vault stops that until you unlock.{' '}
              <b className="font-medium text-muted-foreground">Any program running as you can read the key.</b> Leave it off on a shared PC. Turning it off deletes the key.
            </>
          }
        >
          <Switch label="Unlock with Windows" checked={bg.unlock_with_windows} onChange={(on) => void run(() => api.setUnlockWithWindows(on))} />
        </Row>
      )}
      <Row label="Lock when Windows locks" hint="Win+L or the lock screen locks the vault, and agents are refused until you are back.">
        <Switch label="Lock when Windows locks" checked={settings?.lock_with_windows ?? true} disabled={!settings} onChange={(lock_with_windows) => settings && void save({ ...settings, lock_with_windows })} />
      </Row>
    </div>
  );
}
