// Places in the editor where React draws a live block (inline databases). The CodeMirror widget
// registers its element here; the page renders a portal into each one.
import { useSyncExternalStore } from 'react';

export interface Slot {
  el: HTMLElement;
  id: string;
}

let slots: Slot[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function addSlot(s: Slot) {
  slots = [...slots.filter((x) => x.el !== s.el), s];
  // CodeMirror attaches the element right after toDOM; announce it once it is in the page, so
  // each editor's host can tell its own blocks apart.
  requestAnimationFrame(emit);
}

export function removeSlot(el: HTMLElement) {
  slots = slots.filter((x) => x.el !== el);
  emit();
}

export function useSlots(): Slot[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => slots,
  );
}
