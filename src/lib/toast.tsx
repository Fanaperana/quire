import { CheckCircle2, CircleAlert, X } from 'lucide-react';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from './utils';

type ToastKind = 'success' | 'error';
interface ToastItem {
  id: number;
  text: string;
  kind: ToastKind;
}

const ToastContext = createContext<(text: string, kind?: ToastKind) => void>(() => {});

export const useToast = () => useContext(ToastContext);

const LOCKED = /^the vault is locked$/i;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setItems((all) => all.filter((t) => t.id !== id)), []);
  const push = useCallback(
    (text: string, kind: ToastKind = 'success') => {
      // A request that ends after the vault locked: the lock screen already says so.
      if (kind === 'error' && LOCKED.test(text)) return;
      const id = next.current++;
      // The same error twice (a retry, a burst of failed requests) shows once.
      setItems((all) => (kind === 'error' && all.some((t) => t.kind === 'error' && t.text === text) ? all : [...all.slice(-3), { id, text, kind }]));
      // Errors stay until read, because they explain why something did not happen.
      if (kind === 'success') setTimeout(() => dismiss(id), 3500);
    },
    [dismiss],
  );
  const value = useMemo(() => push, [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[420px] max-w-[calc(100vw-32px)] flex-col gap-2" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} role="status" className="pointer-events-auto flex items-start gap-2 rounded-lg border border-border bg-popover p-2.5 text-[13px] shadow-lg animate-in fade-in slide-in-from-bottom-1">
            {t.kind === 'success' ? <CheckCircle2 className="mt-px size-4 shrink-0 text-green" /> : <CircleAlert className="mt-px size-4 shrink-0 text-red" />}
            <div className={cn('max-h-40 min-w-0 flex-1 overflow-auto whitespace-pre-wrap break-words')}>{t.text}</div>
            <button aria-label="Dismiss" onClick={() => dismiss(t.id)} className="rounded p-0.5 text-faint hover:bg-hover hover:text-foreground">
              <X className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
