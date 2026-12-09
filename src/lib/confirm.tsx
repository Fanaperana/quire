// One confirmation dialog for the whole app. Every action that deletes or removes something asks
// first (the user's rule: a misclick must never delete): `if (!(await confirm({...}))) return;`.
// Focus starts on the close button, never on the red one, so Enter does not confirm.
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Button, Dialog } from '@/components/ui';

export interface ConfirmOptions {
  title: string;
  /** What happens, and whether it can be undone. */
  body: ReactNode;
  /** The confirm button's label, a verb: "Move to trash", "Delete for good". */
  action: string;
}

type Confirm = (o: ConfirmOptions) => Promise<boolean>;

const Ctx = createContext<Confirm | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [asked, setAsked] = useState<ConfirmOptions | null>(null);
  const answer = useRef<((yes: boolean) => void) | null>(null);
  const confirm = useCallback<Confirm>(
    (o) =>
      new Promise((resolve) => {
        // A second question while one is open: the first one counts as cancelled.
        answer.current?.(false);
        answer.current = resolve;
        setAsked(o);
      }),
    [],
  );
  const close = (yes: boolean) => {
    answer.current?.(yes);
    answer.current = null;
    setAsked(null);
  };
  return (
    <Ctx.Provider value={confirm}>
      {children}
      <Dialog open={asked !== null} onOpenChange={(o) => !o && close(false)} title={asked?.title ?? ''} width={420}>
        <div className="mb-4 text-[13px] text-muted-foreground">{asked?.body}</div>
        <div className="flex justify-end gap-2">
          <Button size="md" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button size="md" className="bg-red text-white hover:brightness-95" onClick={() => close(true)}>
            {asked?.action}
          </Button>
        </div>
      </Dialog>
    </Ctx.Provider>
  );
}

export function useConfirm(): Confirm {
  const c = useContext(Ctx);
  if (!c) throw new Error('useConfirm needs a ConfirmProvider');
  return c;
}
