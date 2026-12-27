/** The project for tables, totals and labels. While a part is dragged they wait until the hand rests, so that the drag stays smooth in a large project. */
import { useSyncExternalStore } from 'react';
import { useProjectStore } from './projectStore';

type State = ReturnType<typeof useProjectStore.getState>;
const REST_MS = 120;
let held: State | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const tell = (): void => listeners.forEach((f) => f());

useProjectStore.subscribe(() => {
  if (!held) return tell();
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    if (!held) return;
    held = useProjectStore.getState();
    tell();
  }, REST_MS);
});

/** Called when a drag starts; it ends by itself when the button goes up. */
export function beginDrag(): void {
  if (held) return;
  held = useProjectStore.getState();
  const end = (): void => {
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('blur', end);
    // after the canvas has stored the last place
    setTimeout(() => {
      held = null;
      if (timer) clearTimeout(timer);
      tell();
    }, 0);
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('blur', end);
}
const subscribe = (f: () => void): (() => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export function useCalmProject(): State;
export function useCalmProject<T>(pick: (s: State) => T): T;
export function useCalmProject<T>(pick?: (s: State) => T): T | State {
  const now = (): T | State => { const s = held ?? useProjectStore.getState(); return pick ? pick(s) : s; };
  return useSyncExternalStore(subscribe, now);
}
