// Prompts drawn over the pages: the PDF password, and the unsaved-changes question on close.

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Button, Input } from '../ui';
import type { Locked } from './use-pdf-viewer';

export function PasswordPrompt({ locked }: { locked: Locked }) {
  const [password, setPassword] = useState('');
  return (
    <form
      className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[13px]"
      onSubmit={(e) => {
        e.preventDefault();
        locked.submit(password);
        setPassword('');
      }}
    >
      <div className="font-medium">This PDF is protected with a password.</div>
      <div className="flex gap-2">
        <Input type="password" autoFocus aria-label="PDF password" value={password} onChange={(e) => setPassword(e.target.value)} className={cn('h-8 w-64', locked.wrong && 'border-red')} />
        <Button size="md" type="submit" disabled={!password}>
          Open
        </Button>
      </div>
      {locked.wrong && <div className="text-red">That password is not right.</div>}
      <div className="text-[12px] text-faint">The password is used to open the file only; Quire does not keep it.</div>
    </form>
  );
}

export function UnsavedPrompt({ saving, onKeep, onDiscard, onSave }: { saving: boolean; onKeep(): void; onDiscard(): void; onSave(): void }) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/30" role="alertdialog" aria-label="Unsaved changes">
      <div className="w-80 rounded-lg border border-border bg-popover p-4 text-[13px] shadow-xl">
        <div className="font-medium">Save your changes to this PDF?</div>
        <div className="mt-1 text-muted-foreground">Form values and annotations you have not saved are lost if you close.</div>
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="ghost" size="md" onClick={onKeep}>
            Keep editing
          </Button>
          <Button size="md" onClick={onDiscard}>
            Discard
          </Button>
          <Button variant="primary" size="md" disabled={saving} onClick={onSave}>
            Save
          </Button>
        </div>
      </div>
    </div>
  );
}
